import { contextBridge, ipcRenderer } from 'electron';
import type { AppRuntimeInfo, OllamaPingResult, OllamaStudioApi } from '@shared/types/ipc';

const api: OllamaStudioApi = {
  getRuntimeInfo: (): Promise<AppRuntimeInfo> =>
    ipcRenderer.invoke('app:getRuntimeInfo'),
  pingOllama: (hostUrl?: string): Promise<OllamaPingResult> =>
    ipcRenderer.invoke('app:pingOllama', hostUrl),
  openExternal: (url: string): Promise<void> =>
    ipcRenderer.invoke('app:openExternal', url)
};

contextBridge.exposeInMainWorld('ollamaStudio', api);
