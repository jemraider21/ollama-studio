import { contextBridge, ipcRenderer, webFrame } from 'electron';
import type { ChatStreamEvent } from '@shared/types/chat';
import type { PtyStreamEvent } from '@shared/types/harnesses';
import type { OllamaStudioApi } from '@shared/types/ipc';
import type { PullJob } from '@shared/types/ollama';
import type { ActivityStreamState, TrafficLogEntry } from '@shared/types/server';
import type { RuntimeDownloadProgress } from '@shared/types/settings';

// Phase 7 tool execution lives in the Tauri backend. The shared renderer also
// requests the active lists at startup in the legacy Electron shell.
const nativeAgentToolsRequired = async (): Promise<never> => {
  throw new Error('Open the Tauri edition to manage MCP servers and agent skills.');
};

const api: OllamaStudioApi = {
  getRuntimeInfo: () => ipcRenderer.invoke('app:getRuntimeInfo'),
  getHardwareInfo: (refresh) => ipcRenderer.invoke('app:getHardwareInfo', refresh),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  readClipboardText: () => ipcRenderer.invoke('clipboard:readText'),
  writeClipboardText: (text) => ipcRenderer.invoke('clipboard:writeText', text),
  setUiZoomFactor: (factor) => {
    const clamped = Math.max(0.85, Math.min(1.4, Number(factor) || 1));
    webFrame.setZoomFactor(clamped);
  },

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
  loadModel: (modelName, hostUrl) =>
    ipcRenderer.invoke('ollama:loadModel', modelName, hostUrl),
  unloadModel: (modelName, hostUrl) =>
    ipcRenderer.invoke('ollama:unloadModel', modelName, hostUrl),
  loadTunedModel: (input) => ipcRenderer.invoke('ollama:loadTunedModel', input),
  createTunedModel: (input) => ipcRenderer.invoke('ollama:createTunedModel', input),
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
  },

  pickDirectory: (defaultPath) => ipcRenderer.invoke('dialog:pickDirectory', defaultPath),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  saveProject: (input) => ipcRenderer.invoke('projects:save', input),
  deleteProject: (projectId) => ipcRenderer.invoke('projects:delete', projectId),
  getProjectGitStatus: (rootPath) => ipcRenderer.invoke('projects:gitStatus', rootPath),
  listProjectFiles: (rootPath, relativeSubdir) =>
    ipcRenderer.invoke('projects:listFiles', rootPath, relativeSubdir),

  listHarnesses: () => ipcRenderer.invoke('harnesses:list'),
  saveCustomHarness: (input) => ipcRenderer.invoke('harnesses:saveCustom', input),
  deleteCustomHarness: (harnessId) => ipcRenderer.invoke('harnesses:deleteCustom', harnessId),
  detectHarnessHealth: (harnessIds) =>
    ipcRenderer.invoke('harnesses:detectHealth', harnessIds),
  previewHarnessLaunch: (input) => ipcRenderer.invoke('harnesses:previewLaunch', input),
  previewProjectConfigSync: (input) =>
    ipcRenderer.invoke('harnesses:previewConfigSync', input),
  applyProjectConfigSync: (input) =>
    ipcRenderer.invoke('harnesses:applyConfigSync', input),

  launchHarnessPty: (input) => ipcRenderer.invoke('pty:launch', input),
  listPtySessions: () => ipcRenderer.invoke('pty:list'),
  writePtyInput: (sessionId, data) => ipcRenderer.invoke('pty:write', sessionId, data),
  resizePty: (sessionId, cols, rows) =>
    ipcRenderer.invoke('pty:resize', sessionId, cols, rows),
  killPtySession: (sessionId) => ipcRenderer.invoke('pty:kill', sessionId),
  onPtyEvent: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, event: PtyStreamEvent) => {
      callback(event);
    };
    ipcRenderer.on('pty:event', handler);
    return () => {
      ipcRenderer.removeListener('pty:event', handler);
    };
  },

  getProxyStatus: () => ipcRenderer.invoke('proxy:getStatus'),
  updateProxyConfig: (patch) => ipcRenderer.invoke('proxy:updateConfig', patch),
  startProxy: (targetHostUrl) => ipcRenderer.invoke('proxy:start', targetHostUrl),
  stopProxy: () => ipcRenderer.invoke('proxy:stop'),
  setProxyTarget: (targetHostUrl) => ipcRenderer.invoke('proxy:setTarget', targetHostUrl),
  listTrafficLogs: () => ipcRenderer.invoke('proxy:listLogs'),
  clearTrafficLogs: () => ipcRenderer.invoke('proxy:clearLogs'),
  onTrafficLogsUpdated: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, logs: TrafficLogEntry[]) => {
      callback(logs);
    };
    ipcRenderer.on('proxy:trafficUpdated', handler);
    return () => {
      ipcRenderer.removeListener('proxy:trafficUpdated', handler);
    };
  },

  getDaemonState: () => ipcRenderer.invoke('daemon:getState'),
  saveDaemonConfig: (patch) => ipcRenderer.invoke('daemon:saveConfig', patch),
  startManagedOllama: () => ipcRenderer.invoke('daemon:startManaged'),
  stopManagedOllama: () => ipcRenderer.invoke('daemon:stopManaged'),
  getSystemdOllamaStatus: () => ipcRenderer.invoke('daemon:getSystemdStatus'),
  controlSystemdOllama: (action) => ipcRenderer.invoke('daemon:controlSystemd', action),

  getActivityState: () => ipcRenderer.invoke('activity:getState'),
  clearActivityLogs: () => ipcRenderer.invoke('activity:clear'),
  setSystemOllamaTail: (enabled) => ipcRenderer.invoke('activity:setSystemTail', enabled),
  onActivityUpdated: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, state: ActivityStreamState) => {
      callback(state);
    };
    ipcRenderer.on('activity:updated', handler);
    return () => {
      ipcRenderer.removeListener('activity:updated', handler);
    };
  },

  getAppSettings: () => ipcRenderer.invoke('settings:get'),
  saveAppSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  resetAppSettings: () => ipcRenderer.invoke('settings:reset'),
  saveCustomTheme: (preset) => ipcRenderer.invoke('settings:saveCustomTheme', preset),
  deleteCustomTheme: (themeId) => ipcRenderer.invoke('settings:deleteCustomTheme', themeId),

  listInstalledRuntimes: () => ipcRenderer.invoke('runtime:listInstalled'),
  listRemoteOllamaReleases: (includePrereleases) =>
    ipcRenderer.invoke('runtime:listRemote', includePrereleases),
  downloadOllamaRuntime: (asset) => ipcRenderer.invoke('runtime:download', asset),
  cancelRuntimeDownload: (id) => ipcRenderer.invoke('runtime:cancelDownload', id),
  uninstallOllamaRuntime: (runtimeId) => ipcRenderer.invoke('runtime:uninstall', runtimeId),
  onRuntimeDownloadProgress: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      progress: RuntimeDownloadProgress
    ) => {
      callback(progress);
    };
    ipcRenderer.on('runtime:downloadProgress', handler);
    return () => {
      ipcRenderer.removeListener('runtime:downloadProgress', handler);
    };
  },

  listMcpServers: async () => [],
  saveMcpServer: nativeAgentToolsRequired,
  deleteMcpServer: nativeAgentToolsRequired,
  testMcpServer: nativeAgentToolsRequired,
  listMcpTools: async () => [],
  importMcpJson: nativeAgentToolsRequired,
  exportMcpJson: nativeAgentToolsRequired,
  resolveToolApproval: nativeAgentToolsRequired,
  listSkills: async () => [],
  saveSkill: nativeAgentToolsRequired,
  deleteSkill: nativeAgentToolsRequired,
  importSkillMarkdown: nativeAgentToolsRequired,

  getTelemetryState: async () => ({ history: [], autoUnloadEvents: [] }),
  sampleTelemetryNow: async () => ({
    timestamp: new Date().toISOString(),
    gpus: [],
    ramUsedBytes: 0,
    ramTotalBytes: 0,
    gamemodeActive: false
  }),
  onTelemetryUpdated: () => () => {},
  unloadAllModels: async (hostUrl) => ({ unloaded: [], hostUrl: hostUrl ?? '' }),
  exportSettingsProfile: nativeAgentToolsRequired,
  importSettingsProfile: nativeAgentToolsRequired,
  toggleQuickChatWindow: async () => {},
  onDesktopAction: () => () => {}
};

contextBridge.exposeInMainWorld('ollamaStudio', api);
