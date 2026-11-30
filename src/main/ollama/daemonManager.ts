import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import {
  DEFAULT_DAEMON_CONFIG,
  type OllamaDaemonConfig,
  type OllamaDaemonState
} from '@shared/types/server';
import type { OllamaEngineSettings } from '@shared/types/settings';
import {
  buildHostSpawnCommand,
  isRunningInFlatpak,
  resolveXdgPaths
} from '../env/runtime';
import { pingOllamaHost } from './client';

const MAX_LOG_LINES = 120;

export function buildOllamaDaemonEnv(
  config: OllamaDaemonConfig,
  engine?: OllamaEngineSettings,
  libDir?: string | null
): Record<string, string> {
  const env: Record<string, string> = {
    OLLAMA_HOST: config.hostBind || '127.0.0.1:11434',
    OLLAMA_CONTEXT_LENGTH: String(Math.max(2048, Math.round(config.contextLength || 32768))),
    OLLAMA_FLASH_ATTENTION: config.flashAttention ? '1' : '0',
    OLLAMA_KV_CACHE_TYPE: config.kvCacheType || 'f16',
    OLLAMA_MAX_LOADED_MODELS: String(Math.max(1, Math.round(config.maxLoadedModels || 2))),
    OLLAMA_NUM_PARALLEL: String(Math.max(1, Math.round(config.numParallel || 2)))
  };
  if (config.allowCors) {
    env.OLLAMA_ORIGINS = '*';
  }
  if (engine) {
    if (engine.customModelsDir.trim()) {
      env.OLLAMA_MODELS = engine.customModelsDir.trim();
    }
    if (engine.keepAliveDefault.trim()) {
      env.OLLAMA_KEEP_ALIVE = engine.keepAliveDefault.trim();
    }
    if (engine.enableDebugLogs) {
      env.OLLAMA_DEBUG = '1';
    }
    if (engine.gpuBackendOverride === 'vulkan') {
      env.OLLAMA_VULKAN = '1';
    } else if (engine.gpuBackendOverride === 'cpu') {
      env.CUDA_VISIBLE_DEVICES = '';
      env.ROCR_VISIBLE_DEVICES = '';
      env.OLLAMA_LLM_LIBRARY = 'cpu';
    } else if (engine.gpuBackendOverride === 'cuda') {
      env.OLLAMA_LLM_LIBRARY = 'cuda_v12';
    } else if (engine.gpuBackendOverride === 'rocm') {
      env.OLLAMA_LLM_LIBRARY = 'rocm';
    }
    for (const [k, v] of Object.entries(engine.customEnvVars)) {
      if (k.trim()) {
        env[k.trim()] = v;
      }
    }
  }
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
  private readonly configPath: string;
  private readonly logListeners = new Set<(line: string) => void>();

  constructor(configDir?: string) {
    const dir = configDir ?? resolveXdgPaths().configDir;
    this.configPath = join(dir, 'daemon.json');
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
    mkdirSync(resolveXdgPaths().configDir, { recursive: true });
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
