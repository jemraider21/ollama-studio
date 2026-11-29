import type { MemoryFitEstimate } from './ollama';

export type ModelProviderType =
  | 'ollama-registry'
  | 'huggingface'
  | 'oci-registry'
  | 'openai'
  | 'anthropic'
  | 'google-gemini'
  | 'openrouter'
  | 'openai-compatible';

export type ModelCapability = 'tools' | 'vision' | 'thinking' | 'embedding';

export interface ModelSearchQuery {
  query: string;
  capabilities?: ModelCapability[];
  limit?: number;
}

export interface ModelVariant {
  id: string;
  label: string;
  quantization?: string;
  parameterSize?: string;
  sizeBytes?: number;
  contextLength?: number;
  pullRef: string;
  fit?: MemoryFitEstimate;
}

export interface ModelSearchResult {
  id: string;
  providerId: string;
  name: string;
  summary: string;
  capabilities: ModelCapability[];
  downloads?: string;
  popularityScore?: number;
  updatedAt?: string;
  url?: string;
  parameterSizes?: string[];
  minParamBillions?: number;
  estimatedFit?: MemoryFitEstimate;
  variants?: ModelVariant[];
}

export interface InferenceModel {
  id: string;
  providerId: string;
  providerName: string;
  providerType: ModelProviderType | 'ollama-host';
  displayName: string;
  isLocal: boolean;
  capabilities: ModelCapability[];
  sizeBytes?: number;
  contextLength?: number;
  hostId?: string;
}

export interface ProviderConfig {
  id: string;
  name: string;
  type: ModelProviderType;
  builtIn: boolean;
  enabled: boolean;
  supportsSearch: boolean;
  supportsPull: boolean;
  supportsInference: boolean;
  baseUrl?: string;
  registryHost?: string;
  hasApiKey: boolean;
  defaultModels?: string[];
  description?: string;
}

export interface SaveProviderInput {
  id?: string;
  name: string;
  type: ModelProviderType;
  enabled: boolean;
  baseUrl?: string;
  registryHost?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  defaultModels?: string[];
  description?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  message: string;
  modelCount?: number;
}
