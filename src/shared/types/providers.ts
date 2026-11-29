export type ModelProviderType =
  | 'ollama-registry'
  | 'huggingface'
  | 'oci-registry'
  | 'openai-compatible'
  | 'anthropic'
  | 'google-gemini';

export type ModelCapability = 'tools' | 'vision' | 'thinking' | 'embedding';

export interface ModelSearchQuery {
  query: string;
  capabilities?: ModelCapability[];
  limit?: number;
  cursor?: string;
}

export interface ModelVariant {
  id: string;
  label: string;
  quantization?: string;
  parameterSize?: string;
  sizeBytes?: number;
  contextLength?: number;
  pullRef?: string;
}

export interface ModelSearchResult {
  id: string;
  providerId: string;
  name: string;
  summary: string;
  capabilities: ModelCapability[];
  downloads?: number;
  updatedAt?: string;
  variants?: ModelVariant[];
}

export interface InferenceModel {
  id: string;
  providerId: string;
  providerName: string;
  displayName: string;
  isLocal: boolean;
  capabilities: ModelCapability[];
  contextLength?: number;
}

export interface ModelProvider {
  id: string;
  name: string;
  type: ModelProviderType;
  enabled: boolean;
  supportsSearch: boolean;
  supportsPull: boolean;
  supportsInference: boolean;
  config: Record<string, unknown>;
  search?: (query: ModelSearchQuery) => Promise<ModelSearchResult[]>;
  getVariants?: (modelId: string) => Promise<ModelVariant[]>;
  resolvePullRef?: (modelId: string, variantId: string) => string;
  listModels?: () => Promise<InferenceModel[]>;
}
