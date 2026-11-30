import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import type { ChatStreamEvent } from '@shared/types/chat';
import type { PtyStreamEvent } from '@shared/types/harnesses';
import type { OllamaStudioApi } from '@shared/types/ipc';
import type { PullJob } from '@shared/types/ollama';
import type { ActivityStreamState, TrafficLogEntry } from '@shared/types/server';
import type { RuntimeDownloadProgress } from '@shared/types/settings';

function subscribeEvent<T>(eventName: string, callback: (payload: T) => void): () => void {
  let active = true;
  let unlisten: UnlistenFn | null = null;
  void listen<T>(eventName, (event) => {
    if (active) callback(event.payload);
  }).then((fn) => {
    if (!active) {
      fn();
    } else {
      unlisten = fn;
    }
  });
  return () => {
    active = false;
    if (unlisten) {
      unlisten();
      unlisten = null;
    }
  };
}

function createTauriStudioApi(): OllamaStudioApi {
  return {
    getRuntimeInfo: () => invoke('app_get_runtime_info'),
    getHardwareInfo: (refresh) => invoke('app_get_hardware_info', { refresh }),
    openExternal: (url) => invoke('app_open_external', { url }),
    readClipboardText: () => invoke('clipboard_read_text'),
    writeClipboardText: (text) => invoke('clipboard_write_text', { text }),
    setUiZoomFactor: (factor) => {
      const clamped = Math.max(0.85, Math.min(1.4, Number(factor) || 1));
      void getCurrentWebview().setZoom(clamped).catch(() => {
        // Ignore if webview zoom is unavailable in test/browser context
      });
    },

    listHosts: () => invoke('hosts_list'),
    saveHost: (host) => invoke('hosts_save', { host }),
    deleteHost: (hostId) => invoke('hosts_delete', { hostId }),
    pingOllama: (hostUrl) => invoke('app_ping_ollama', { hostUrl }),
    detectLocalOllama: () => invoke('ollama_detect_local'),
    startLocalOllama: () => invoke('ollama_start_local'),

    listInstalledModels: (hostUrl) => invoke('ollama_list_installed_models', { hostUrl }),
    showModel: (modelName, hostUrl) => invoke('ollama_show_model', { modelName, hostUrl }),
    listRunningModels: (hostUrl) => invoke('ollama_list_running_models', { hostUrl }),
    loadModel: (modelName, hostUrl) => invoke('ollama_load_model', { modelName, hostUrl }),
    unloadModel: (modelName, hostUrl) => invoke('ollama_unload_model', { modelName, hostUrl }),
    loadTunedModel: (input) => invoke('ollama_load_tuned_model', { input }),
    createTunedModel: (input) => invoke('ollama_create_tuned_model', { input }),
    deleteModel: (modelName, hostUrl) => invoke('ollama_delete_model', { modelName, hostUrl }),
    copyModel: (source, destination, hostUrl) =>
      invoke('ollama_copy_model', { source, destination, hostUrl }),

    startPull: (input) => invoke('ollama_start_pull', { input }),
    cancelPull: (jobId) => invoke('ollama_cancel_pull', { jobId }),
    listPullJobs: () => invoke('ollama_list_pull_jobs'),
    clearFinishedPullJobs: () => invoke('ollama_clear_finished_pull_jobs'),
    onPullJobsUpdated: (cb) => subscribeEvent<PullJob[]>('ollama:pullJobsUpdated', cb),

    listProviders: () => invoke('providers_list'),
    saveProvider: (input) => invoke('providers_save', { input }),
    deleteProvider: (providerId) => invoke('providers_delete', { providerId }),
    testProvider: (providerId) => invoke('providers_test', { providerId }),
    searchProvider: (providerId, query) => invoke('providers_search', { providerId, query }),
    getProviderVariants: (providerId, modelId) =>
      invoke('providers_get_variants', { providerId, modelId }),

    listAllInferenceModels: (activeHostId) =>
      invoke('models_list_all_inference', { activeHostId }),

    listChatSessions: (search) => invoke('chat_list_sessions', { search }),
    createChatSession: (input) => invoke('chat_create_session', { input }),
    getChatSession: (sessionId) => invoke('chat_get_session', { sessionId }),
    updateChatSession: (sessionId, patch) => invoke('chat_update_session', { sessionId, patch }),
    deleteChatSession: (sessionId) => invoke('chat_delete_session', { sessionId }),
    branchChatSession: (sessionId, upToMessageId) =>
      invoke('chat_branch_session', { sessionId, upToMessageId }),
    exportChatSession: (sessionId, format) =>
      invoke('chat_export_session', { sessionId, format }),
    sendChatMessage: (input) => invoke('chat_send_message', { input }),
    stopChatStream: (streamId) => invoke('chat_stop_stream', { streamId }),
    onChatStreamEvent: (cb) => subscribeEvent<ChatStreamEvent>('chat:streamEvent', cb),

    pickDirectory: (defaultPath) => invoke('dialog_pick_directory', { defaultPath }),
    listProjects: () => invoke('projects_list'),
    saveProject: (input) => invoke('projects_save', { input }),
    deleteProject: (projectId) => invoke('projects_delete', { projectId }),
    getProjectGitStatus: (rootPath) => invoke('projects_git_status', { rootPath }),
    listProjectFiles: (rootPath, relativeSubdir) =>
      invoke('projects_list_files', { rootPath, relativeSubdir }),

    listHarnesses: () => invoke('harnesses_list'),
    saveCustomHarness: (input) => invoke('harnesses_save_custom', { input }),
    deleteCustomHarness: (harnessId) => invoke('harnesses_delete_custom', { harnessId }),
    detectHarnessHealth: (harnessIds) => invoke('harnesses_detect_health', { harnessIds }),
    previewHarnessLaunch: (input) => invoke('harnesses_preview_launch', { input }),
    previewProjectConfigSync: (input) => invoke('harnesses_preview_config_sync', { input }),
    applyProjectConfigSync: (input) => invoke('harnesses_apply_config_sync', { input }),

    launchHarnessPty: (input) => invoke('pty_launch', { input }),
    listPtySessions: () => invoke('pty_list'),
    writePtyInput: (sessionId, data) => invoke('pty_write', { sessionId, data }),
    resizePty: (sessionId, cols, rows) => invoke('pty_resize', { sessionId, cols, rows }),
    killPtySession: (sessionId) => invoke('pty_kill', { sessionId }),
    onPtyEvent: (cb) => subscribeEvent<PtyStreamEvent>('pty:event', cb),

    getProxyStatus: () => invoke('proxy_get_status'),
    updateProxyConfig: (patch) => invoke('proxy_update_config', { patch }),
    startProxy: (targetHostUrl) => invoke('proxy_start', { targetHostUrl }),
    stopProxy: () => invoke('proxy_stop'),
    setProxyTarget: (targetHostUrl) => invoke('proxy_set_target', { targetHostUrl }),
    listTrafficLogs: () => invoke('proxy_list_logs'),
    clearTrafficLogs: () => invoke('proxy_clear_logs'),
    onTrafficLogsUpdated: (cb) => subscribeEvent<TrafficLogEntry[]>('proxy:trafficUpdated', cb),

    getDaemonState: () => invoke('daemon_get_state'),
    saveDaemonConfig: (patch) => invoke('daemon_save_config', { patch }),
    startManagedOllama: () => invoke('daemon_start_managed'),
    stopManagedOllama: () => invoke('daemon_stop_managed'),
    getSystemdOllamaStatus: () => invoke('daemon_get_systemd_status'),
    controlSystemdOllama: (action) => invoke('daemon_control_systemd', { action }),

    getActivityState: () => invoke('activity_get_state'),
    clearActivityLogs: () => invoke('activity_clear'),
    setSystemOllamaTail: (enabled) => invoke('activity_set_system_tail', { enabled }),
    onActivityUpdated: (cb) => subscribeEvent<ActivityStreamState>('activity:updated', cb),

    getAppSettings: () => invoke('settings_get'),
    saveAppSettings: (patch) => invoke('settings_save', { patch }),
    resetAppSettings: () => invoke('settings_reset'),
    saveCustomTheme: (preset) => invoke('settings_save_custom_theme', { preset }),
    deleteCustomTheme: (themeId) => invoke('settings_delete_custom_theme', { themeId }),

    listInstalledRuntimes: () => invoke('runtime_list_installed'),
    listRemoteOllamaReleases: (includePrereleases) =>
      invoke('runtime_list_remote', { includePrereleases }),
    downloadOllamaRuntime: (asset) => invoke('runtime_download', { asset }),
    cancelRuntimeDownload: (id) => invoke('runtime_cancel_download', { id }),
    uninstallOllamaRuntime: (runtimeId) => invoke('runtime_uninstall', { runtimeId }),
    onRuntimeDownloadProgress: (cb) =>
      subscribeEvent<RuntimeDownloadProgress>('runtime:downloadProgress', cb),

    listMcpServers: () => invoke('mcp_list_servers'),
    saveMcpServer: (input) => invoke('mcp_save_server', { input }),
    deleteMcpServer: (serverId) => invoke('mcp_delete_server', { serverId }),
    testMcpServer: (serverId) => invoke('mcp_test_server', { serverId }),
    listMcpTools: (serverIds) => invoke('mcp_list_tools', { serverIds }),
    importMcpJson: (rawJson) => invoke('mcp_import_json', { rawJson }),
    exportMcpJson: () => invoke('mcp_export_json'),
    resolveToolApproval: (callId, approved) =>
      invoke('chat_resolve_tool_approval', { callId, approved }),

    listSkills: () => invoke('skills_list'),
    saveSkill: (input) => invoke('skills_save', { input }),
    deleteSkill: (skillId) => invoke('skills_delete', { skillId }),
    importSkillMarkdown: (rawMarkdown, sourcePath) =>
      invoke('skills_import_markdown', { rawMarkdown, sourcePath }),

    getTelemetryState: () => invoke('telemetry_get_state'),
    sampleTelemetryNow: () => invoke('telemetry_sample_now'),
    onTelemetryUpdated: (cb) => subscribeEvent('telemetry:updated', cb),
    unloadAllModels: (hostUrl) => invoke('ollama_unload_all_models', { hostUrl }),
    exportSettingsProfile: () => invoke('profile_export_json'),
    importSettingsProfile: (rawJson) => invoke('profile_import_json', { rawJson }),
    toggleQuickChatWindow: () => invoke('desktop_toggle_quick_chat'),
    onDesktopAction: (cb) => subscribeEvent('desktop:action', cb)
  };
}

/**
 * Installs `window.ollamaStudio` backed by Tauri v2 IPC when running inside the Rust/Tauri shell.
 * When running inside Electron (side-by-side transition), preload already provides `window.ollamaStudio`.
 */
export function initStudioBridge(): void {
  if (typeof window === 'undefined') return;
  if (window.ollamaStudio) return;
  if ('__TAURI_INTERNALS__' in window) {
    window.ollamaStudio = createTauriStudioApi();
  }
}
