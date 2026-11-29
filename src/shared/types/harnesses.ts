export type HarnessInteractionMode = 'pty' | 'structured';
export type HarnessConfigMode = 'ephemeral' | 'project-file';
export type ProjectKind = 'code' | 'work';

export interface HarnessLaunchContext {
  projectId: string;
  projectDir: string;
  providerId: string;
  baseUrl: string;
  modelId: string;
  apiKey?: string;
  extraEnv?: Record<string, string>;
  configMode: HarnessConfigMode;
}

export interface HarnessLaunchSpec {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  protocol?: {
    type: 'acp' | 'http-sse' | 'mcp';
    endpoint?: string;
  };
}

export interface HarnessAdapter {
  id: string;
  name: string;
  description: string;
  modes: HarnessInteractionMode[];
  binary: string;
  detectCommand: string[];
  supportsProjectConfigSync: boolean;
  buildLaunchSpec: (ctx: HarnessLaunchContext) => HarnessLaunchSpec;
}

export interface ProjectWorkspace {
  id: string;
  name: string;
  kind: ProjectKind;
  rootPath: string;
  defaultHarnessId: string;
  defaultProviderId: string;
  defaultModelId: string;
  configMode: HarnessConfigMode;
  createdAt: string;
  updatedAt: string;
}
