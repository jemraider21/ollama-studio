import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Filter,
  HardDrive,
  Layers,
  List,
  Loader2,
  Play,
  Power,
  RefreshCw,
  Search,
  Tags,
  Trash2,
  X,
  XCircle,
  Zap
} from 'lucide-react';
import type { OllamaPingResult } from '@shared/types/ipc';
import type {
  OllamaHostProfile,
  InstalledOllamaModel,
  LocalOllamaStatus,
  PullJob,
  RunningOllamaModel
} from '@shared/types/ollama';
import type { ModelCapability } from '@shared/types/providers';
import { FitBadge } from '@renderer/components/common/FitBadge';
import { cn } from '@renderer/lib/cn';
import { formatBytes, formatDateShort, formatSpeed } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';
import {
  FILTER_PILL_OPTIONS,
  groupInstalledModels,
  matchesLibraryFilters,
  resolveModelClassification,
  type LibraryFilterFacet,
  type LibraryGroupMode
} from './modelClassification';

interface LibraryViewProps {
  activeHost?: OllamaHostProfile;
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
  onLoadModel: (modelName: string) => Promise<void>;
  onUnloadModel: (modelName: string) => Promise<void>;
  onDeleteModel: (modelName: string) => Promise<void>;
}

const SOURCE_LABELS: Record<InstalledOllamaModel['source'], string> = {
  'ollama-library': 'Ollama',
  huggingface: 'Hugging Face',
  custom: 'Custom'
};

export function LibraryView({
  activeHost,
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
  onLoadModel,
  onUnloadModel,
  onDeleteModel
}: LibraryViewProps) {
  const {
    librarySubTab,
    setLibrarySubTab,
    selectedLibraryModelName,
    setSelectedLibraryModelName,
    setActiveTab,
    setServerSubTab,
    activeHostId,
    setSelectedModel
  } = useAppStore();

  const offline = pingResult?.connected === false;
  const canStartLocal = localStatus?.binaryFound &&
    /^http:\/\/(127\.0\.0\.1|localhost):11434\/?$/i.test(pingResult?.hostUrl ?? '');

  const [search, setSearch] = useState('');
  const [groupMode, setGroupMode] = useState<LibraryGroupMode>('type');
  const [activeFacets, setActiveFacets] = useState<LibraryFilterFacet[]>([]);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [busyModel, setBusyModel] = useState<string | null>(null);
  const [busyRuntime, setBusyRuntime] = useState<{
    model: string;
    kind: 'load' | 'unload';
  } | null>(null);

  const runningNames = useMemo(
    () => new Set(runningModels.map((r) => r.name)),
    [runningModels]
  );

  const classifiedModels = useMemo(
    () =>
      installedModels.map((model) => ({
        model,
        classified: resolveModelClassification(model)
      })),
    [installedModels]
  );

  const facetCounts = useMemo(() => {
    const counts: Record<LibraryFilterFacet, number> = {
      vision: 0,
      tools: 0,
      thinking: 0,
      reasoning: 0,
      embedding: 0,
      code: 0,
      completion: 0,
      loaded: 0,
      'fits-vram': 0,
      tuned: 0
    };
    for (const { model, classified } of classifiedModels) {
      if (runningNames.has(model.name)) counts.loaded += 1;
      if (model.fit.level === 'vram') counts['fits-vram'] += 1;
      if (classified.isTunedVariant) counts.tuned += 1;
      for (const cap of classified.capabilities) {
        if (cap in counts) {
          counts[cap as LibraryFilterFacet] += 1;
        }
      }
    }
    return counts;
  }, [classifiedModels, runningNames]);

  const filteredItems = useMemo(
    () =>
      classifiedModels.filter(({ model, classified }) =>
        matchesLibraryFilters(model, classified, search, activeFacets, runningNames)
      ),
    [classifiedModels, search, activeFacets, runningNames]
  );

  const groupedBuckets = useMemo(
    () => groupInstalledModels(filteredItems, groupMode),
    [filteredItems, groupMode]
  );

  const toggleFacet = (facet: LibraryFilterFacet) => {
    setActiveFacets((prev) =>
      prev.includes(facet) ? prev.filter((f) => f !== facet) : [...prev, facet]
    );
  };

  const toggleGroupCollapsed = (groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const totalDiskBytes = useMemo(
    () => installedModels.reduce((sum, m) => sum + m.size, 0),
    [installedModels]
  );

  const confirmBeforeModelDelete = useAppStore(
    (s) => s.appSettings.general.confirmBeforeModelDelete
  );

  const handleDelete = async (modelName: string) => {
    if (confirmBeforeModelDelete) {
      const confirmed = window.confirm(
        `Delete "${modelName}" from Ollama? This frees disk space immediately.`
      );
      if (!confirmed) return;
    }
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
                {canStartLocal ? (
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
                    Model inventory is unavailable. Check the service at this address or switch hosts in Settings.
                  </p>
                )}
                {canStartLocal && startMessage && (
                  <p className="text-[11px] text-[var(--text-primary)]">{startMessage}</p>
                )}
              </div>
            </div>

            {canStartLocal && (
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
              { id: 'installed', label: offline ? 'Installed (—)' : `Installed (${installedModels.length})` },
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
      {librarySubTab === 'installed' && !offline && (
        <div className="space-y-3">
          {/* Search + Grouping Mode Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-60 flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter installed models by name, family, capability, or quantization..."
                className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-1">
              {(
                [
                  { id: 'type', label: 'By Type', icon: Layers },
                  { id: 'family', label: 'By Family', icon: Tags },
                  { id: 'flat', label: 'Flat', icon: List }
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setGroupMode(id)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                    groupMode === id
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                >
                  <Icon className="h-3 w-3" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Multi-Facet Capability & Hardware Filter Pills */}
          {installedModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 pr-1 text-[11px] font-medium text-[var(--text-muted)]">
                <Filter className="h-3 w-3" />
                Filters:
              </span>
              {FILTER_PILL_OPTIONS.map((opt) => {
                const count = facetCounts[opt.id];
                const isActive = activeFacets.includes(opt.id);
                if (count === 0 && !isActive) return null;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => toggleFacet(opt.id)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                      isActive
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    <span>{opt.label}</span>
                    <span className="font-mono text-[10px] opacity-75">{count}</span>
                  </button>
                );
              })}
              {(activeFacets.length > 0 || search.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveFacets([]);
                    setSearch('');
                  }}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                  Clear ({filteredItems.length}/{installedModels.length})
                </button>
              )}
            </div>
          )}

          {filteredItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-panel)] p-10 text-center">
              <HardDrive className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                {installedModels.length === 0
                  ? 'No installed Ollama models detected on this host'
                  : 'No models match your active filters'}
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                {installedModels.length === 0
                  ? 'Pull models from Ollama Library or Hugging Face in Discover, or connect a host with existing Ollama models.'
                  : 'Try clearing one or more capability filters or broadening your search query.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {groupedBuckets.map((bucket) => {
                const isCollapsed = groupMode !== 'flat' && Boolean(collapsedGroups[bucket.id]);
                return (
                  <div
                    key={bucket.id}
                    className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)]"
                  >
                    {groupMode !== 'flat' && (
                      <button
                        type="button"
                        onClick={() => toggleGroupCollapsed(bucket.id)}
                        title={bucket.description}
                        className="flex w-full items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-3 py-2 text-left hover:bg-[var(--bg-hover)]"
                      >
                        <div className="flex items-center gap-2">
                          {isCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                          )}
                          <span
                            className={cn(
                              'rounded border px-2 py-0.5 text-[11px] font-semibold',
                              bucket.badgeClass ??
                                'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-primary)]'
                            )}
                          >
                            {bucket.label}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            {bucket.models.length}{' '}
                            {bucket.models.length === 1 ? 'model' : 'models'}
                          </span>
                          {bucket.description && (
                            <span className="hidden text-[11px] text-[var(--text-muted)] md:inline">
                              — {bucket.description}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">
                          {formatBytes(bucket.totalBytes)}
                        </span>
                      </button>
                    )}

                    {!isCollapsed && (
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-[11px] text-[var(--text-muted)]">
                            <th className="px-3 py-2 font-medium">Model & Capabilities</th>
                            <th className="px-3 py-2 font-medium">Source</th>
                            <th className="px-3 py-2 font-medium">Params / Quant</th>
                            <th className="px-3 py-2 font-medium">Size</th>
                            <th className="px-3 py-2 font-medium">Memory Fit</th>
                            <th className="px-3 py-2 font-medium">Modified</th>
                            <th className="px-3 py-2 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bucket.models.map(({ model, classified }) => {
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
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono font-medium text-[var(--text-primary)]">
                                      {model.name}
                                    </span>
                                    {isLoaded && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setActiveTab('server');
                                          setServerSubTab('loaded');
                                        }}
                                        title="Open in Server & Proxy to tune or eject"
                                        className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400 hover:bg-emerald-500/25"
                                      >
                                        <Zap className="h-2.5 w-2.5" />
                                        Loaded
                                      </button>
                                    )}
                                  </div>
                                  {classified.displayBadges.length > 0 && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1">
                                      {classified.displayBadges.map((badge) => (
                                        <span
                                          key={badge.id}
                                          className={cn(
                                            'rounded border px-1.5 py-0.25 text-[10px] font-medium leading-4',
                                            badge.className
                                          )}
                                        >
                                          {badge.label}
                                        </span>
                                      ))}
                                    </div>
                                  )}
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
                                    {isLoaded ? (
                                      <button
                                        type="button"
                                        disabled={busyRuntime !== null}
                                        onClick={async () => {
                                          setBusyRuntime({ model: model.name, kind: 'unload' });
                                          try {
                                            await onUnloadModel(model.name);
                                          } finally {
                                            setBusyRuntime(null);
                                          }
                                        }}
                                        title="Unload model from Ollama memory"
                                        className="inline-flex items-center gap-1 rounded border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] text-red-400 hover:bg-red-500/20 disabled:opacity-40"
                                      >
                                        {busyRuntime?.model === model.name &&
                                        busyRuntime.kind === 'unload' ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Power className="h-3 w-3" />
                                        )}
                                        Eject
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={busyRuntime !== null}
                                        onClick={async () => {
                                          setBusyRuntime({ model: model.name, kind: 'load' });
                                          try {
                                            await onLoadModel(model.name);
                                          } finally {
                                            setBusyRuntime(null);
                                          }
                                        }}
                                        title="Load model into Ollama memory with its defaults"
                                        className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] hover:border-emerald-500/40 hover:text-emerald-400 disabled:opacity-40"
                                      >
                                        {busyRuntime?.model === model.name &&
                                        busyRuntime.kind === 'load' ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Play className="h-3 w-3" />
                                        )}
                                        Load
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedModel({
                                          id: model.name,
                                          providerId: `ollama-host:${activeHostId}`,
                                          providerName: activeHost?.name ?? activeHostId,
                                          providerType: 'ollama-host',
                                          displayName: model.name,
                                          isLocal:
                                            activeHost?.isLocal ??
                                            activeHostId === 'local-default',
                                          capabilities: classified.capabilities.filter(
                                            (c): c is ModelCapability =>
                                              c === 'tools' ||
                                              c === 'vision' ||
                                              c === 'thinking' ||
                                              c === 'embedding'
                                          ),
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
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Sub-tab 2: Pull Queue */}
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
