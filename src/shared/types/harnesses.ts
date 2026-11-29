export type HarnessInteractionMode = 'pty' | 'structured';
export type HarnessConfigMode = 'ephemeral' | 'project-file';
export type ProjectKind = 'code' | 'work';

export interface HarnessDefinition {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  modes: HarnessInteractionMode[];
  binary: string;
  detectArgs: string[];
  installHint: string;
  argsTemplate: string[];
  envTemplate: Record<string, string>;
  supportsProjectConfigSync: boolean;
  projectConfigFile?: string;
}

export interface SaveCustomHarnessInput {
  id?: string;
  name: string;
  description?: string;
  binary: string;
  detectArgs?: string[];
  installHint?: string;
  argsTemplate?: string[];
  envTemplate?: Record<string, string>;
}

export interface HarnessHealthInfo {
  harnessId: string;
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
}

export interface ProjectWorkspace {
  id: string;
  name: string;
  kind: ProjectKind;
  rootPath: string;
  defaultHarnessId: string;
  defaultProviderId: string | null;
  defaultModelId: string | null;
  configMode: HarnessConfigMode;
  extraEnv?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface SaveProjectWorkspaceInput {
  id?: string;
  name: string;
  kind: ProjectKind;
  rootPath: string;
  defaultHarnessId?: string;
  defaultProviderId?: string | null;
  defaultModelId?: string | null;
  configMode?: HarnessConfigMode;
  extraEnv?: Record<string, string>;
}

export interface ProjectGitStatus {
  isGitRepo: boolean;
  branch: string | null;
  dirtyCount: number;
  changedFiles: Array<{ status: string; path: string }>;
}

export interface WorkspaceFileEntry {
  name: string;
  path: string;
  relativePath: string;
  isDirectory: boolean;
  sizeBytes?: number;
}

export interface HarnessLaunchContext {
  projectId: string;
  projectDir: string;
  harnessId: string;
  providerId: string;
  providerName: string;
  providerType: string;
  baseUrl: string;
  ollamaUrl: string;
  modelId: string;
  apiKey?: string | null;
  extraEnv?: Record<string, string>;
  configMode: HarnessConfigMode;
}

export interface HarnessLaunchSpec {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
}

export interface HarnessLaunchPreview {
  command: string;
  args: string[];
  cwd: string;
  maskedEnv: Record<string, string>;
}

export interface ProjectConfigPreview {
  harnessId: string;
  filePath: string;
  relativePath: string;
  exists: boolean;
  currentContent: string | null;
  nextContent: string;
}

export interface LaunchHarnessPtyInput {
  projectId: string;
  harnessId: string;
  providerId: string;
  modelId: string;
  hostId?: string;
  cols?: number;
  rows?: number;
}

export interface PtySessionInfo {
  sessionId: string;
  projectId: string;
  harnessId: string;
  harnessName: string;
  modelId: string;
  providerName: string;
  command: string;
  cwd: string;
  status: 'running' | 'exited';
  exitCode: number | null;
  startedAt: string;
}

export interface PtyStreamEvent {
  sessionId: string;
  type: 'data' | 'exit' | 'error';
  data?: string;
  exitCode?: number | null;
  error?: string;
}
