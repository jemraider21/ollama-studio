import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import {
  buildSystemdOverrideContent,
  DEFAULT_DAEMON_CONFIG
} from '@shared/types/server';
import { DEFAULT_APP_SETTINGS } from '@shared/types/settings';
import { buildOllamaDaemonEnv, OllamaDaemonManager } from './daemonManager';

describe('OllamaDaemonManager & env builders', () => {
  it('exports power-user Ollama tuning variables including VRAM overhead bytes and multi-GPU spread', () => {
    const env = buildOllamaDaemonEnv(
      {
        ...DEFAULT_DAEMON_CONFIG,
        contextLength: 65536,
        kvCacheType: 'q8_0',
        gpuOverheadMb: 512,
        schedSpread: true,
        maxQueue: 256,
        loadTimeout: '15m',
        keepAlive: '30m',
        noHistory: true
      },
      {
        ...DEFAULT_APP_SETTINGS.ollama,
        enableDebugLogs: true,
        customModelsDir: '/mnt/models/ollama'
      }
    );

    expect(env.OLLAMA_CONTEXT_LENGTH).toBe('65536');
    expect(env.OLLAMA_KV_CACHE_TYPE).toBe('q8_0');
    expect(env.OLLAMA_GPU_OVERHEAD).toBe(String(512 * 1024 * 1024));
    expect(env.OLLAMA_SCHED_SPREAD).toBe('1');
    expect(env.OLLAMA_MAX_QUEUE).toBe('256');
    expect(env.OLLAMA_LOAD_TIMEOUT).toBe('15m');
    expect(env.OLLAMA_KEEP_ALIVE).toBe('30m');
    expect(env.OLLAMA_NOHISTORY).toBe('1');
    expect(env.OLLAMA_DEBUG).toBe('1');
    expect(env.OLLAMA_MODELS).toBe('/mnt/models/ollama');
  });

  it('omits optional flags when disabled or zero', () => {
    const env = buildOllamaDaemonEnv({
      ...DEFAULT_DAEMON_CONFIG,
      gpuOverheadMb: 0,
      schedSpread: false,
      noHistory: false,
      allowCors: false
    });

    expect(env.OLLAMA_GPU_OVERHEAD).toBeUndefined();
    expect(env.OLLAMA_SCHED_SPREAD).toBeUndefined();
    expect(env.OLLAMA_NOHISTORY).toBeUndefined();
    expect(env.OLLAMA_ORIGINS).toBeUndefined();
  });

  it('renders a valid systemd drop-in override.conf snippet', () => {
    const conf = buildSystemdOverrideContent({
      ...DEFAULT_DAEMON_CONFIG,
      gpuOverheadMb: 1024,
      schedSpread: true,
      loadTimeout: '10m'
    });

    expect(conf).toContain('[Service]');
    expect(conf).toContain('Environment="OLLAMA_GPU_OVERHEAD=1073741824"');
    expect(conf).toContain('Environment="OLLAMA_SCHED_SPREAD=1"');
    expect(conf).toContain('Environment="OLLAMA_LOAD_TIMEOUT=10m"');
  });

  it('persists startup lifecycle and tuning config to daemon.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ollama-studio-daemon-'));
    try {
      const mgr = new OllamaDaemonManager(dir);
      const saved = mgr.saveConfig({
        autoStartWithStudio: true,
        stopOnStudioQuit: false,
        gpuOverheadMb: 512,
        schedSpread: true
      });
      expect(saved.config.autoStartWithStudio).toBe(true);
      expect(saved.config.stopOnStudioQuit).toBe(false);

      const reloaded = new OllamaDaemonManager(dir).getState();
      expect(reloaded.config.autoStartWithStudio).toBe(true);
      expect(reloaded.config.stopOnStudioQuit).toBe(false);
      expect(reloaded.config.gpuOverheadMb).toBe(512);
      expect(reloaded.config.schedSpread).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
