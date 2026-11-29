import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  HardDrive,
  Play,
  Power,
  RefreshCw,
  Search,
  Sliders,
  Trash2,
  XCircle,
  Zap
} from 'lucide-react';
import type { OllamaPingResult } from '@shared/types/ipc';
import type {
  InstalledOllamaModel,
  LocalOllamaStatus,
  PullJob,
  RunningOllamaModel
} from '@shared/types/ollama';
import { FitBadge } from '@renderer/components/common/FitBadge';
import { ModelTuningPanel } from '@renderer/components/common/ModelTuningPanel';
import { cn } from '@renderer/lib/cn';
import { formatBytes, formatDateShort, formatSpeed } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';

interface LibraryViewProps {
  pingResult?: OllamaPingResult;
  localStatus?: LocalOllamaStatus;
  installedModels: InstalledOllamaModel[];
  runningModels: RunningOllamaModel[];
  pullJobs: PullJob[];
  isLoading: boolean;
  onRefresh: () => void;
  onStartLocalOllama: () => Promise<void>;
  isStartingLocal: boolean;
  startMessage: string | null;
  onUnloadModel: (modelName: string) => Promise<void>;
  onDeleteModel: (modelName: string) => Promise<void>;
}

const SOURCE_LABELS: Record<InstalledOllamaModel['source'], string> = {
  'ollama-library': 'Ollama',
  huggingface: 'Hugging Face',
  custom: 'Custom'
};

export function LibraryView({
  pingResult,
  localStatus,
  installedModels,
  runningModels,
  pullJobs,
  isLoading,
  onRefresh,
  onStartLocalOllama,
  isStartingLocal,
  startMessage,
  onUnloadModel,
  onDeleteModel
}: LibraryViewProps) {
  const {
    librarySubTab,
    setLibrarySubTab,
    selectedLibraryModelName,
    setSelectedLibraryModelName,
    setActiveTab,
    activeHostId,
    activeHostUrl,
    setSelectedModel
  } = useAppStore();

  const [search, setSearch] = useState('');
  const [busyModel, setBusyModel] = useState<string | null>(null);
  const [tuningModelName, setTuningModelName] = useState<string | null>(null);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return installedModels;
    return installedModels.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.details.family?.toLowerCase().includes(q) ||
        m.details.quantization_level?.toLowerCase().includes(q)
    );
  }, [installedModels, search]);

  const totalDiskBytes = useMemo(
    () => installedModels.reduce((sum, m) => sum + m.size, 0),
    [installedModels]
  );

  const runningNames = useMemo(
    () => new Set(runningModels.map((r) => r.name)),
    [runningModels]
  );

  const handleDelete = async (modelName: string) => {
    const confirmed = window.confirm(
      `Delete "${modelName}" from Ollama? This frees disk space immediately.`
    );
    if (!confirmed) return;
    setBusyModel(modelName);
    try {
      await onDeleteModel(modelName);
      if (selectedLibraryModelName === modelName) {
        setSelectedLibraryModelName(null);
      }
    } finally {
      setBusyModel(null);
    }
  };

  const handleUnload = async (modelName: string) => {
    setBusyModel(modelName);
    try {
      await onUnloadModel(modelName);
    } finally {
      setBusyModel(null);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {/* Zero-Import Existing Ollama Auto-Discovery Banner */}
      {pingResult && !pingResult.connected && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="space-y-1">
                <h2 className="text-xs font-semibold text-[var(--text-primary)]">
                  Ollama host is offline ({pingResult.hostUrl})
                </h2>
                {localStatus?.binaryFound ? (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Detected existing Ollama installation at{' '}
                    <code className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[11px]">
                      {localStatus.binaryPath}
                    </code>
                    {localStatus.existingModelManifests > 0 ? (
                      <>
                        {' '}
                        with{' '}
                        <strong className="text-[var(--text-primary)]">
                          {localStatus.existingModelManifests} existing model manifest
                          {localStatus.existingModelManifests === 1 ? '' : 's'}
                        </strong>{' '}
                        in{' '}
                        <code className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[11px]">
                          {localStatus.modelsDir}
                        </code>
                        . Start Ollama to interact with them automatically.
                      </>
                    ) : (
                      '. Start Ollama to load your local models automatically.'
                    )}
                  </p>
                ) : (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Start your local Ollama service or switch to a remote Ollama host in
                    Settings.
                  </p>
                )}
                {startMessage && (
                  <p className="text-[11px] text-[var(--text-primary)]">{startMessage}</p>
                )}
              </div>
            </div>

            {localStatus?.binaryFound && (
              <button
                type="button"
                disabled={isStartingLocal}
                onClick={() => void onStartLocalOllama()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {isStartingLocal ? 'Starting Ollama...' : 'Start Local Ollama'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Header & Sub-tab Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-1">
          {(
            [
              { id: 'installed', label: `Installed (${installedModels.length})` },
              { id: 'running', label: `Loaded (${runningModels.length})` },
              { id: 'pulls', label: `Pull Queue (${pullJobs.length})` }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setLibrarySubTab(tab.id)}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                librarySubTab === tab.id
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-[var(--text-muted)]">
            Disk: {formatBytes(totalDiskBytes)}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('discover')}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90"
          >
            <Download className="h-3.5 w-3.5" />
            Discover Models
          </button>
        </div>
      </div>

      {/* Sub-tab 1: Installed Models */}
      {librarySubTab === 'installed' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter installed models by name, family, or quantization..."
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>

          {filteredModels.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-panel)] p-10 text-center">
              <HardDrive className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                {installedModels.length === 0
                  ? 'No installed Ollama models detected on this host'
                  : 'No models match your filter'}
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Pull models from Ollama Library or Hugging Face in Discover, or connect a
                host with existing Ollama models.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] text-[var(--text-muted)]">
                    <th className="px-3 py-2 font-medium">Model</th>
                    <th className="px-3 py-2 font-medium">Source</th>
                    <th className="px-3 py-2 font-medium">Params / Quant</th>
                    <th className="px-3 py-2 font-medium">Size</th>
                    <th className="px-3 py-2 font-medium">Memory Fit</th>
                    <th className="px-3 py-2 font-medium">Modified</th>
                    <th className="px-3 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredModels.map((model) => {
                    const isSelected = selectedLibraryModelName === model.name;
                    const isLoaded = runningNames.has(model.name);
                    return (
                      <tr
                        key={model.name}
                        onClick={() => setSelectedLibraryModelName(model.name)}
                        className={cn(
                          'cursor-pointer border-b border-[var(--border-subtle)] last:border-b-0 transition-colors',
                          isSelected
                            ? 'bg-[var(--accent-soft)]'
                            : 'hover:bg-[var(--bg-hover)]'
                        )}
                      >
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-medium text-[var(--text-primary)]">
                              {model.name}
                            </span>
                            {isLoaded && (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                                <Zap className="h-2.5 w-2.5" />
                                Loaded
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px]">
                            {SOURCE_LABELS[model.source]}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[var(--text-secondary)]">
                          {[model.details.parameter_size, model.details.quantization_level]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[var(--text-secondary)]">
                          {formatBytes(model.size)}
                        </td>
                        <td className="px-3 py-2.5">
                          <FitBadge fit={model.fit} />
                        </td>
                        <td className="px-3 py-2.5 text-[var(--text-muted)]">
                          {formatDateShort(model.modified_at)}
                        </td>
                        <td
                          className="px-3 py-2.5 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedModel({
                                  id: model.name,
                                  providerId: `ollama-host:${activeHostId}`,
                                  providerName: 'Active Ollama',
                                  providerType: 'ollama-host',
                                  displayName: model.name,
                                  isLocal: true,
                                  capabilities: [],
                                  sizeBytes: model.size,
                                  hostId: activeHostId
                                });
                              }}
                              className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)]"
                            >
                              Use
                            </button>
                            <button
                              type="button"
                              disabled={busyModel === model.name}
                              onClick={() => void handleDelete(model.name)}
                              title="Delete model"
                              className="rounded p-1 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-400 disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Sub-tab 2: Loaded in Memory (/api/ps) */}
      {librarySubTab === 'running' && (
        <div className="space-y-3">
          {runningModels.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-panel)] p-10 text-center">
              <Zap className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                No models are currently loaded in VRAM/RAM
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Models loaded by Chat Playground, Agent Harnesses, or external clients appear
                here automatically via <code className="font-mono">/api/ps</code>.
              </p>
            </div>
          ) : (
            runningModels.map((item) => {
              const vramPct =
                item.size > 0 ? Math.min(100, Math.round((item.size_vram / item.size) * 100)) : 0;
              const isTuning = tuningModelName === item.name;
              return (
                <div
                  key={item.name}
                  className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                          {item.name}
                        </span>
                        {item.context_length ? (
                          <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--accent)]">
                            {item.context_length.toLocaleString()} ctx
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        Total: {formatBytes(item.size)} · VRAM: {formatBytes(item.size_vram)} (
                        {vramPct}% GPU / {100 - vramPct}% CPU)
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setTuningModelName(isTuning ? null : item.name)
                        }
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                          isTuning
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                        )}
                      >
                        <Sliders className="h-3.5 w-3.5" />
                        {isTuning ? 'Hide Tuning' : 'Tune Context / VRAM'}
                      </button>
                      <button
                        type="button"
                        disabled={busyModel === item.name}
                        onClick={() => void handleUnload(item.name)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-400 hover:bg-red-500/20 disabled:opacity-50"
                      >
                        <Power className="h-3.5 w-3.5" />
                        {busyModel === item.name ? 'Ejecting...' : 'Eject'}
                      </button>
                    </div>
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${vramPct}%` }}
                    />
                  </div>

                  {isTuning && (
                    <ModelTuningPanel
                      modelName={item.name}
                      hostUrl={activeHostUrl}
                      initialTuning={{
                        numCtx: item.context_length ?? 32768,
                        keepAlive: '15m'
                      }}
                      onReloaded={onRefresh}
                      onAliasCreated={(newModelName) => {
                        onRefresh();
                        setSelectedModel({
                          id: newModelName,
                          providerId: `ollama-host:${activeHostId}`,
                          providerName: 'Active Ollama',
                          providerType: 'ollama-host',
                          displayName: newModelName,
                          isLocal: true,
                          capabilities: [],
                          hostId: activeHostId
                        });
                      }}
                    />
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Sub-tab 3: Pull Queue */}
      {librarySubTab === 'pulls' && (
        <div className="space-y-3">
          {pullJobs.length > 0 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void window.ollamaStudio.clearFinishedPullJobs()}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                Clear Finished
              </button>
            </div>
          )}

          {pullJobs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-panel)] p-10 text-center">
              <Download className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                Pull queue is empty
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Head to Discover to pull models from Ollama Library or Hugging Face GGUF.
              </p>
            </div>
          ) : (
            pullJobs.map((job: PullJob) => {
              const isActive =
                job.status === 'pulling' || job.status === 'verifying' || job.status === 'queued';
              return (
                <div
                  key={job.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                          {job.modelRef}
                        </span>
                        {job.status === 'completed' && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
                        )}
                        {job.status === 'error' && (
                          <XCircle className="h-3.5 w-3.5 text-[var(--danger)]" />
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        {job.statusText}
                        {job.totalBytes > 0
                          ? ` · ${formatBytes(job.completedBytes)} / ${formatBytes(job.totalBytes)}`
                          : ''}
                        {job.bytesPerSec > 0 ? ` · ${formatSpeed(job.bytesPerSec)}` : ''}
                      </div>
                      {job.error && (
                        <div className="mt-1 text-[11px] text-[var(--danger)]">{job.error}</div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-[var(--text-secondary)]">
                        {job.percent}%
                      </span>
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => void window.ollamaStudio.cancelPull(job.id)}
                          className="rounded border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-red-500/40 hover:text-red-400"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className={cn(
                        'h-full transition-all',
                        job.status === 'error'
                          ? 'bg-[var(--danger)]'
                          : job.status === 'completed'
                            ? 'bg-[var(--success)]'
                            : 'bg-[var(--accent)]'
                      )}
                      style={{ width: `${job.percent}%` }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
