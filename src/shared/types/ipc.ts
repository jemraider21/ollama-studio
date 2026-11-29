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
  getRuntimeInfo: () => Promise<AppRuntimeInfo>;
  pingOllama: (hostUrl?: string) => Promise<OllamaPingResult>;
  openExternal: (url: string) => Promise<void>;
}
