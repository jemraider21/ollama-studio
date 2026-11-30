import type { OllamaEngineSettings } from './settings';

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

export type SystemdOllamaAction = 'enable' | 'disable' | 'start' | 'stop' | 'restart';

export interface SystemdOllamaStatus {
  available: boolean;
  unitFound: boolean;
  activeState: string;
  enabledState: string;
  isActive: boolean;
  startOnBoot: boolean;
}

export interface SystemdControlResult {
  ok: boolean;
  message: string;
  status: SystemdOllamaStatus;
}

export interface OllamaDaemonConfig {
  hostBind: string;
  contextLength: number;
  flashAttention: boolean;
  kvCacheType: OllamaKvCacheType;
  maxLoadedModels: number;
  numParallel: number;
  allowCors: boolean;
  gpuOverheadMb: number;
  schedSpread: boolean;
  maxQueue: number;
  loadTimeout: string;
  keepAlive: string;
  noHistory: boolean;
  autoStartWithStudio: boolean;
  stopOnStudioQuit: boolean;
}

export const DEFAULT_DAEMON_CONFIG: OllamaDaemonConfig = {
  hostBind: '127.0.0.1:11434',
  contextLength: 32768,
  flashAttention: true,
  kvCacheType: 'f16',
  maxLoadedModels: 2,
  numParallel: 2,
  allowCors: true,
  gpuOverheadMb: 0,
  schedSpread: false,
  maxQueue: 512,
  loadTimeout: '5m',
  keepAlive: '5m',
  noHistory: false,
  autoStartWithStudio: false,
  stopOnStudioQuit: true
};

export function buildOllamaEnvVars(
  config: OllamaDaemonConfig,
  engine?: OllamaEngineSettings
): Record<string, string> {
  const env: Record<string, string> = {
    OLLAMA_HOST: config.hostBind || '127.0.0.1:11434',
    OLLAMA_CONTEXT_LENGTH: String(Math.max(2048, Math.round(config.contextLength || 32768))),
    OLLAMA_FLASH_ATTENTION: config.flashAttention ? '1' : '0',
    OLLAMA_KV_CACHE_TYPE: config.kvCacheType || 'f16',
    OLLAMA_MAX_LOADED_MODELS: String(Math.max(1, Math.round(config.maxLoadedModels || 2))),
    OLLAMA_NUM_PARALLEL: String(Math.max(1, Math.round(config.numParallel || 2))),
    OLLAMA_MAX_QUEUE: String(Math.max(1, Math.round(config.maxQueue || 512))),
    OLLAMA_LOAD_TIMEOUT: config.loadTimeout?.trim() || '5m',
    OLLAMA_KEEP_ALIVE: config.keepAlive?.trim() || '5m'
  };

  if (config.allowCors) {
    env.OLLAMA_ORIGINS = '*';
  }
  if ((config.gpuOverheadMb ?? 0) > 0) {
    env.OLLAMA_GPU_OVERHEAD = String(Math.round(config.gpuOverheadMb) * 1024 * 1024);
  }
  if (config.schedSpread) {
    env.OLLAMA_SCHED_SPREAD = '1';
  }
  if (config.noHistory) {
    env.OLLAMA_NOHISTORY = '1';
  }

  if (engine) {
    if (engine.customModelsDir.trim()) {
      env.OLLAMA_MODELS = engine.customModelsDir.trim();
    }
    if (
      engine.keepAliveDefault.trim() &&
      config.keepAlive === DEFAULT_DAEMON_CONFIG.keepAlive &&
      engine.keepAliveDefault.trim() !== DEFAULT_DAEMON_CONFIG.keepAlive
    ) {
      env.OLLAMA_KEEP_ALIVE = engine.keepAliveDefault.trim();
    }
    if (engine.enableDebugLogs) {
      env.OLLAMA_DEBUG = '1';
    }
    if (engine.gpuBackendOverride === 'vulkan') {
      env.OLLAMA_VULKAN = '1';
    } else if (engine.gpuBackendOverride === 'cpu') {
      env.CUDA_VISIBLE_DEVICES = '';
      env.ROCR_VISIBLE_DEVICES = '';
      env.OLLAMA_LLM_LIBRARY = 'cpu';
    } else if (engine.gpuBackendOverride === 'cuda') {
      env.OLLAMA_LLM_LIBRARY = 'cuda_v12';
    } else if (engine.gpuBackendOverride === 'rocm') {
      env.OLLAMA_LLM_LIBRARY = 'rocm';
    }
    for (const [k, v] of Object.entries(engine.customEnvVars)) {
      if (k.trim()) {
        env[k.trim()] = v;
      }
    }
  }

  return env;
}

export function buildSystemdOverrideContent(
  config: OllamaDaemonConfig,
  engine?: OllamaEngineSettings
): string {
  const env = buildOllamaEnvVars(config, engine);
  const lines = ['[Service]'];
  for (const [key, value] of Object.entries(env)) {
    const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    lines.push(`Environment="${key}=${escaped}"`);
  }
  return `${lines.join('\n')}\n`;
}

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
