import { app, BrowserWindow, ipcMain, shell } from 'electron';
import type {
  ChatStreamEvent,
  CreateChatSessionInput,
  SendChatMessageInput,
  UpdateChatSessionInput
} from '@shared/types/chat';
import type { AppRuntimeInfo } from '@shared/types/ipc';
import type { OllamaHostProfile, PullJob } from '@shared/types/ollama';
import type { ModelSearchQuery, SaveProviderInput } from '@shared/types/providers';
import { ChatStreamManager } from '../chat/streamEngine';
import { ChatStore } from '../db/chatStore';
import {
  FLATPAK_APP_ID,
  getFlatpakId,
  isRunningInFlatpak,
  resolveXdgPaths
} from '../env/runtime';
import { detectHardwareInfo } from '../hardware/detector';
import {
  copyOllamaModel,
  deleteOllamaModel,
  listOllamaModels,
  listRunningOllamaModels,
  pingOllamaHost,
  showOllamaModel,
  unloadOllamaModel
} from '../ollama/client';
import { detectLocalOllama, startLocalOllama } from '../ollama/discovery';
import { PullQueueManager } from '../ollama/pullQueue';
import { ProviderRegistry } from '../providers/registry';
import { ConfigStore } from '../storage/configStore';
import { SecretStore } from '../storage/secretStore';

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function registerIpcHandlers(): void {
  const secretStore = new SecretStore();
  const configStore = new ConfigStore(secretStore);
  const providerRegistry = new ProviderRegistry(configStore);
  const pullQueue = new PullQueueManager();
  const chatStore = new ChatStore();
  const chatStreamManager = new ChatStreamManager(chatStore, configStore);

  const findHostHeaders = (hostUrl?: string): Record<string, string> | undefined => {
    if (!hostUrl) return undefined;
    const normalized = hostUrl.trim().replace(/\/+$/, '');
    return configStore.listHosts().find((h) => h.url === normalized)?.headers;
  };

  // Broadcast live pull queue snapshots to all renderer windows
  pullQueue.subscribe((jobs: PullJob[]) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('ollama:pullJobsUpdated', jobs);
      }
    }
  });

  // Broadcast live chat stream deltas/events to all renderer windows
  chatStreamManager.subscribe((event: ChatStreamEvent) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('chat:streamEvent', event);
      }
    }
  });

  // Runtime & Hardware
  ipcMain.handle('app:getRuntimeInfo', (): AppRuntimeInfo => ({
    appVersion: app.getVersion(),
    appId: FLATPAK_APP_ID,
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    isFlatpak: isRunningInFlatpak(),
    flatpakId: getFlatpakId(),
    safeStorageAvailable: secretStore.isAvailable(),
    paths: resolveXdgPaths()
  }));

  ipcMain.handle('app:getHardwareInfo', (_event, refresh?: boolean) =>
    detectHardwareInfo(Boolean(refresh))
  );

  ipcMain.handle('app:openExternal', async (_event, url: string): Promise<void> => {
    if (!isAllowedExternalUrl(url)) {
      throw new Error('Blocked unsupported external URL scheme');
    }
    await shell.openExternal(url);
  });

  // Hosts & existing local Ollama discovery
  ipcMain.handle('hosts:list', () => configStore.listHosts());

  ipcMain.handle(
    'hosts:save',
    (_event, host: Omit<OllamaHostProfile, 'id'> & { id?: string }) =>
      configStore.saveHost(host)
  );

  ipcMain.handle('hosts:delete', (_event, hostId: string) =>
    configStore.deleteHost(hostId)
  );

  ipcMain.handle('app:pingOllama', (_event, hostUrl?: string) =>
    pingOllamaHost(hostUrl, findHostHeaders(hostUrl))
  );

  ipcMain.handle('ollama:detectLocal', () => detectLocalOllama());
  ipcMain.handle('ollama:startLocal', () => startLocalOllama());

  // Ollama Model Library & Runtime
  ipcMain.handle('ollama:listInstalledModels', async (_event, hostUrl?: string) => {
    const hardware = await detectHardwareInfo();
    return listOllamaModels(hardware, hostUrl, findHostHeaders(hostUrl));
  });

  ipcMain.handle(
    'ollama:showModel',
    (_event, modelName: string, hostUrl?: string) =>
      showOllamaModel(modelName, hostUrl, findHostHeaders(hostUrl))
  );

  ipcMain.handle('ollama:listRunningModels', (_event, hostUrl?: string) =>
    listRunningOllamaModels(hostUrl, findHostHeaders(hostUrl))
  );

  ipcMain.handle(
    'ollama:unloadModel',
    (_event, modelName: string, hostUrl?: string) =>
      unloadOllamaModel(modelName, hostUrl, findHostHeaders(hostUrl))
  );

  ipcMain.handle(
    'ollama:deleteModel',
    (_event, modelName: string, hostUrl?: string) =>
      deleteOllamaModel(modelName, hostUrl, findHostHeaders(hostUrl))
  );

  ipcMain.handle(
    'ollama:copyModel',
    (_event, source: string, destination: string, hostUrl?: string) =>
      copyOllamaModel(source, destination, hostUrl, findHostHeaders(hostUrl))
  );

  // Pull Queue
  ipcMain.handle(
    'ollama:startPull',
    (
      _event,
      input: { modelRef: string; hostId: string; hostUrl: string; providerId: string }
    ) =>
      pullQueue.startPull({
        ...input,
        headers: findHostHeaders(input.hostUrl)
      })
  );

  ipcMain.handle('ollama:cancelPull', (_event, jobId: string) => {
    pullQueue.cancelPull(jobId);
  });

  ipcMain.handle('ollama:listPullJobs', () => pullQueue.listJobs());

  ipcMain.handle('ollama:clearFinishedPullJobs', () => {
    pullQueue.clearFinishedJobs();
  });

  // Providers & Discovery
  ipcMain.handle('providers:list', () => configStore.listProviders());

  ipcMain.handle('providers:save', (_event, input: SaveProviderInput) =>
    configStore.saveProvider(input)
  );

  ipcMain.handle('providers:delete', (_event, providerId: string) =>
    configStore.deleteProvider(providerId)
  );

  ipcMain.handle('providers:test', (_event, providerId: string) =>
    providerRegistry.testProvider(providerId)
  );

  ipcMain.handle(
    'providers:search',
    async (_event, providerId: string, query: ModelSearchQuery) => {
      const hardware = await detectHardwareInfo();
      return providerRegistry.searchProvider(providerId, query, hardware);
    }
  );

  ipcMain.handle(
    'providers:getVariants',
    async (_event, providerId: string, modelId: string) => {
      const hardware = await detectHardwareInfo();
      return providerRegistry.getProviderVariants(providerId, modelId, hardware);
    }
  );

  // Unified Inference Model Picker
  ipcMain.handle(
    'models:listAllInference',
    async (_event, activeHostId?: string) => {
      const hardware = await detectHardwareInfo();
      return providerRegistry.listAllInferenceModels(hardware, activeHostId);
    }
  );

  // Phase 2: Chat Playground
  ipcMain.handle('chat:listSessions', (_event, search?: string) =>
    chatStore.listSessions(search)
  );

  ipcMain.handle('chat:createSession', (_event, input?: CreateChatSessionInput) =>
    chatStore.createSession(input)
  );

  ipcMain.handle('chat:getSession', (_event, sessionId: string) =>
    chatStore.getSession(sessionId)
  );

  ipcMain.handle(
    'chat:updateSession',
    (_event, sessionId: string, patch: UpdateChatSessionInput) =>
      chatStore.updateSession(sessionId, patch)
  );

  ipcMain.handle('chat:deleteSession', (_event, sessionId: string) =>
    chatStore.deleteSession(sessionId)
  );

  ipcMain.handle(
    'chat:branchSession',
    (_event, sessionId: string, upToMessageId: string) =>
      chatStore.branchSession(sessionId, upToMessageId)
  );

  ipcMain.handle(
    'chat:exportSession',
    (_event, sessionId: string, format: 'markdown' | 'json') =>
      chatStore.exportSession(sessionId, format)
  );

  ipcMain.handle('chat:sendMessage', (_event, input: SendChatMessageInput) =>
    chatStreamManager.sendMessage(input)
  );

  ipcMain.handle('chat:stopStream', (_event, streamId: string) => {
    chatStreamManager.stopStream(streamId);
  });
}
