import { contextBridge, ipcRenderer } from 'electron';
import type { ChatStreamEvent } from '@shared/types/chat';
import type { OllamaStudioApi } from '@shared/types/ipc';
import type { PullJob } from '@shared/types/ollama';

const api: OllamaStudioApi = {
  getRuntimeInfo: () => ipcRenderer.invoke('app:getRuntimeInfo'),
  getHardwareInfo: (refresh) => ipcRenderer.invoke('app:getHardwareInfo', refresh),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),

  listHosts: () => ipcRenderer.invoke('hosts:list'),
  saveHost: (host) => ipcRenderer.invoke('hosts:save', host),
  deleteHost: (hostId) => ipcRenderer.invoke('hosts:delete', hostId),
  pingOllama: (hostUrl) => ipcRenderer.invoke('app:pingOllama', hostUrl),
  detectLocalOllama: () => ipcRenderer.invoke('ollama:detectLocal'),
  startLocalOllama: () => ipcRenderer.invoke('ollama:startLocal'),

  listInstalledModels: (hostUrl) =>
    ipcRenderer.invoke('ollama:listInstalledModels', hostUrl),
  showModel: (modelName, hostUrl) =>
    ipcRenderer.invoke('ollama:showModel', modelName, hostUrl),
  listRunningModels: (hostUrl) =>
    ipcRenderer.invoke('ollama:listRunningModels', hostUrl),
  unloadModel: (modelName, hostUrl) =>
    ipcRenderer.invoke('ollama:unloadModel', modelName, hostUrl),
  deleteModel: (modelName, hostUrl) =>
    ipcRenderer.invoke('ollama:deleteModel', modelName, hostUrl),
  copyModel: (source, destination, hostUrl) =>
    ipcRenderer.invoke('ollama:copyModel', source, destination, hostUrl),

  startPull: (input) => ipcRenderer.invoke('ollama:startPull', input),
  cancelPull: (jobId) => ipcRenderer.invoke('ollama:cancelPull', jobId),
  listPullJobs: () => ipcRenderer.invoke('ollama:listPullJobs'),
  clearFinishedPullJobs: () => ipcRenderer.invoke('ollama:clearFinishedPullJobs'),
  onPullJobsUpdated: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, jobs: PullJob[]) => {
      callback(jobs);
    };
    ipcRenderer.on('ollama:pullJobsUpdated', handler);
    return () => {
      ipcRenderer.removeListener('ollama:pullJobsUpdated', handler);
    };
  },

  listProviders: () => ipcRenderer.invoke('providers:list'),
  saveProvider: (input) => ipcRenderer.invoke('providers:save', input),
  deleteProvider: (providerId) => ipcRenderer.invoke('providers:delete', providerId),
  testProvider: (providerId) => ipcRenderer.invoke('providers:test', providerId),
  searchProvider: (providerId, query) =>
    ipcRenderer.invoke('providers:search', providerId, query),
  getProviderVariants: (providerId, modelId) =>
    ipcRenderer.invoke('providers:getVariants', providerId, modelId),

  listAllInferenceModels: (activeHostId) =>
    ipcRenderer.invoke('models:listAllInference', activeHostId),

  listChatSessions: (search) => ipcRenderer.invoke('chat:listSessions', search),
  createChatSession: (input) => ipcRenderer.invoke('chat:createSession', input),
  getChatSession: (sessionId) => ipcRenderer.invoke('chat:getSession', sessionId),
  updateChatSession: (sessionId, patch) =>
    ipcRenderer.invoke('chat:updateSession', sessionId, patch),
  deleteChatSession: (sessionId) => ipcRenderer.invoke('chat:deleteSession', sessionId),
  branchChatSession: (sessionId, upToMessageId) =>
    ipcRenderer.invoke('chat:branchSession', sessionId, upToMessageId),
  exportChatSession: (sessionId, format) =>
    ipcRenderer.invoke('chat:exportSession', sessionId, format),
  sendChatMessage: (input) => ipcRenderer.invoke('chat:sendMessage', input),
  stopChatStream: (streamId) => ipcRenderer.invoke('chat:stopStream', streamId),
  onChatStreamEvent: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, event: ChatStreamEvent) => {
      callback(event);
    };
    ipcRenderer.on('chat:streamEvent', handler);
    return () => {
      ipcRenderer.removeListener('chat:streamEvent', handler);
    };
  }
};

contextBridge.exposeInMainWorld('ollamaStudio', api);
