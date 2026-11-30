import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import {
  buildOllamaEnvVars,
  DEFAULT_DAEMON_CONFIG,
  type OllamaDaemonConfig,
  type OllamaDaemonState,
  type SystemdControlResult,
  type SystemdOllamaAction,
  type SystemdOllamaStatus
} from '@shared/types/server';
import type { OllamaEngineSettings } from '@shared/types/settings';
import {
  buildHostSpawnCommand,
  isRunningInFlatpak,
  resolveXdgPaths
} from '../env/runtime';
import { pingOllamaHost } from './client';

const MAX_LOG_LINES = 120;
const ALLOWED_SYSTEMD_ACTIONS = new Set<SystemdOllamaAction>([
  'enable',
  'disable',
  'start',
  'stop',
  'restart'
]);

function runHostCommand(
  cmd: string,
  args: string[],
  timeoutMs = 8000
): Promise<{ code: number; stdout: string; stderr: string; notFound?: boolean }> {
  const spec = buildHostSpawnCommand(cmd, args);
  return new Promise((resolve) => {
    execFile(
      spec.command,
      spec.args,
      { timeout: timeoutMs, encoding: 'utf-8' },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ code: 0, stdout: stdout ?? '', stderr: stderr ?? '' });
          return;
        }
        const errCode = (err as NodeJS.ErrnoException).code;
        const exitCode = typeof err.code === 'number' ? err.code : 1;
        resolve({
          code: exitCode,
          stdout: stdout ?? '',
          stderr: stderr ?? err.message ?? '',
          notFound: errCode === 'ENOENT'
        });
      }
    );
  });
}

export async function getSystemdOllamaStatus(): Promise<SystemdOllamaStatus> {
  if (process.platform !== 'linux') {
    return {
      available: false,
      unitFound: false,
      activeState: 'unavailable',
      enabledState: 'unavailable',
      isActive: false,
      startOnBoot: false
    };
  }

  const [activeRes, enabledRes] = await Promise.all([
    runHostCommand('systemctl', ['is-active', 'ollama.service']),
    runHostCommand('systemctl', ['is-enabled', 'ollama.service'])
  ]);

  const combinedErr = `${activeRes.stderr}\n${enabledRes.stderr}`.toLowerCase();
  if (
    activeRes.notFound ||
    enabledRes.notFound ||
    combinedErr.includes('not been booted with systemd') ||
    combinedErr.includes('failed to connect to bus')
  ) {
    return {
      available: false,
      unitFound: false,
      activeState: 'unavailable',
      enabledState: 'unavailable',
      isActive: false,
      startOnBoot: false
    };
  }

  const activeState = activeRes.stdout.trim() || 'inactive';
  const enabledState = enabledRes.stdout.trim() || 'not-found';
  const unitFound =
    enabledState !== 'not-found' &&
    !combinedErr.includes('no such file') &&
    !combinedErr.includes('could not be found');

  return {
    available: true,
    unitFound,
    activeState,
    enabledState,
    isActive: activeState === 'active',
    startOnBoot: enabledState === 'enabled' || enabledState === 'enabled-runtime'
  };
}

export async function controlSystemdOllama(
  action: SystemdOllamaAction
): Promise<SystemdControlResult> {
  if (!ALLOWED_SYSTEMD_ACTIONS.has(action)) {
    const status = await getSystemdOllamaStatus();
    return { ok: false, message: `Unsupported systemd action: ${action}`, status };
  }

  const res = await runHostCommand('pkexec', ['systemctl', action, 'ollama.service'], 60000);
  const status = await getSystemdOllamaStatus();

  if (res.code === 0) {
    const labels: Record<SystemdOllamaAction, string> = {
      enable: 'Enabled ollama.service — Ollama will now start automatically on system boot.',
      disable: 'Disabled ollama.service — Ollama will stay off when your system boots.',
      start: 'Started system ollama.service.',
      stop: 'Stopped system ollama.service.',
      restart: 'Restarted system ollama.service.'
    };
    return { ok: true, message: labels[action], status };
  }

  if (res.notFound) {
    return {
      ok: false,
      message:
        'PolicyKit (pkexec) was not found. Run `sudo systemctl ' +
        `${action} ollama` +
        '` in a terminal instead.',
      status
    };
  }

  if (res.code === 126 || res.code === 127) {
    return {
      ok: false,
      message: 'Authentication prompt was dismissed or cancelled.',
      status
    };
  }

  return {
    ok: false,
    message:
      res.stderr.trim() ||
      `systemctl ${action} ollama.service failed (exit code ${res.code}).`,
    status
  };
}

export function buildOllamaDaemonEnv(
  config: OllamaDaemonConfig,
  engine?: OllamaEngineSettings,
  libDir?: string | null
): Record<string, string> {
  const env = buildOllamaEnvVars(config, engine);
  if (libDir) {
    env.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH
      ? `${libDir}:${process.env.LD_LIBRARY_PATH}`
      : libDir;
  }
  return env;
}

export class OllamaDaemonManager {
  private config: OllamaDaemonConfig;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private recentLogs: string[] = [];
  private readonly configDir: string;
  private readonly configPath: string;
  private readonly logListeners = new Set<(line: string) => void>();

  constructor(configDir?: string) {
    this.configDir = configDir ?? resolveXdgPaths().configDir;
    this.configPath = join(this.configDir, 'daemon.json');
    this.config = this.loadConfig();
  }

  subscribeLogs(listener: (line: string) => void): () => void {
    this.logListeners.add(listener);
    return () => {
      this.logListeners.delete(listener);
    };
  }

  private loadConfig(): OllamaDaemonConfig {
    if (!existsSync(this.configPath)) {
      return { ...DEFAULT_DAEMON_CONFIG };
    }
    try {
      const parsed = JSON.parse(
        readFileSync(this.configPath, 'utf-8')
      ) as Partial<OllamaDaemonConfig>;
      return { ...DEFAULT_DAEMON_CONFIG, ...parsed };
    } catch {
      return { ...DEFAULT_DAEMON_CONFIG };
    }
  }

  private persistConfig(): void {
    mkdirSync(this.configDir, { recursive: true });
    writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf-8');
  }

  getState(): OllamaDaemonState {
    return {
      managedByStudio: Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null),
      managedPid: this.proc?.pid ?? null,
      config: { ...this.config },
      recentLogs: [...this.recentLogs]
    };
  }

  saveConfig(patch: Partial<OllamaDaemonConfig>): OllamaDaemonState {
    this.config = { ...this.config, ...patch };
    this.persistConfig();
    return this.getState();
  }

  private pushLog(text: string): void {
    const lines = text.split('\n').filter((line) => line.trim().length > 0);
    this.recentLogs.push(...lines);
    if (this.recentLogs.length > MAX_LOG_LINES) {
      this.recentLogs = this.recentLogs.slice(-MAX_LOG_LINES);
    }
    for (const line of lines) {
      for (const listener of this.logListeners) {
        listener(line);
      }
    }
  }

  async startManaged(options?: {
    binaryPath?: string;
    libDir?: string | null;
    engineSettings?: OllamaEngineSettings;
  }): Promise<{
    started: boolean;
    message: string;
    state: OllamaDaemonState;
  }> {
    const hostPort = this.config.hostBind.replace(/^0\.0\.0\.0/, '127.0.0.1');
    const probeUrl = hostPort.startsWith('http') ? hostPort : `http://${hostPort}`;

    const already = await pingOllamaHost(probeUrl);
    if (already.connected && !this.proc) {
      return {
        started: true,
        message: `An Ollama daemon is already listening on ${probeUrl} (v${already.version}). Stop the external service first (e.g. \`systemctl stop ollama\`) if you want Ollama Studio to launch it with your selected runtime & custom environment variables.`,
        state: this.getState()
      };
    }

    if (this.proc && this.proc.exitCode === null) {
      await this.stopManaged();
    }

    const binary = options?.binaryPath?.trim() || 'ollama';
    const envVars = buildOllamaDaemonEnv(
      this.config,
      options?.engineSettings,
      options?.libDir
    );
    const hostCmd = buildHostSpawnCommand(binary, ['serve'], { env: envVars });
    const spawnEnv = isRunningInFlatpak()
      ? process.env
      : { ...process.env, ...envVars };

    this.recentLogs = [];
    this.pushLog(
      `[Ollama Studio] Launching ${binary} serve (OLLAMA_CONTEXT_LENGTH=${envVars.OLLAMA_CONTEXT_LENGTH}, FLASH_ATTENTION=${envVars.OLLAMA_FLASH_ATTENTION}, KV_CACHE=${envVars.OLLAMA_KV_CACHE_TYPE}${envVars.OLLAMA_DEBUG ? ', DEBUG=1' : ''})`
    );

    const child = spawn(hostCmd.command, hostCmd.args, {
      env: spawnEnv,
      detached: !this.config.stopOnStudioQuit,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    this.proc = child;

    child.stdout.on('data', (chunk: Buffer) => this.pushLog(chunk.toString('utf-8')));
    child.stderr.on('data', (chunk: Buffer) => this.pushLog(chunk.toString('utf-8')));
    child.on('close', (code) => {
      this.pushLog(`[Ollama Studio] Managed ollama serve exited with code ${code ?? 0}`);
      if (this.proc === child) {
        this.proc = null;
      }
    });

    for (let i = 0; i < 12; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      const ping = await pingOllamaHost(probeUrl);
      if (ping.connected) {
        return {
          started: true,
          message: `Managed Ollama daemon started on ${probeUrl} (v${ping.version}).`,
          state: this.getState()
        };
      }
    }

    return {
      started: false,
      message: 'Launched managed `ollama serve`, but it did not respond within 4 seconds. Check daemon logs below.',
      state: this.getState()
    };
  }

  async stopManaged(): Promise<{
    stopped: boolean;
    message: string;
    state: OllamaDaemonState;
  }> {
    const child = this.proc;
    if (!child) {
      return {
        stopped: true,
        message: 'No Studio-managed Ollama daemon is currently running.',
        state: this.getState()
      };
    }

    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore already exited
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 2000);
      child.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });

    this.proc = null;
    return {
      stopped: true,
      message: 'Stopped Studio-managed Ollama daemon.',
      state: this.getState()
    };
  }
}
