import type { HardwareInfo } from '@shared/types/ollama';
import type {
  InferenceModel,
  ModelSearchQuery,
  ModelSearchResult,
  ModelVariant,
  ProviderConfig,
  ProviderTestResult
} from '@shared/types/providers';
import { listOllamaModels } from '../ollama/client';
import type { ConfigStore } from '../storage/configStore';
import { getHuggingFaceVariants, searchHuggingFaceGguf } from './huggingFace';
import { getOllamaLibraryVariants, searchOllamaLibrary } from './ollamaLibrary';

export class ProviderRegistry {
  constructor(private readonly configStore: ConfigStore) {}

  async searchProvider(
    providerId: string,
    query: ModelSearchQuery,
    hardware?: HardwareInfo
  ): Promise<ModelSearchResult[]> {
    const provider = this.configStore.listProviders().find((p) => p.id === providerId);
    if (!provider) {
      throw new Error(`Unknown provider "${providerId}"`);
    }

    if (provider.type === 'ollama-registry') {
      return searchOllamaLibrary(query, hardware);
    }

    if (provider.type === 'huggingface') {
      const token = this.configStore.getProviderApiKey(provider.id);
      return searchHuggingFaceGguf(query, token, hardware);
    }

    if (provider.type === 'oci-registry') {
      const ref = query.query.trim();
      if (!ref) return [];
      const host = (provider.registryHost ?? provider.baseUrl ?? '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
      const fullRef = host && !ref.startsWith(host) ? `${host}/${ref}` : ref;
      return [
        {
          id: fullRef,
          providerId: provider.id,
          name: fullRef,
          summary: `Direct pull from custom registry ${host || provider.name}`,
          capabilities: [],
          variants: [
            {
              id: 'direct',
              label: fullRef,
              pullRef: fullRef
            }
          ]
        }
      ];
    }

    return [];
  }

  async getProviderVariants(
    providerId: string,
    modelId: string,
    hardware: HardwareInfo
  ): Promise<ModelVariant[]> {
    const provider = this.configStore.listProviders().find((p) => p.id === providerId);
    if (!provider) {
      throw new Error(`Unknown provider "${providerId}"`);
    }

    if (provider.type === 'ollama-registry') {
      return getOllamaLibraryVariants(modelId, hardware);
    }

    if (provider.type === 'huggingface') {
      const token = this.configStore.getProviderApiKey(provider.id);
      return getHuggingFaceVariants(modelId, hardware, token);
    }

    if (provider.type === 'oci-registry') {
      return [
        {
          id: 'direct',
          label: modelId,
          pullRef: modelId
        }
      ];
    }

    return [];
  }

  private async fetchCloudModels(provider: ProviderConfig): Promise<InferenceModel[]> {
    const apiKey = this.configStore.getProviderApiKey(provider.id);
    const baseUrl = (provider.baseUrl ?? '').replace(/\/+$/, '');

    // OpenAI / OpenRouter / Custom OpenAI-compatible
    if (
      provider.type === 'openai' ||
      provider.type === 'openrouter' ||
      provider.type === 'openai-compatible'
    ) {
      if (!baseUrl) return [];
      if (provider.type !== 'openai-compatible' && !apiKey) return [];

      const headers: Record<string, string> = {};
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const response = await fetch(`${baseUrl}/models`, {
        headers,
        signal: AbortSignal.timeout(6000)
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }

      const payload = (await response.json()) as {
        data?: Array<{ id: string; context_length?: number }>;
      };

      const isLocalEndpoint =
        baseUrl.includes('127.0.0.1') || baseUrl.includes('localhost');

      return (payload.data ?? [])
        .map((m) => ({
          id: m.id,
          providerId: provider.id,
          providerName: provider.name,
          providerType: provider.type,
          displayName: m.id,
          isLocal: isLocalEndpoint,
          capabilities: [],
          contextLength: m.context_length
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
    }

    // Anthropic
    if (provider.type === 'anthropic') {
      if (!apiKey || !baseUrl) return [];

      const response = await fetch(`${baseUrl}/models`, {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        signal: AbortSignal.timeout(6000)
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }

      const payload = (await response.json()) as {
        data?: Array<{ id: string; display_name?: string }>;
      };

      const models = (payload.data ?? []).map((m) => ({
        id: m.id,
        providerId: provider.id,
        providerName: provider.name,
        providerType: provider.type,
        displayName: m.display_name || m.id,
        isLocal: false,
        capabilities: ['tools', 'vision'] as InferenceModel['capabilities']
      }));

      if (models.length > 0) return models;

      return (provider.defaultModels ?? []).map((id) => ({
        id,
        providerId: provider.id,
        providerName: provider.name,
        providerType: provider.type,
        displayName: id,
        isLocal: false,
        capabilities: ['tools', 'vision']
      }));
    }

    // Google Gemini
    if (provider.type === 'google-gemini') {
      if (!apiKey || !baseUrl) return [];

      const response = await fetch(
        `${baseUrl}/models?key=${encodeURIComponent(apiKey)}`,
        { signal: AbortSignal.timeout(6000) }
      );

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }

      const payload = (await response.json()) as {
        models?: Array<{
          name: string;
          displayName?: string;
          inputTokenLimit?: number;
          supportedGenerationMethods?: string[];
        }>;
      };

      return (payload.models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => {
          const cleanId = m.name.replace(/^models\//, '');
          return {
            id: cleanId,
            providerId: provider.id,
            providerName: provider.name,
            providerType: provider.type,
            displayName: m.displayName || cleanId,
            isLocal: false,
            capabilities: ['tools', 'vision'],
            contextLength: m.inputTokenLimit
          };
        });
    }

    return [];
  }

  async testProvider(providerId: string): Promise<ProviderTestResult> {
    const provider = this.configStore.listProviders().find((p) => p.id === providerId);
    if (!provider) {
      return { ok: false, message: 'Provider not found' };
    }

    try {
      if (provider.type === 'ollama-registry') {
        const res = await searchOllamaLibrary({ query: 'llama', limit: 3 });
        return {
          ok: true,
          message: `Connected to Ollama Library (${res.length} sample models fetched)`
        };
      }

      if (provider.type === 'huggingface') {
        const token = this.configStore.getProviderApiKey(provider.id);
        const res = await searchHuggingFaceGguf({ query: 'qwen', limit: 3 }, token);
        return {
          ok: true,
          message: `Connected to Hugging Face Hub (${res.length} sample GGUF repos fetched)`
        };
      }

      if (provider.type === 'oci-registry') {
        return {
          ok: Boolean(provider.registryHost || provider.baseUrl),
          message: provider.registryHost || provider.baseUrl
            ? `Registry configured: ${provider.registryHost || provider.baseUrl}`
            : 'Please set a registry hostname'
        };
      }

      const models = await this.fetchCloudModels(provider);
      return {
        ok: true,
        message: `Authenticated successfully (${models.length} models available)`,
        modelCount: models.length
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed'
      };
    }
  }

  async listAllInferenceModels(
    hardware: HardwareInfo,
    activeHostId?: string
  ): Promise<InferenceModel[]> {
    const results: InferenceModel[] = [];

    // 1. Models from configured Ollama hosts (active host prioritized first)
    const hosts = this.configStore.listHosts();
    const sortedHosts = [...hosts].sort((a, b) => {
      if (a.id === activeHostId) return -1;
      if (b.id === activeHostId) return 1;
      return a.isDefault ? -1 : 1;
    });

    await Promise.all(
      sortedHosts.map(async (host) => {
        try {
          const models = await listOllamaModels(hardware, host.url, host.headers);
          for (const model of models) {
            results.push({
              id: model.name,
              providerId: `ollama-host:${host.id}`,
              providerName: host.name,
              providerType: 'ollama-host',
              displayName: model.name,
              isLocal: host.isLocal,
              capabilities: [],
              sizeBytes: model.size,
              hostId: host.id
            });
          }
        } catch {
          // Host offline — skip cleanly
        }
      })
    );

    // 2. Models from enabled Cloud AI & custom OpenAI-compatible inference providers
    const inferenceProviders = this.configStore
      .listProviders()
      .filter((p) => p.enabled && p.supportsInference);

    await Promise.all(
      inferenceProviders.map(async (provider) => {
        try {
          const models = await this.fetchCloudModels(provider);
          results.push(...models);
        } catch {
          // Fall back to curated defaults if configured and API is unreachable
          if (provider.defaultModels && provider.defaultModels.length > 0 && provider.hasApiKey) {
            for (const modelId of provider.defaultModels) {
              results.push({
                id: modelId,
                providerId: provider.id,
                providerName: provider.name,
                providerType: provider.type,
                displayName: modelId,
                isLocal: false,
                capabilities: []
              });
            }
          }
        }
      })
    );

    return results;
  }
}
