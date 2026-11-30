import { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  KeyRound,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  XCircle
} from 'lucide-react';
import type { AppRuntimeInfo } from '@shared/types/ipc';
import type { HardwareInfo, OllamaHostProfile } from '@shared/types/ollama';
import type {
  ModelProviderType,
  ProviderConfig,
  ProviderTestResult
} from '@shared/types/providers';
import { cn } from '@renderer/lib/cn';
import { formatBytes } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';
import { AppearanceSettingsTab } from './AppearanceSettingsTab';
import { ChatSettingsTab } from './ChatSettingsTab';
import { DeveloperSettingsTab } from './DeveloperSettingsTab';
import { GeneralSettingsTab } from './GeneralSettingsTab';
import { McpSettingsTab } from './McpSettingsTab';
import { ModelDefaultsTab } from './ModelDefaultsTab';
import { OllamaRuntimeTab } from './OllamaRuntimeTab';
import { SkillsSettingsTab } from './SkillsSettingsTab';

interface SettingsViewProps {
  runtimeInfo?: AppRuntimeInfo;
  hardwareInfo?: HardwareInfo;
  hosts: OllamaHostProfile[];
  providers: ProviderConfig[];
  onDataChanged: () => void;
  onRefreshHardware: () => void;
}

export function SettingsView({
  runtimeInfo,
  hardwareInfo,
  hosts,
  providers,
  onDataChanged,
  onRefreshHardware
}: SettingsViewProps) {
  const {
    settingsSubTab,
    setSettingsSubTab,
    activeHostId,
    setActiveHost
  } = useAppStore();

  // Provider editing state
  const [apiKeyDrafts, setApiKeyDrafts] = useState<Record<string, string>>({});
  const [baseUrlDrafts, setBaseUrlDrafts] = useState<Record<string, string>>({});
  const [testResults, setTestResults] = useState<Record<string, ProviderTestResult>>({});
  const [busyProviderId, setBusyProviderId] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);

  // Add Custom Provider form
  const [customName, setCustomName] = useState('');
  const [customType, setCustomType] = useState<ModelProviderType>('openai-compatible');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customApiKey, setCustomApiKey] = useState('');

  // Add Ollama Host form
  const [hostName, setHostName] = useState('');
  const [hostUrl, setHostUrl] = useState('');
  const [hostError, setHostError] = useState<string | null>(null);

  const handleSaveProvider = async (
    provider: ProviderConfig,
    overrides?: { enabled?: boolean; clearApiKey?: boolean }
  ) => {
    setBusyProviderId(provider.id);
    setProviderError(null);
    try {
      await window.ollamaStudio.saveProvider({
        id: provider.id,
        name: provider.name,
        type: provider.type,
        enabled: overrides?.enabled ?? provider.enabled,
        baseUrl: baseUrlDrafts[provider.id] ?? provider.baseUrl,
        registryHost: provider.registryHost,
        apiKey: apiKeyDrafts[provider.id]?.trim() || undefined,
        clearApiKey: overrides?.clearApiKey
      });
      setApiKeyDrafts((prev) => ({ ...prev, [provider.id]: '' }));
      onDataChanged();
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : 'Failed to save provider');
    } finally {
      setBusyProviderId(null);
    }
  };

  const handleTestProvider = async (providerId: string) => {
    setBusyProviderId(providerId);
    try {
      const result = await window.ollamaStudio.testProvider(providerId);
      setTestResults((prev) => ({ ...prev, [providerId]: result }));
    } finally {
      setBusyProviderId(null);
    }
  };

  const handleAddCustomProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim() || !customBaseUrl.trim()) return;
    setProviderError(null);
    try {
      await window.ollamaStudio.saveProvider({
        name: customName.trim(),
        type: customType,
        enabled: true,
        baseUrl: customType === 'oci-registry' ? undefined : customBaseUrl.trim(),
        registryHost: customType === 'oci-registry' ? customBaseUrl.trim() : undefined,
        apiKey: customApiKey.trim() || undefined,
        description:
          customType === 'oci-registry'
            ? 'Custom Ollama-compatible OCI registry'
            : 'Custom OpenAI-compatible inference endpoint'
      });
      setCustomName('');
      setCustomBaseUrl('');
      setCustomApiKey('');
      onDataChanged();
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : 'Failed to add provider');
    }
  };

  const handleDeleteProvider = async (providerId: string) => {
    await window.ollamaStudio.deleteProvider(providerId);
    onDataChanged();
  };

  const handleAddHost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostName.trim() || !hostUrl.trim()) return;
    setHostError(null);
    try {
      const saved = await window.ollamaStudio.saveHost({
        name: hostName.trim(),
        url: hostUrl.trim(),
        isLocal: hostUrl.includes('127.0.0.1') || hostUrl.includes('localhost')
      });
      setHostName('');
      setHostUrl('');
      setActiveHost(saved.id, saved.url);
      onDataChanged();
    } catch (err) {
      setHostError(err instanceof Error ? err.message : 'Failed to save host');
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-1">
        {(
          [
            { id: 'general', label: 'General' },
            { id: 'appearance', label: 'Appearance' },
            { id: 'chat', label: 'Chat' },
            { id: 'mcp', label: 'MCP Servers' },
            { id: 'skills', label: 'Agent Skills' },
            { id: 'model-defaults', label: 'Model Defaults' },
            { id: 'runtime', label: 'Ollama Runtime' },
            { id: 'providers', label: 'Providers & API Keys' },
            { id: 'hosts', label: 'Ollama Hosts' },
            { id: 'developer', label: 'Developer' },
            { id: 'environment', label: 'Hardware & Environment' }
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSettingsSubTab(tab.id)}
            className={cn(
              'rounded-md px-3 py-1 text-xs font-medium transition-colors',
              settingsSubTab === tab.id
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Sub-tab 1: General Application Settings */}
      {settingsSubTab === 'general' && <GeneralSettingsTab />}

      {/* Sub-tab 2: Appearance Studio */}
      {settingsSubTab === 'appearance' && <AppearanceSettingsTab />}

      {/* Sub-tab 3: Chat Playground Settings */}
      {settingsSubTab === 'chat' && <ChatSettingsTab />}

      {/* Sub-tab 3b: MCP Servers */}
      {(settingsSubTab === 'mcp' || settingsSubTab === 'skills') && !('__TAURI_INTERNALS__' in window) && (
        <p className="p-4 text-sm">Open the Tauri edition to manage MCP servers and agent skills.</p>
      )}
      {settingsSubTab === 'mcp' && '__TAURI_INTERNALS__' in window && <McpSettingsTab />}

      {/* Sub-tab 3c: Agent Skills */}
      {settingsSubTab === 'skills' && '__TAURI_INTERNALS__' in window && <SkillsSettingsTab />}

      {/* Sub-tab 4: Model Inference Defaults */}
      {settingsSubTab === 'model-defaults' && <ModelDefaultsTab />}

      {/* Sub-tab 5: Ollama Runtime Manager & Engine Config */}
      {settingsSubTab === 'runtime' && <OllamaRuntimeTab />}

      {/* Sub-tab 8: Developer Logs & Proxy Defaults */}
      {settingsSubTab === 'developer' && <DeveloperSettingsTab />}

      {/* Sub-tab 1: Providers & API Keys */}
      {settingsSubTab === 'providers' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3 text-xs">
            <div className="flex items-center gap-2 text-[var(--text-secondary)]">
              <ShieldCheck
                className={cn(
                  'h-4 w-4 shrink-0',
                  runtimeInfo?.safeStorageAvailable
                    ? 'text-[var(--success)]'
                    : 'text-[var(--warning)]'
                )}
              />
              <span>
                {runtimeInfo?.safeStorageAvailable
                  ? 'API keys are encrypted at rest via Electron safeStorage (Linux Secret Service / libsecret).'
                  : 'System keyring encryption is unavailable — unlock your Linux keyring service to store API keys.'}
              </span>
            </div>
          </div>

          {providerError && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
              {providerError}
            </div>
          )}

          <div className="space-y-2.5">
            {providers.map((provider) => {
              const testResult = testResults[provider.id];
              const isBusy = busyProviderId === provider.id;
              const supportsKey = provider.type !== 'ollama-registry';

              return (
                <div
                  key={provider.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {provider.supportsInference ? (
                        <Cloud className="h-4 w-4 text-[var(--accent)]" />
                      ) : (
                        <Cpu className="h-4 w-4 text-[var(--success)]" />
                      )}
                      <span className="font-semibold text-[var(--text-primary)]">
                        {provider.name}
                      </span>
                      <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        {provider.type}
                      </span>
                      {provider.hasApiKey && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                          <KeyRound className="h-2.5 w-2.5" />
                          Key Stored
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={provider.enabled}
                          onChange={(e) =>
                            void handleSaveProvider(provider, { enabled: e.target.checked })
                          }
                          className="accent-[var(--accent)]"
                        />
                        Enabled
                      </label>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleTestProvider(provider.id)}
                        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-40"
                      >
                        {isBusy ? 'Testing...' : 'Test'}
                      </button>
                      {!provider.builtIn && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteProvider(provider.id)}
                          title="Delete custom provider"
                          className="rounded p-1 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {provider.description && (
                    <p className="text-xs text-[var(--text-secondary)]">{provider.description}</p>
                  )}

                  {supportsKey && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {provider.type !== 'huggingface' && provider.type !== 'oci-registry' && (
                        <input
                          type="text"
                          value={baseUrlDrafts[provider.id] ?? provider.baseUrl ?? ''}
                          onChange={(e) =>
                            setBaseUrlDrafts((prev) => ({
                              ...prev,
                              [provider.id]: e.target.value
                            }))
                          }
                          placeholder="Base URL (e.g. https://api.openai.com/v1)"
                          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      )}

                      <div className="flex gap-1.5">
                        <input
                          type="password"
                          value={apiKeyDrafts[provider.id] ?? ''}
                          onChange={(e) =>
                            setApiKeyDrafts((prev) => ({
                              ...prev,
                              [provider.id]: e.target.value
                            }))
                          }
                          placeholder={
                            provider.hasApiKey
                              ? '•••••••••••• (enter new key to replace)'
                              : provider.type === 'huggingface'
                                ? 'Optional Hugging Face token (for gated repos)'
                                : 'Enter API key'
                          }
                          className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSaveProvider(provider, { enabled: true })}
                          className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-40"
                        >
                          Save
                        </button>
                        {provider.hasApiKey && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleSaveProvider(provider, { clearApiKey: true })
                            }
                            className="rounded-md border border-[var(--border-subtle)] px-2 py-1.5 text-[11px] text-[var(--text-secondary)] hover:text-red-400"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {testResult && (
                    <div
                      className={cn(
                        'flex items-center gap-1.5 text-[11px]',
                        testResult.ok ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                      )}
                    >
                      {testResult.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      <span>{testResult.message}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add Custom Provider Form */}
          <form
            onSubmit={(e) => void handleAddCustomProvider(e)}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-3"
          >
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Plus className="h-4 w-4 text-[var(--accent)]" />
              Add Custom Provider (OpenAI-Compatible Server or OCI Registry)
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Display Name (e.g. Local LM Studio, vLLM, Private Mirror)"
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <select
                value={customType}
                onChange={(e) => setCustomType(e.target.value as ModelProviderType)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="openai-compatible">OpenAI-Compatible Endpoint (Inference)</option>
                <option value="oci-registry">Custom OCI Model Registry (Pull Source)</option>
              </select>
              <input
                type="text"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder={
                  customType === 'oci-registry'
                    ? 'Registry host (e.g. registry.internal.local:5000)'
                    : 'Base URL (e.g. http://127.0.0.1:1234/v1)'
                }
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <input
                type="password"
                value={customApiKey}
                onChange={(e) => setCustomApiKey(e.target.value)}
                placeholder="Optional API key (encrypted via safeStorage)"
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={!customName.trim() || !customBaseUrl.trim()}
              className="rounded-md bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
            >
              Add Provider
            </button>
          </form>
        </div>
      )}

      {/* Sub-tab 2: Ollama Host Profiles */}
      {settingsSubTab === 'hosts' && (
        <div className="space-y-4">
          <div className="space-y-2">
            {hosts.map((host) => {
              const isActive = host.id === activeHostId;
              return (
                <div
                  key={host.id}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-xl border p-4',
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-panel)]'
                  )}
                >
                  <div className="flex items-center gap-3">
                    <Server className="h-4 w-4 text-[var(--accent)]" />
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                        <span>{host.name}</span>
                        {isActive && (
                          <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] text-white">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                        {host.url}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => setActiveHost(host.id, host.url)}
                        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]"
                      >
                        Switch To
                      </button>
                    )}
                    {host.id !== 'local-default' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await window.ollamaStudio.deleteHost(host.id);
                          if (isActive) {
                            setActiveHost('local-default', 'http://127.0.0.1:11434');
                          }
                          onDataChanged();
                        }}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <form
            onSubmit={(e) => void handleAddHost(e)}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-3"
          >
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">
              Add Remote Ollama Host (LAN GPU Server / Homelab / SSH Tunnel)
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={hostName}
                onChange={(e) => setHostName(e.target.value)}
                placeholder="Profile Name (e.g. Homelab RTX 4090)"
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <input
                type="text"
                value={hostUrl}
                onChange={(e) => setHostUrl(e.target.value)}
                placeholder="http://192.168.1.50:11434"
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            {hostError && <p className="text-xs text-red-400">{hostError}</p>}
            <button
              type="submit"
              disabled={!hostName.trim() || !hostUrl.trim()}
              className="rounded-md bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
            >
              Add Host Profile
            </button>
          </form>
        </div>
      )}

      {/* Sub-tab 3: Hardware & Environment */}
      {settingsSubTab === 'environment' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Detected Linux Hardware
              </h3>
              <button
                type="button"
                onClick={onRefreshHardware}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>

            <dl className="mt-3 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">System RAM</dt>
                <dd className="font-mono text-[var(--text-primary)]">
                  {hardwareInfo
                    ? `${formatBytes(hardwareInfo.ramTotalBytes)} (${formatBytes(hardwareInfo.ramFreeBytes)} free)`
                    : '—'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Total GPU VRAM</dt>
                <dd className="font-mono text-[var(--text-primary)]">
                  {hardwareInfo && hardwareInfo.totalVramBytes > 0
                    ? formatBytes(hardwareInfo.totalVramBytes)
                    : 'None detected (CPU mode)'}
                </dd>
              </div>
            </dl>

            {hardwareInfo && hardwareInfo.gpus.length > 0 && (
              <div className="mt-3 space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
                {hardwareInfo.gpus.map((gpu, idx) => (
                  <div
                    key={`${gpu.name}-${idx}`}
                    className="flex justify-between text-xs text-[var(--text-secondary)]"
                  >
                    <span className="truncate">{gpu.name}</span>
                    <span className="font-mono">{formatBytes(gpu.vramTotalBytes)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
            <h3 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Runtime & XDG Paths
            </h3>
            <dl className="mt-3 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">App ID</dt>
                <dd className="font-mono text-[var(--text-primary)]">
                  {runtimeInfo?.appId ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Mode</dt>
                <dd className="text-[var(--text-primary)]">
                  {runtimeInfo?.isFlatpak ? `Flatpak (${runtimeInfo.flatpakId})` : 'Native Linux'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Electron / Node</dt>
                <dd className="font-mono text-[var(--text-primary)]">
                  {runtimeInfo
                    ? `${runtimeInfo.electronVersion} / ${runtimeInfo.nodeVersion}`
                    : '—'}
                </dd>
              </div>
            </dl>
            <div className="mt-3 space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 font-mono text-[11px] break-all text-[var(--text-secondary)]">
              <div>config: {runtimeInfo?.paths.configDir ?? '—'}</div>
              <div>data: {runtimeInfo?.paths.dataDir ?? '—'}</div>
              <div>cache: {runtimeInfo?.paths.cacheDir ?? '—'}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
