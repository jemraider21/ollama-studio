import { homedir } from 'os';
import { join } from 'path';
import type { XdgPaths } from '@shared/types/ipc';

export const FLATPAK_APP_ID = 'io.github.jemraider21.OllamaStudio';
export const APP_DIR_NAME = 'ollama-studio';

export interface HostCommand {
  command: string;
  args: string[];
}

export function isRunningInFlatpak(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.FLATPAK_ID && env.FLATPAK_ID.trim().length > 0);
}

export function getFlatpakId(env: NodeJS.ProcessEnv = process.env): string | null {
  if (!isRunningInFlatpak(env)) {
    return null;
  }
  return env.FLATPAK_ID!.trim();
}

export function resolveXdgPaths(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir()
): XdgPaths {
  const configBase = env.XDG_CONFIG_HOME?.trim() || join(home, '.config');
  const dataBase = env.XDG_DATA_HOME?.trim() || join(home, '.local', 'share');
  const cacheBase = env.XDG_CACHE_HOME?.trim() || join(home, '.cache');

  return {
    configDir: join(configBase, APP_DIR_NAME),
    dataDir: join(dataBase, APP_DIR_NAME),
    cacheDir: join(cacheBase, APP_DIR_NAME)
  };
}

/**
 * Wraps a command for execution on the host system when running inside a Flatpak sandbox.
 * Outside Flatpak, returns the command and arguments unchanged.
 */
export function buildHostSpawnCommand(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    env?: Record<string, string>;
    processEnv?: NodeJS.ProcessEnv;
  } = {}
): HostCommand {
  const processEnv = options.processEnv ?? process.env;

  if (!isRunningInFlatpak(processEnv)) {
    return { command, args: [...args] };
  }

  const spawnArgs: string[] = ['--host'];

  if (options.cwd) {
    spawnArgs.push(`--directory=${options.cwd}`);
  }

  if (options.env) {
    for (const [key, value] of Object.entries(options.env)) {
      spawnArgs.push(`--env=${key}=${value}`);
    }
  }

  spawnArgs.push(command, ...args);

  return {
    command: 'flatpak-spawn',
    args: spawnArgs
  };
}
