import { randomUUID } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { OllamaHostProfile } from '@shared/types/ollama';
import type { ProviderConfig, SaveProviderInput } from '@shared/types/providers';
import { resolveXdgPaths } from '../env/runtime';
import { DEFAULT_OLLAMA_HOST, normalizeHostUrl } from '../ollama/client';
import type { SecretStore } from './secretStore';

type StoredProvider = Omit<ProviderConfig, 'hasApiKey'>;

const DEFAULT_HOSTS: OllamaHostProfile[] = [
  {
    id: 'local-default',
    name: 'Local Ollama',
    url: DEFAULT_OLLAMA_HOST,
    isLocal: true,
    isDefault: true
  }
];

const BUILTIN_PROVIDERS: StoredProvider[] = [
  {
    id: 'ollama-library',
    name: 'Ollama Library',
    type: 'ollama-registry',
    builtIn: true,
    enabled: true,
    supportsSearch: true,
    supportsPull: true,
    supportsInference: false,
    baseUrl: 'https://ollama.com',
    description: 'Official Ollama model library (ollama.com)'
  },
  {
    id: 'huggingface',
    name: 'Hugging Face (GGUF)',
    type: 'huggingface',
    builtIn: true,
    enabled: true,
    supportsSearch: true,
    supportsPull: true,
    supportsInference: false,
    baseUrl: 'https://huggingface.co',
    description: 'Search GGUF models on Hugging Face and pull natively via hf.co'
  },
  {
    id: 'openai',
    name: 'OpenAI',
    type: 'openai',
    builtIn: true,
    enabled: false,
    supportsSearch: false,
    supportsPull: false,
    supportsInference: true,
    baseUrl: 'https://api.openai.com/v1',
    defaultModels: ['gpt-4.1', 'gpt-4.1-mini', 'o3-mini'],
    description: 'OpenAI Cloud API'
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    type: 'anthropic',
    builtIn: true,
    enabled: false,
    supportsSearch: false,
    supportsPull: false,
    supportsInference: true,
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModels: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-3-5'],
    description: 'Anthropic Claude API'
  },
  {
    id: 'google-gemini',
    name: 'Google Gemini',
    type: 'google-gemini',
    builtIn: true,
    enabled: false,
    supportsSearch: false,
    supportsPull: false,
    supportsInference: true,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    description: 'Google Gemini Developer API'
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    type: 'openrouter',
    builtIn: true,
    enabled: false,
    supportsSearch: false,
    supportsPull: false,
    supportsInference: true,
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModels: [],
    description: 'Unified gateway to 300+ cloud & open-weight models'
  }
];

function providerSecretKey(providerId: string): string {
  return `provider:${providerId}:apiKey`;
}

export class ConfigStore {
  private readonly configDir: string;
  private readonly hostsPath: string;
  private readonly providersPath: string;

  constructor(
    private readonly secretStore: SecretStore,
    configDir?: string
  ) {
    this.configDir = configDir ?? resolveXdgPaths().configDir;
    this.hostsPath = join(this.configDir, 'hosts.json');
    this.providersPath = join(this.configDir, 'providers.json');
  }

  private ensureDir(): void {
    mkdirSync(this.configDir, { recursive: true });
  }

  listHosts(): OllamaHostProfile[] {
    if (!existsSync(this.hostsPath)) {
      return DEFAULT_HOSTS.map((h) => ({ ...h }));
    }
    try {
      const parsed = JSON.parse(readFileSync(this.hostsPath, 'utf-8')) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as OllamaHostProfile[];
      }
      return DEFAULT_HOSTS.map((h) => ({ ...h }));
    } catch {
      return DEFAULT_HOSTS.map((h) => ({ ...h }));
    }
  }

  saveHost(input: Omit<OllamaHostProfile, 'id'> & { id?: string }): OllamaHostProfile {
    const hosts = this.listHosts();
    const id = input.id?.trim() || randomUUID();
    const normalized: OllamaHostProfile = {
      id,
      name: input.name.trim() || 'Ollama Host',
      url: normalizeHostUrl(input.url),
      isLocal: input.isLocal,
      isDefault: input.isDefault,
      headers: input.headers
    };

    const existingIndex = hosts.findIndex((h) => h.id === id);
    if (existingIndex >= 0) {
      hosts[existingIndex] = normalized;
    } else {
      hosts.push(normalized);
    }

    if (normalized.isDefault) {
      for (const host of hosts) {
        if (host.id !== id) host.isDefault = false;
      }
    }

    this.ensureDir();
    writeFileSync(this.hostsPath, JSON.stringify(hosts, null, 2), 'utf-8');
    return normalized;
  }

  deleteHost(hostId: string): void {
    if (hostId === 'local-default') {
      throw new Error('Cannot delete the default Local Ollama host profile.');
    }
    const hosts = this.listHosts().filter((h) => h.id !== hostId);
    this.ensureDir();
    writeFileSync(this.hostsPath, JSON.stringify(hosts, null, 2), 'utf-8');
  }

  private readStoredProviders(): StoredProvider[] {
    let saved: StoredProvider[] = [];
    if (existsSync(this.providersPath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.providersPath, 'utf-8')) as unknown;
        if (Array.isArray(parsed)) {
          saved = parsed as StoredProvider[];
        }
      } catch {
        saved = [];
      }
    }

    const savedById = new Map(saved.map((p) => [p.id, p]));
    const merged: StoredProvider[] = BUILTIN_PROVIDERS.map((builtin) => {
      const override = savedById.get(builtin.id);
      if (!override) return { ...builtin };
      return {
        ...builtin,
        ...override,
        builtIn: true
      };
    });

    for (const item of saved) {
      if (!BUILTIN_PROVIDERS.some((b) => b.id === item.id)) {
        merged.push({ ...item, builtIn: false });
      }
    }

    return merged;
  }

  listProviders(): ProviderConfig[] {
    return this.readStoredProviders().map((provider) => ({
      ...provider,
      hasApiKey: this.secretStore.hasSecret(providerSecretKey(provider.id))
    }));
  }

  getProviderApiKey(providerId: string): string | null {
    return this.secretStore.getSecret(providerSecretKey(providerId));
  }

  saveProvider(input: SaveProviderInput): ProviderConfig {
    const providers = this.readStoredProviders();
    const id = input.id?.trim() || `custom-${randomUUID().slice(0, 8)}`;
    const existing = providers.find((p) => p.id === id);

    const isOci = input.type === 'oci-registry';
    const isSearchPull =
      input.type === 'ollama-registry' || input.type === 'huggingface' || isOci;
    const isInference = !isSearchPull;

    const updated: StoredProvider = {
      id,
      name: input.name.trim() || existing?.name || 'Custom Provider',
      type: input.type,
      builtIn: existing?.builtIn ?? false,
      enabled: input.enabled,
      supportsSearch: existing?.supportsSearch ?? (input.type === 'ollama-registry' || input.type === 'huggingface'),
      supportsPull: existing?.supportsPull ?? isSearchPull,
      supportsInference: existing?.supportsInference ?? isInference,
      baseUrl: input.baseUrl?.trim() || existing?.baseUrl,
      registryHost: input.registryHost?.trim() || existing?.registryHost,
      defaultModels: input.defaultModels ?? existing?.defaultModels,
      description: input.description?.trim() || existing?.description
    };

    if (input.clearApiKey) {
      this.secretStore.deleteSecret(providerSecretKey(id));
    } else if (input.apiKey && input.apiKey.trim().length > 0) {
      this.secretStore.setSecret(providerSecretKey(id), input.apiKey.trim());
    }

    const index = providers.findIndex((p) => p.id === id);
    if (index >= 0) {
      providers[index] = updated;
    } else {
      providers.push(updated);
    }

    this.ensureDir();
    writeFileSync(this.providersPath, JSON.stringify(providers, null, 2), 'utf-8');

    return {
      ...updated,
      hasApiKey: this.secretStore.hasSecret(providerSecretKey(id))
    };
  }

  deleteProvider(providerId: string): void {
    const providers = this.readStoredProviders();
    const target = providers.find((p) => p.id === providerId);
    if (!target) return;
    if (target.builtIn) {
      throw new Error('Built-in providers cannot be deleted (disable them instead).');
    }

    this.secretStore.deleteSecret(providerSecretKey(providerId));
    const remaining = providers.filter((p) => p.id !== providerId);
    this.ensureDir();
    writeFileSync(this.providersPath, JSON.stringify(remaining, null, 2), 'utf-8');
  }
}
