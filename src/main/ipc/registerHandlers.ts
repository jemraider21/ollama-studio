import { app, ipcMain, shell } from 'electron';
import type { AppRuntimeInfo, OllamaPingResult } from '@shared/types/ipc';
import {
  FLATPAK_APP_ID,
  getFlatpakId,
  isRunningInFlatpak,
  resolveXdgPaths
} from '../env/runtime';

const DEFAULT_OLLAMA_HOST = 'http://127.0.0.1:11434';

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function registerIpcHandlers(): void {
  ipcMain.handle('app:getRuntimeInfo', (): AppRuntimeInfo => {
    return {
      appVersion: app.getVersion(),
      appId: FLATPAK_APP_ID,
      platform: process.platform,
      arch: process.arch,
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      isFlatpak: isRunningInFlatpak(),
      flatpakId: getFlatpakId(),
      paths: resolveXdgPaths()
    };
  });

  ipcMain.handle(
    'app:pingOllama',
    async (_event, hostUrl?: string): Promise<OllamaPingResult> => {
      const target = (hostUrl?.trim() || DEFAULT_OLLAMA_HOST).replace(/\/+$/, '');
      const started = performance.now();

      try {
        const response = await fetch(`${target}/api/version`, {
          signal: AbortSignal.timeout(2500)
        });
        const latencyMs = Math.round(performance.now() - started);

        if (!response.ok) {
          return {
            hostUrl: target,
            connected: false,
            version: null,
            latencyMs,
            error: `HTTP ${response.status} ${response.statusText}`
          };
        }

        const data = (await response.json()) as { version?: string };
        return {
          hostUrl: target,
          connected: true,
          version: data.version ?? 'unknown',
          latencyMs,
          error: null
        };
      } catch (err) {
        return {
          hostUrl: target,
          connected: false,
          version: null,
          latencyMs: null,
          error: err instanceof Error ? err.message : 'Unable to reach Ollama host'
        };
      }
    }
  );

  ipcMain.handle('app:openExternal', async (_event, url: string): Promise<void> => {
    if (!isAllowedExternalUrl(url)) {
      throw new Error('Blocked unsupported external URL scheme');
    }
    await shell.openExternal(url);
  });
}
