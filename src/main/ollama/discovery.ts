import { execFile, spawn } from 'child_process';
import { existsSync, readdirSync, statSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import type { LocalOllamaStatus } from '@shared/types/ollama';
import { buildHostSpawnCommand } from '../env/runtime';
import { DEFAULT_OLLAMA_HOST, pingOllamaHost } from './client';

const execFileAsync = promisify(execFile);

function countFilesRecursive(dirPath: string, maxDepth = 5): number {
  if (maxDepth < 0 || !existsSync(dirPath)) return 0;
  let count = 0;
  try {
    for (const entry of readdirSync(dirPath)) {
      const fullPath = join(dirPath, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        count += countFilesRecursive(fullPath, maxDepth - 1);
      } else if (stat.isFile()) {
        count += 1;
      }
    }
  } catch {
    return count;
  }
  return count;
}

function findExistingModelsDir(): { dir: string | null; manifestCount: number } {
  const candidates = [
    process.env.OLLAMA_MODELS?.trim(),
    join(homedir(), '.ollama', 'models'),
    '/usr/share/ollama/.ollama/models',
    '/var/lib/ollama/.ollama/models'
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (existsSync(dir)) {
      const manifestsDir = join(dir, 'manifests');
      const manifestCount = countFilesRecursive(manifestsDir);
      return { dir, manifestCount };
    }
  }

  return { dir: null, manifestCount: 0 };
}

async function detectBinaryPath(): Promise<string | null> {
  try {
    const cmd = buildHostSpawnCommand('which', ['ollama']);
    const { stdout } = await execFileAsync(cmd.command, cmd.args, { timeout: 2500 });
    const found = stdout.trim().split('\n')[0]?.trim();
    return found || null;
  } catch {
    return null;
  }
}

async function detectSystemdState(): Promise<string | null> {
  try {
    const cmd = buildHostSpawnCommand('systemctl', ['is-active', 'ollama']);
    const { stdout } = await execFileAsync(cmd.command, cmd.args, { timeout: 2500 });
    return stdout.trim() || null;
  } catch (err) {
    if (err && typeof err === 'object' && 'stdout' in err && typeof err.stdout === 'string') {
      const state = err.stdout.trim();
      if (state) return state;
    }
    return null;
  }
}

export async function detectLocalOllama(): Promise<LocalOllamaStatus> {
  const [binaryPath, systemdState] = await Promise.all([
    detectBinaryPath(),
    detectSystemdState()
  ]);
  const { dir, manifestCount } = findExistingModelsDir();

  return {
    binaryFound: Boolean(binaryPath),
    binaryPath,
    modelsDir: dir,
    existingModelManifests: manifestCount,
    systemdState
  };
}

export async function startLocalOllama(): Promise<{ started: boolean; message: string }> {
  const alreadyUp = await pingOllamaHost(DEFAULT_OLLAMA_HOST);
  if (alreadyUp.connected) {
    return {
      started: true,
      message: `Ollama is already running (v${alreadyUp.version}).`
    };
  }

  const binaryPath = await detectBinaryPath();
  if (!binaryPath) {
    return {
      started: false,
      message: 'Could not find the `ollama` binary on your system PATH.'
    };
  }

  try {
    const hostCmd = buildHostSpawnCommand('ollama', ['serve']);
    const child = spawn(hostCmd.command, hostCmd.args, {
      detached: true,
      stdio: 'ignore'
    });
    child.unref();

    // Poll briefly until Ollama responds
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const ping = await pingOllamaHost(DEFAULT_OLLAMA_HOST);
      if (ping.connected) {
        return {
          started: true,
          message: `Started local Ollama server (v${ping.version}).`
        };
      }
    }

    return {
      started: false,
      message:
        'Launched `ollama serve`, but it did not respond within 4 seconds. Check Ollama logs or start via `systemctl start ollama`.'
    };
  } catch (err) {
    return {
      started: false,
      message: err instanceof Error ? err.message : 'Failed to start local Ollama'
    };
  }
}
