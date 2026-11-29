import { describe, expect, it } from 'vitest';
import {
  buildHostSpawnCommand,
  getFlatpakId,
  isRunningInFlatpak,
  resolveXdgPaths
} from './runtime';

describe('runtime environment utilities', () => {
  it('detects native execution when FLATPAK_ID is absent', () => {
    expect(isRunningInFlatpak({})).toBe(false);
    expect(getFlatpakId({})).toBeNull();
  });

  it('detects Flatpak execution when FLATPAK_ID is set', () => {
    const env = { FLATPAK_ID: 'io.github.jemraider21.OllamaStudio' };
    expect(isRunningInFlatpak(env)).toBe(true);
    expect(getFlatpakId(env)).toBe('io.github.jemraider21.OllamaStudio');
  });

  it('resolves XDG paths using XDG_* env vars when present', () => {
    const paths = resolveXdgPaths(
      {
        XDG_CONFIG_HOME: '/sandbox/config',
        XDG_DATA_HOME: '/sandbox/data',
        XDG_CACHE_HOME: '/sandbox/cache'
      },
      '/home/test'
    );

    expect(paths).toEqual({
      configDir: '/sandbox/config/ollama-studio',
      dataDir: '/sandbox/data/ollama-studio',
      cacheDir: '/sandbox/cache/ollama-studio'
    });
  });

  it('falls back to home directory XDG defaults when env vars are unset', () => {
    const paths = resolveXdgPaths({}, '/home/alice');

    expect(paths).toEqual({
      configDir: '/home/alice/.config/ollama-studio',
      dataDir: '/home/alice/.local/share/ollama-studio',
      cacheDir: '/home/alice/.cache/ollama-studio'
    });
  });

  it('returns command directly when running natively', () => {
    const result = buildHostSpawnCommand('opencode', ['--model', 'qwen2.5-coder:14b'], {
      cwd: '/home/alice/project',
      env: { OLLAMA_HOST: 'http://127.0.0.1:11434' },
      processEnv: {}
    });

    expect(result).toEqual({
      command: 'opencode',
      args: ['--model', 'qwen2.5-coder:14b']
    });
  });

  it('wraps command with flatpak-spawn --host when inside Flatpak', () => {
    const result = buildHostSpawnCommand('hermes', ['chat'], {
      cwd: '/home/alice/project',
      env: { OLLAMA_HOST: 'http://127.0.0.1:11434' },
      processEnv: { FLATPAK_ID: 'io.github.jemraider21.OllamaStudio' }
    });

    expect(result).toEqual({
      command: 'flatpak-spawn',
      args: [
        '--host',
        '--directory=/home/alice/project',
        '--env=OLLAMA_HOST=http://127.0.0.1:11434',
        'hermes',
        'chat'
      ]
    });
  });
});
