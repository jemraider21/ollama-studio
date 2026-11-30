import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Check,
  Copy,
  Cpu,
  Download,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Sliders,
  Trash2,
  X
} from 'lucide-react';
import type {
  OllamaGpuBackendOverride,
  RemoteOllamaReleaseAsset,
  RuntimeDownloadProgress
} from '@shared/types/settings';
import { cn } from '@renderer/lib/cn';
import { formatBytes, formatDateShort } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';

export function OllamaRuntimeTab() {
  const appSettings = useAppStore((s) => s.appSettings);
  const setAppSettings = useAppStore((s) => s.setAppSettings);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setServerSubTab = useAppStore((s) => s.setServerSubTab);
  const ollamaCfg = appSettings.ollama;

  const [includePrereleases, setIncludePrereleases] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<
    Record<string, RuntimeDownloadProgress>
  >({});
  const [runtimeNotice, setRuntimeNotice] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Custom env var form
  const [newEnvKey, setNewEnvKey] = useState('');
  const [newEnvValue, setNewEnvValue] = useState('');
  const [copiedSystemd, setCopiedSystemd] = useState(false);

  const installedQuery = useQuery({
    queryKey: ['ollama-runtimes-installed'],
    queryFn: () => window.ollamaStudio.listInstalledRuntimes()
  });

  const remoteQuery = useQuery({
    queryKey: ['ollama-runtimes-remote', includePrereleases],
    queryFn: () => window.ollamaStudio.listRemoteOllamaReleases(includePrereleases)
  });

  useEffect(() => {
    return window.ollamaStudio.onRuntimeDownloadProgress((progress) => {
      setDownloadProgress((prev) => ({ ...prev, [progress.id]: progress }));
      if (progress.status === 'completed') {
        void installedQuery.refetch();
      }
    });
  }, [installedQuery]);

  const updateOllamaCfg = async (patch: Partial<typeof ollamaCfg>) => {
    const saved = await window.ollamaStudio.saveAppSettings({ ollama: patch });
    setAppSettings(saved);
  };

  const handleDownloadRuntime = async (asset: RemoteOllamaReleaseAsset) => {
    setRuntimeNotice(null);
    try {
      const installed = await window.ollamaStudio.downloadOllamaRuntime(asset);
      await installedQuery.refetch();
      setRuntimeNotice({
        kind: 'ok',
        text: `Installed ${installed.name}. Select "Use Runtime" to launch Studio-managed Ollama with this build.`
      });
    } catch (err) {
      setRuntimeNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Runtime download failed'
      });
    }
  };

  const handleUninstallRuntime = async (runtimeId: string) => {
    const confirmed = window.confirm(
      `Remove downloaded Ollama runtime "${runtimeId}" from disk?`
    );
    if (!confirmed) return;
    await window.ollamaStudio.uninstallOllamaRuntime(runtimeId);
    const refreshedSettings = await window.ollamaStudio.getAppSettings();
    setAppSettings(refreshedSettings);
    void installedQuery.refetch();
  };

  const handlePickModelsDir = async () => {
    const picked = await window.ollamaStudio.pickDirectory(
      ollamaCfg.customModelsDir || undefined
    );
    if (picked) {
      await updateOllamaCfg({ customModelsDir: picked });
    }
  };

  const handleAddEnvVar = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = newEnvKey.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (!key) return;
    await updateOllamaCfg({
      customEnvVars: {
        ...ollamaCfg.customEnvVars,
        [key]: newEnvValue
      }
    });
    setNewEnvKey('');
    setNewEnvValue('');
  };

  const handleRemoveEnvVar = async (key: string) => {
    const next = { ...ollamaCfg.customEnvVars };
    delete next[key];
    await updateOllamaCfg({ customEnvVars: next });
  };

  const buildSystemdSnippet = () => {
    const lines = ['[Service]'];
    if (ollamaCfg.customModelsDir.trim()) {
      lines.push(`Environment="OLLAMA_MODELS=${ollamaCfg.customModelsDir.trim()}"`);
    }
    if (ollamaCfg.keepAliveDefault.trim()) {
      lines.push(`Environment="OLLAMA_KEEP_ALIVE=${ollamaCfg.keepAliveDefault.trim()}"`);
    }
    if (ollamaCfg.enableDebugLogs) {
      lines.push('Environment="OLLAMA_DEBUG=1"');
    }
    if (ollamaCfg.gpuBackendOverride === 'vulkan') {
      lines.push('Environment="OLLAMA_VULKAN=1"');
    } else if (ollamaCfg.gpuBackendOverride === 'cpu') {
      lines.push('Environment="OLLAMA_LLM_LIBRARY=cpu"');
    } else if (ollamaCfg.gpuBackendOverride === 'cuda') {
      lines.push('Environment="OLLAMA_LLM_LIBRARY=cuda_v12"');
    } else if (ollamaCfg.gpuBackendOverride === 'rocm') {
      lines.push('Environment="OLLAMA_LLM_LIBRARY=rocm"');
    }
    for (const [k, v] of Object.entries(ollamaCfg.customEnvVars)) {
      lines.push(`Environment="${k}=${v}"`);
    }
    return lines.join('\n');
  };

  const installed = installedQuery.data ?? [];
  const installedIds = new Set(installed.map((r) => r.id));
  const remoteAssets = remoteQuery.data ?? [];

  return (
    <div className="space-y-5">
      {runtimeNotice && (
        <div
          className={cn(
            'rounded-lg border px-3 py-2 text-xs',
            runtimeNotice.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
              : 'border-red-500/30 bg-red-500/10 text-red-400'
          )}
        >
          {runtimeNotice.text}
        </div>
      )}

      {/* 1. Installed Ollama Runtimes */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <Cpu className="h-4 w-4 text-[var(--accent)]" />
              Installed Ollama Runtimes
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Choose whether Studio-managed <code className="font-mono">ollama serve</code>{' '}
              uses your host system binary or a specific downloaded Ollama build (Standard
              CPU/CUDA/Vulkan or AMD ROCm).
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void installedQuery.refetch()}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', installedQuery.isFetching && 'animate-spin')}
              />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('server');
                setServerSubTab('daemon');
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Server className="h-3.5 w-3.5 text-[var(--accent)]" />
              Manage Daemon →
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {installed.map((rt) => {
            const isActive = ollamaCfg.activeRuntimeId === rt.id;
            return (
              <div
                key={rt.id}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3',
                  isActive
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'
                )}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {rt.name}
                    </span>
                    <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                      v{rt.version}
                    </span>
                    <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                      {rt.arch}
                    </span>
                    {rt.sizeBytes ? (
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {formatBytes(rt.sizeBytes)}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                    {rt.binaryPath}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {isActive ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white">
                      <Check className="h-3 w-3" />
                      Active Runtime
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void updateOllamaCfg({ activeRuntimeId: rt.id })}
                      className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      Use Runtime
                    </button>
                  )}

                  {!rt.isSystem && (
                    <button
                      type="button"
                      onClick={() => void handleUninstallRuntime(rt.id)}
                      title="Uninstall downloaded runtime"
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
      </div>

      {/* 2. Download Official Ollama Linux Runtimes */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <Download className="h-4 w-4 text-[var(--accent)]" />
              Download Official Ollama Runtimes (GitHub Releases)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Install isolated Ollama versions or AMD ROCm builds side-by-side without
              touching your system package manager.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={includePrereleases}
                onChange={(e) => setIncludePrereleases(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Include Pre-releases
            </label>
            <button
              type="button"
              onClick={() => void remoteQuery.refetch()}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', remoteQuery.isFetching && 'animate-spin')}
              />
              Check Releases
            </button>
          </div>
        </div>

        {remoteQuery.isError && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            Could not fetch GitHub releases:{' '}
            {remoteQuery.error instanceof Error
              ? remoteQuery.error.message
              : 'Network unavailable'}
          </div>
        )}

        {remoteQuery.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Fetching official Linux Ollama releases...
          </div>
        ) : remoteAssets.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border-strong)] p-6 text-center text-xs text-[var(--text-muted)]">
            No matching Linux runtime assets found.
          </div>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {remoteAssets.map((asset) => {
              const isInstalled = installedIds.has(asset.id);
              const prog = downloadProgress[asset.id];
              const isDownloading =
                prog?.status === 'downloading' || prog?.status === 'extracting';

              return (
                <div
                  key={asset.id}
                  className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                          Ollama {asset.tagName}
                        </span>
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-medium',
                            asset.flavor === 'rocm'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                          )}
                        >
                          {asset.flavorLabel}
                        </span>
                        {asset.prerelease && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
                            Pre-release
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {asset.assetName} · {formatBytes(asset.sizeBytes + (asset.baseArchive?.sizeBytes ?? 0))}
                        {asset.publishedAt
                          ? ` · Published ${formatDateShort(asset.publishedAt)}`
                          : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isInstalled ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-400">
                          <Check className="h-3 w-3" />
                          Installed
                        </span>
                      ) : isDownloading ? (
                        <button
                          type="button"
                          onClick={() =>
                            void window.ollamaStudio.cancelRuntimeDownload(asset.id)
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-400 hover:bg-red-500/20"
                        >
                          <X className="h-3 w-3" />
                          Cancel ({prog.percent}%)
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleDownloadRuntime(asset)}
                          className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90"
                        >
                          <Download className="h-3 w-3" />
                          Download
                        </button>
                      )}
                    </div>
                  </div>

                  {isDownloading && prog && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-[var(--text-secondary)]">
                        <span>{prog.statusText}</span>
                        <span className="font-mono">
                          {formatBytes(prog.downloadedBytes)} / {formatBytes(prog.totalBytes)} (
                          {prog.percent}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-panel)]">
                        <div
                          className="h-full bg-[var(--accent)] transition-all"
                          style={{ width: `${prog.percent}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Ollama Engine & Environment Configuration */}
      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <Sliders className="h-4 w-4 text-[var(--accent)]" />
              Ollama Engine &amp; Environment Configuration
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Applied automatically when launching Studio-managed{' '}
              <code className="font-mono">ollama serve</code>, or copy the systemd override
              below for a host system service.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void window.ollamaStudio.writeClipboardText(buildSystemdSnippet());
              setCopiedSystemd(true);
              setTimeout(() => setCopiedSystemd(false), 1800);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
          >
            {copiedSystemd ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copiedSystemd ? 'Copied systemd Override!' : 'Copy systemd Override'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="space-y-1 md:col-span-2">
            <label className="text-xs text-[var(--text-secondary)]">
              Models Storage Directory (<code className="font-mono">OLLAMA_MODELS</code>)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={ollamaCfg.customModelsDir}
                onChange={(e) =>
                  void updateOllamaCfg({ customModelsDir: e.target.value })
                }
                placeholder="Default (~/.ollama/models or /usr/share/ollama/.ollama/models)"
                className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handlePickModelsDir()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Browse
              </button>
            </div>
          </div>

          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">
              Default Keep Alive (<code className="font-mono">OLLAMA_KEEP_ALIVE</code>)
            </span>
            <select
              value={ollamaCfg.keepAliveDefault}
              onChange={(e) =>
                void updateOllamaCfg({ keepAliveDefault: e.target.value })
              }
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="5m">5m (Ollama default)</option>
              <option value="15m">15m</option>
              <option value="30m">30m</option>
              <option value="1h">1h</option>
              <option value="-1">Keep loaded indefinitely (-1)</option>
              <option value="0">Unload immediately (0)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">
              GPU Compute Backend Override
            </span>
            <select
              value={ollamaCfg.gpuBackendOverride}
              onChange={(e) =>
                void updateOllamaCfg({
                  gpuBackendOverride: e.target.value as OllamaGpuBackendOverride
                })
              }
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="auto">Auto-Detect (Recommended)</option>
              <option value="cuda">Force NVIDIA CUDA</option>
              <option value="rocm">Force AMD ROCm</option>
              <option value="vulkan">Enable Vulkan (OLLAMA_VULKAN=1)</option>
              <option value="cpu">Force CPU Only</option>
            </select>
          </label>
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
          <div>
            <div className="font-medium text-[var(--text-primary)]">
              Enable Verbose Ollama Debug Logging (<code className="font-mono">OLLAMA_DEBUG=1</code>)
            </div>
            <div className="text-[10px] text-[var(--text-muted)]">
              Prints detailed KV-cache, layer offload, and request diagnostics to Developer
              Logs when running Studio-managed Ollama
            </div>
          </div>
          <input
            type="checkbox"
            checked={ollamaCfg.enableDebugLogs}
            onChange={(e) =>
              void updateOllamaCfg({ enableDebugLogs: e.target.checked })
            }
            className="accent-[var(--accent)]"
          />
        </label>

        {/* Custom Environment Variables */}
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="text-xs font-medium text-[var(--text-primary)]">
            Custom Environment Variables (e.g.{' '}
            <code className="font-mono">HSA_OVERRIDE_GFX_VERSION</code>,{' '}
            <code className="font-mono">OLLAMA_SCHED_SPREAD</code>)
          </div>

          {Object.entries(ollamaCfg.customEnvVars).length > 0 && (
            <div className="space-y-1">
              {Object.entries(ollamaCfg.customEnvVars).map(([key, val]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px]"
                >
                  <span className="truncate text-[var(--text-primary)]">
                    <span className="text-[var(--accent)]">{key}</span>={val}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveEnvVar(key)}
                    className="rounded p-0.5 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-400"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={(e) => void handleAddEnvVar(e)} className="flex gap-2">
            <input
              type="text"
              value={newEnvKey}
              onChange={(e) => setNewEnvKey(e.target.value)}
              placeholder="KEY (e.g. OLLAMA_SCHED_SPREAD)"
              className="w-56 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <input
              type="text"
              value={newEnvValue}
              onChange={(e) => setNewEnvValue(e.target.value)}
              placeholder="Value (e.g. 1)"
              className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newEnvKey.trim()}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
