import type {
  ChatSession,
  ChatSessionSummary,
  ChatStreamEvent,
  CreateChatSessionInput,
  SendChatMessageInput,
  UpdateChatSessionInput
} from './chat';
import type {
  HarnessDefinition,
  HarnessHealthInfo,
  HarnessLaunchPreview,
  LaunchHarnessPtyInput,
  ProjectConfigPreview,
  ProjectGitStatus,
  ProjectWorkspace,
  PtySessionInfo,
  PtyStreamEvent,
  SaveCustomHarnessInput,
  SaveProjectWorkspaceInput,
  WorkspaceFileEntry
} from './harnesses';
import type {
  CreateTunedModelInput,
  HardwareInfo,
  InstalledOllamaModel,
  LoadTunedModelInput,
  LocalOllamaStatus,
  OllamaHostProfile,
  OllamaModelShowInfo,
  PullJob,
  RunningOllamaModel,
  TelemetrySnapshot,
  TelemetryState
} from './ollama';
import type {
  ActivityStreamState,
  OllamaDaemonConfig,
  OllamaDaemonState,
  ProxyConfig,
  ProxyStatus,
  SystemdControlResult,
  SystemdOllamaAction,
  SystemdOllamaStatus,
  TrafficLogEntry
} from './server';
import type {
  AppSettings,
  InstalledOllamaRuntime,
  ProfileImportSummary,
  RemoteOllamaReleaseAsset,
  RuntimeDownloadProgress,
  ThemePreset
} from './settings';
import type {
  AgentSkill,
  McpServerConfig,
  McpServerStatus,
  McpToolInfo,
  SaveAgentSkillInput,
  SaveMcpServerInput
} from './mcp';
import type {
  InferenceModel,
  ModelSearchQuery,
  ModelSearchResult,
  ModelVariant,
  ProviderConfig,
  ProviderTestResult,
  SaveProviderInput
} from './providers';

export type NavigationTab =
  | 'discover'
  | 'library'
  | 'chat'
  | 'harnesses'
  | 'server'
  | 'settings';

export type ThemeMode = 'dark' | 'light';

export interface XdgPaths {
  configDir: string;
  dataDir: string;
  cacheDir: string;
}

export interface AppRuntimeInfo {
  appVersion: string;
  appId: string;
  platform: NodeJS.Platform;
  arch: string;
  electronVersion: string;
  nodeVersion: string;
  isFlatpak: boolean;
  flatpakId: string | null;
  safeStorageAvailable: boolean;
  paths: XdgPaths;
}

export interface OllamaPingResult {
  hostUrl: string;
  connected: boolean;
  version: string | null;
  latencyMs: number | null;
  error: string | null;
}

export interface OllamaStudioApi {
  // Runtime & system
  getRuntimeInfo: () => Promise<AppRuntimeInfo>;
  getHardwareInfo: (refresh?: boolean) => Promise<HardwareInfo>;
  openExternal: (url: string) => Promise<void>;
  readClipboardText: () => Promise<string>;
  writeClipboardText: (text: string) => Promise<void>;
  setUiZoomFactor: (factor: number) => void;

  // Ollama host management & existing-installation discovery
  listHosts: () => Promise<OllamaHostProfile[]>;
  saveHost: (host: Omit<OllamaHostProfile, 'id'> & { id?: string }) => Promise<OllamaHostProfile>;
  deleteHost: (hostId: string) => Promise<void>;
  pingOllama: (hostUrl?: string) => Promise<OllamaPingResult>;
  detectLocalOllama: () => Promise<LocalOllamaStatus>;
  startLocalOllama: () => Promise<{ started: boolean; message: string }>;

  // Ollama model library & runtime operations
  listInstalledModels: (hostUrl?: string) => Promise<InstalledOllamaModel[]>;
  showModel: (modelName: string, hostUrl?: string) => Promise<OllamaModelShowInfo>;
  listRunningModels: (hostUrl?: string) => Promise<RunningOllamaModel[]>;
  loadModel: (modelName: string, hostUrl?: string) => Promise<void>;
  unloadModel: (modelName: string, hostUrl?: string) => Promise<void>;
  loadTunedModel: (input: LoadTunedModelInput) => Promise<void>;
  createTunedModel: (input: CreateTunedModelInput) => Promise<{ modelName: string }>;
  deleteModel: (modelName: string, hostUrl?: string) => Promise<void>;
  copyModel: (source: string, destination: string, hostUrl?: string) => Promise<void>;

  // Pull queue
  startPull: (input: {
    modelRef: string;
    hostId: string;
    hostUrl: string;
    providerId: string;
  }) => Promise<PullJob>;
  cancelPull: (jobId: string) => Promise<void>;
  listPullJobs: () => Promise<PullJob[]>;
  clearFinishedPullJobs: () => Promise<void>;
  onPullJobsUpdated: (callback: (jobs: PullJob[]) => void) => () => void;

  // Pluggable model providers (Ollama Library, Hugging Face, Cloud AI, Custom)
  listProviders: () => Promise<ProviderConfig[]>;
  saveProvider: (input: SaveProviderInput) => Promise<ProviderConfig>;
  deleteProvider: (providerId: string) => Promise<void>;
  testProvider: (providerId: string) => Promise<ProviderTestResult>;
  searchProvider: (providerId: string, query: ModelSearchQuery) => Promise<ModelSearchResult[]>;
  getProviderVariants: (providerId: string, modelId: string) => Promise<ModelVariant[]>;

  // Unified inference model picker (Local Ollama + Remote Ollama + Cloud AI)
  listAllInferenceModels: (activeHostId?: string) => Promise<InferenceModel[]>;

  // Phase 2: Chat Playground (SQLite persistence + unified local/cloud streaming)
  listChatSessions: (search?: string) => Promise<ChatSessionSummary[]>;
  createChatSession: (input?: CreateChatSessionInput) => Promise<ChatSession>;
  getChatSession: (sessionId: string) => Promise<ChatSession | null>;
  updateChatSession: (
    sessionId: string,
    patch: UpdateChatSessionInput
  ) => Promise<ChatSessionSummary>;
  deleteChatSession: (sessionId: string) => Promise<void>;
  branchChatSession: (
    sessionId: string,
    upToMessageId: string
  ) => Promise<ChatSession>;
  exportChatSession: (
    sessionId: string,
    format: 'markdown' | 'json'
  ) => Promise<string>;
  sendChatMessage: (
    input: SendChatMessageInput
  ) => Promise<{ streamId: string; userMessageId: string; assistantMessageId: string }>;
  stopChatStream: (streamId: string) => Promise<void>;
  onChatStreamEvent: (callback: (event: ChatStreamEvent) => void) => () => void;

  // Phase 3: Agent Harness Workspace (Projects, Adapters, Config Sync & Hybrid PTY)
  pickDirectory: (defaultPath?: string) => Promise<string | null>;
  listProjects: () => Promise<ProjectWorkspace[]>;
  saveProject: (input: SaveProjectWorkspaceInput) => Promise<ProjectWorkspace>;
  deleteProject: (projectId: string) => Promise<void>;
  getProjectGitStatus: (rootPath: string) => Promise<ProjectGitStatus>;
  listProjectFiles: (rootPath: string, relativeSubdir?: string) => Promise<WorkspaceFileEntry[]>;

  listHarnesses: () => Promise<HarnessDefinition[]>;
  saveCustomHarness: (input: SaveCustomHarnessInput) => Promise<HarnessDefinition>;
  deleteCustomHarness: (harnessId: string) => Promise<void>;
  detectHarnessHealth: (harnessIds?: string[]) => Promise<HarnessHealthInfo[]>;
  previewHarnessLaunch: (input: LaunchHarnessPtyInput) => Promise<HarnessLaunchPreview>;
  previewProjectConfigSync: (input: LaunchHarnessPtyInput) => Promise<ProjectConfigPreview>;
  applyProjectConfigSync: (input: LaunchHarnessPtyInput) => Promise<{ filePath: string }>;

  launchHarnessPty: (input: LaunchHarnessPtyInput) => Promise<PtySessionInfo>;
  listPtySessions: () => Promise<PtySessionInfo[]>;
  writePtyInput: (sessionId: string, data: string) => Promise<void>;
  resizePty: (sessionId: string, cols: number, rows: number) => Promise<void>;
  killPtySession: (sessionId: string) => Promise<void>;
  onPtyEvent: (callback: (event: PtyStreamEvent) => void) => () => void;

  // Phase 4: Local Server, Ollama Daemon Config & Inspecting Traffic Proxy
  getProxyStatus: () => Promise<ProxyStatus>;
  updateProxyConfig: (patch: Partial<ProxyConfig>) => Promise<ProxyStatus>;
  startProxy: (targetHostUrl?: string) => Promise<ProxyStatus>;
  stopProxy: () => Promise<ProxyStatus>;
  setProxyTarget: (targetHostUrl: string) => Promise<ProxyStatus>;
  listTrafficLogs: () => Promise<TrafficLogEntry[]>;
  clearTrafficLogs: () => Promise<void>;
  onTrafficLogsUpdated: (callback: (logs: TrafficLogEntry[]) => void) => () => void;

  getDaemonState: () => Promise<OllamaDaemonState>;
  saveDaemonConfig: (patch: Partial<OllamaDaemonConfig>) => Promise<OllamaDaemonState>;
  startManagedOllama: () => Promise<{ started: boolean; message: string; state: OllamaDaemonState }>;
  stopManagedOllama: () => Promise<{ stopped: boolean; message: string; state: OllamaDaemonState }>;
  getSystemdOllamaStatus: () => Promise<SystemdOllamaStatus>;
  controlSystemdOllama: (action: SystemdOllamaAction) => Promise<SystemdControlResult>;

  getActivityState: () => Promise<ActivityStreamState>;
  clearActivityLogs: () => Promise<ActivityStreamState>;
  setSystemOllamaTail: (enabled: boolean) => Promise<ActivityStreamState>;
  onActivityUpdated: (callback: (state: ActivityStreamState) => void) => () => void;

  // Phase 5: Application Settings, Appearance Studio & Ollama Runtime Manager
  getAppSettings: () => Promise<AppSettings>;
  saveAppSettings: (patch: {
    appearance?: Partial<AppSettings['appearance']>;
    general?: Partial<AppSettings['general']>;
    chat?: Partial<AppSettings['chat']>;
    modelDefaults?: Partial<AppSettings['modelDefaults']>;
    developer?: Partial<AppSettings['developer']>;
    ollama?: Partial<AppSettings['ollama']>;
    desktop?: Partial<AppSettings['desktop']>;
  }) => Promise<AppSettings>;
  resetAppSettings: () => Promise<AppSettings>;
  saveCustomTheme: (preset: ThemePreset) => Promise<AppSettings>;
  deleteCustomTheme: (themeId: string) => Promise<AppSettings>;

  listInstalledRuntimes: () => Promise<InstalledOllamaRuntime[]>;
  listRemoteOllamaReleases: (includePrereleases?: boolean) => Promise<RemoteOllamaReleaseAsset[]>;
  downloadOllamaRuntime: (asset: RemoteOllamaReleaseAsset) => Promise<InstalledOllamaRuntime>;
  cancelRuntimeDownload: (id: string) => Promise<void>;
  uninstallOllamaRuntime: (runtimeId: string) => Promise<void>;
  onRuntimeDownloadProgress: (
    callback: (progress: RuntimeDownloadProgress) => void
  ) => () => void;

  // Phase 7: MCP Servers, Agent Skills & Chat Tool Approvals
  listMcpServers: () => Promise<McpServerConfig[]>;
  saveMcpServer: (input: SaveMcpServerInput) => Promise<McpServerConfig>;
  deleteMcpServer: (serverId: string) => Promise<void>;
  testMcpServer: (serverId: string) => Promise<McpServerStatus>;
  listMcpTools: (serverIds?: string[]) => Promise<McpToolInfo[]>;
  importMcpJson: (rawJson: string) => Promise<McpServerConfig[]>;
  exportMcpJson: () => Promise<string>;
  resolveToolApproval: (callId: string, approved: boolean) => Promise<void>;

  listSkills: () => Promise<AgentSkill[]>;
  saveSkill: (input: SaveAgentSkillInput) => Promise<AgentSkill>;
  deleteSkill: (skillId: string) => Promise<void>;
  importSkillMarkdown: (rawMarkdown: string, sourcePath?: string) => Promise<AgentSkill>;

  // Phase 9: Live GPU Telemetry, Smart Auto-Unload, Profile Backup & Desktop UX
  getTelemetryState: () => Promise<TelemetryState>;
  sampleTelemetryNow: () => Promise<TelemetrySnapshot>;
  onTelemetryUpdated: (callback: (state: TelemetryState) => void) => () => void;
  unloadAllModels: (hostUrl?: string) => Promise<{ unloaded: string[]; hostUrl: string }>;
  exportSettingsProfile: () => Promise<string>;
  importSettingsProfile: (rawJson: string) => Promise<ProfileImportSummary>;
  toggleQuickChatWindow: () => Promise<void>;
  onDesktopAction: (
    callback: (action: { type: string; payload?: string }) => void
  ) => () => void;
}
