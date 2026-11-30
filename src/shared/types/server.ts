export interface ProxyConfig {
  port: number;
  bindAddress: string;
  routeHarnessesThroughProxy: boolean;
  injectDefaultNumCtx: number | null;
  enableCors: boolean;
}

export const DEFAULT_PROXY_CONFIG: ProxyConfig = {
  port: 11435,
  bindAddress: '127.0.0.1',
  routeHarnessesThroughProxy: false,
  injectDefaultNumCtx: null,
  enableCors: true
};

export interface ProxyStatus {
  running: boolean;
  listenUrl: string;
  targetHostUrl: string;
  config: ProxyConfig;
  requestCount: number;
  error: string | null;
}

export interface TrafficLogEntry {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  targetUrl: string;
  endpointKind: 'ollama' | 'openai' | 'other';
  model: string | null;
  status: 'in-flight' | 'completed' | 'error';
  statusCode: number | null;
  streamed: boolean;
  ttftMs: number | null;
  latencyMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  requestHeaders: Record<string, string>;
  requestBody: string | null;
  responsePreview: string;
  error: string | null;
}

export type OllamaKvCacheType = 'f16' | 'q8_0' | 'q4_0';

export interface OllamaDaemonConfig {
  hostBind: string;
  contextLength: number;
  flashAttention: boolean;
  kvCacheType: OllamaKvCacheType;
  maxLoadedModels: number;
  numParallel: number;
  allowCors: boolean;
}

export const DEFAULT_DAEMON_CONFIG: OllamaDaemonConfig = {
  hostBind: '127.0.0.1:11434',
  contextLength: 32768,
  flashAttention: true,
  kvCacheType: 'f16',
  maxLoadedModels: 2,
  numParallel: 2,
  allowCors: true
};

export interface OllamaDaemonState {
  managedByStudio: boolean;
  managedPid: number | null;
  config: OllamaDaemonConfig;
  recentLogs: string[];
}

export type ActivityCategory =
  | 'request'
  | 'response'
  | 'model'
  | 'chat'
  | 'proxy'
  | 'harness'
  | 'ollama';
export type ActivityLevel = 'debug' | 'info' | 'success' | 'warn' | 'error';

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  category: ActivityCategory;
  level: ActivityLevel;
  model?: string | null;
  message: string;
  detail?: string;
  payloadLabel?: string;
  payload?: string;
}

export interface ActivityStreamState {
  entries: ActivityLogEntry[];
  tailingSystemOllama: boolean;
  systemTailError: string | null;
}
