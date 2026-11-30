export type MemoryFitLevel = 'vram' | 'partial' | 'cpu' | 'too-large' | 'unknown';

export interface GpuInfo {
  name: string;
  vendor: 'nvidia' | 'amd' | 'intel' | 'unknown';
  vramTotalBytes: number;
  vramFreeBytes: number | null;
}

export interface HardwareInfo {
  ramTotalBytes: number;
  ramFreeBytes: number;
  totalVramBytes: number;
  gpus: GpuInfo[];
  detectedAt: string;
}

export interface MemoryFitEstimate {
  level: MemoryFitLevel;
  label: string;
  estimatedRequiredBytes: number;
  reason: string;
}

export interface OllamaHostProfile {
  id: string;
  name: string;
  url: string;
  isLocal: boolean;
  isDefault?: boolean;
  headers?: Record<string, string>;
}

export interface LocalOllamaStatus {
  binaryFound: boolean;
  binaryPath: string | null;
  modelsDir: string | null;
  existingModelManifests: number;
  systemdState: string | null;
}

export interface OllamaModelDetails {
  parent_model?: string;
  format?: string;
  family?: string;
  families?: string[] | null;
  parameter_size?: string;
  quantization_level?: string;
}

export type ModelRole =
  | 'llm'
  | 'vision'
  | 'reasoning'
  | 'embedding'
  | 'reranker'
  | 'drafter';

export interface InstalledOllamaModel {
  name: string;
  model: string;
  modified_at: string;
  size: number;
  digest: string;
  details: OllamaModelDetails;
  source: 'ollama-library' | 'huggingface' | 'custom';
  fit: MemoryFitEstimate;
  capabilities?: string[];
  role?: ModelRole;
  isTunedVariant?: boolean;
  contextLength?: number | null;
  architecture?: string | null;
}

export interface OllamaModelShowInfo {
  name: string;
  license?: string;
  modelfile?: string;
  parameters?: string;
  template?: string;
  system?: string;
  details: OllamaModelDetails;
  capabilities: string[];
  contextLength: number | null;
  tunedNumCtx?: number | null;
  tunedTemperature?: number | null;
  tunedNumGpu?: number | null;
  parameterCount: number | null;
  architecture: string | null;
}

export interface RunningOllamaModel {
  name: string;
  model: string;
  size: number;
  digest: string;
  details: OllamaModelDetails;
  expires_at: string;
  size_vram: number;
  context_length?: number;
}

export interface OllamaModelTuningParams {
  numCtx: number;
  keepAlive: string;
  temperature?: number | null;
  topP?: number | null;
  repeatPenalty?: number | null;
  numGpu?: number | null;
}

export interface LoadTunedModelInput {
  modelName: string;
  hostUrl?: string;
  tuning: OllamaModelTuningParams;
}

export interface CreateTunedModelInput {
  baseModel: string;
  newModelName: string;
  hostUrl?: string;
  tuning: OllamaModelTuningParams;
}

export type PullJobStatus =
  | 'queued'
  | 'pulling'
  | 'verifying'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface PullJob {
  id: string;
  hostId: string;
  hostUrl: string;
  modelRef: string;
  providerId: string;
  status: PullJobStatus;
  statusText: string;
  digest?: string;
  completedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSec: number;
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

export interface GpuTelemetrySample {
  gpuIndex: number;
  name: string;
  vendor: 'nvidia' | 'amd' | 'intel' | 'unknown';
  utilizationPercent?: number;
  vramUsedBytes: number;
  vramTotalBytes: number;
  temperatureC?: number;
  powerDrawWatts?: number;
  powerLimitWatts?: number;
}

export interface AutoUnloadEvent {
  timestamp: string;
  trigger: 'game-mode' | 'idle' | 'manual';
  reason: string;
  unloadedModels: string[];
}

export interface TelemetrySnapshot {
  timestamp: string;
  gpus: GpuTelemetrySample[];
  ramUsedBytes: number;
  ramTotalBytes: number;
  gamemodeActive: boolean;
  gamemodeSource?: string;
  desktopIdleSeconds?: number;
}

export interface TelemetryState {
  history: TelemetrySnapshot[];
  latest?: TelemetrySnapshot;
  autoUnloadEvents: AutoUnloadEvent[];
}
