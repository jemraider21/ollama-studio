import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Filter,
  Loader2,
  Plus,
  RotateCcw,
  Search
} from 'lucide-react';
import type { HardwareInfo, InstalledOllamaModel } from '@shared/types/ollama';
import type {
  ModelCapability,
  ModelSearchResult,
  ModelVariant,
  ProviderConfig
} from '@shared/types/providers';
import { FitBadge } from '@renderer/components/common/FitBadge';
import { cn } from '@renderer/lib/cn';
import { formatBytes, formatContextLength } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';
import {
  DEFAULT_DISCOVER_FILTERS,
  type DiscoverFilterState,
  type DiscoverSortBy,
  filterAndSortSearchResults,
  filterModelVariants,
  hasActiveDiscoverFilters,
  type MemoryFitFilter,
  type QuantFilter
} from './filters';

interface DiscoverViewProps {
  providers: ProviderConfig[];
  installedModels: InstalledOllamaModel[];
  hardwareInfo?: HardwareInfo;
}

const CAPABILITIES: ModelCapability[] = ['tools', 'vision', 'thinking', 'embedding'];

const MEMORY_FIT_OPTIONS: Array<{ id: MemoryFitFilter; label: string }> = [
  { id: 'any', label: 'Any Fit' },
  { id: 'vram', label: 'Fits in VRAM' },
  { id: 'gpu-or-partial', label: 'GPU / Partial' },
  { id: 'runnable', label: 'Runnable (VRAM + RAM)' }
];

const MAX_PARAM_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: 'Any Size' },
  { value: 4, label: '≤ 4B' },
  { value: 8, label: '≤ 8B' },
  { value: 14, label: '≤ 14B' },
  { value: 32, label: '≤ 32B' },
  { value: 70, label: '≤ 70B' }
];

const QUANT_OPTIONS: Array<{ value: QuantFilter; label: string }> = [
  { value: 'any', label: 'Any Quant' },
  { value: 'q4', label: 'Q4 / FP4' },
  { value: 'q5-q6', label: 'Q5 / Q6' },
  { value: 'q8', label: 'Q8 / FP8' },
  { value: 'fp16-bf16', label: 'FP16 / BF16' }
];

function ModelVariantsRow({
  providerId,
  model,
  installedNames,
  filters,
  onPull
}: {
  providerId: string;
  model: ModelSearchResult;
  installedNames: Set<string>;
  filters: DiscoverFilterState;
  onPull: (pullRef: string) => void;
}) {
  const [showAllOverride, setShowAllOverride] = useState(false);

  const variantsQuery = useQuery({
    queryKey: ['provider-variants', providerId, model.id],
    queryFn: () => window.ollamaStudio.getProviderVariants(providerId, model.id)
  });

  if (variantsQuery.isLoading) {
    return (
      <div className="flex items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-xs text-[var(--text-muted)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Loading tags & quantizations...
      </div>
    );
  }

  if (variantsQuery.isError) {
    return (
      <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-xs text-[var(--danger)]">
        Failed to load variants:{' '}
        {variantsQuery.error instanceof Error ? variantsQuery.error.message : 'Error'}
      </div>
    );
  }

  const allVariants: ModelVariant[] = variantsQuery.data ?? [];
  const filteredVariants = showAllOverride
    ? allVariants
    : filterModelVariants(allVariants, filters);
  const hiddenCount = allVariants.length - filteredVariants.length;

  return (
    <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
      {(hiddenCount > 0 || showAllOverride) && (
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)]/60 px-4 py-1.5 text-[11px] text-[var(--text-muted)]">
          <span>
            {showAllOverride
              ? `Showing all ${allVariants.length} variants`
              : `Showing ${filteredVariants.length} of ${allVariants.length} variants matching active filters`}
          </span>
          <button
            type="button"
            onClick={() => setShowAllOverride((prev) => !prev)}
            className="font-medium text-[var(--accent)] hover:underline"
          >
            {showAllOverride ? 'Re-apply filters' : `Show all ${allVariants.length}`}
          </button>
        </div>
      )}

      {filteredVariants.length === 0 ? (
        <div className="px-4 py-4 text-center text-xs text-[var(--text-muted)]">
          No variants match your current VRAM / quantization filters.{' '}
          <button
            type="button"
            onClick={() => setShowAllOverride(true)}
            className="font-medium text-[var(--accent)] hover:underline"
          >
            Show all {allVariants.length} variants
          </button>
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)]">
          {filteredVariants.map((variant) => {
            const isInstalled =
              installedNames.has(variant.pullRef) ||
              installedNames.has(variant.pullRef.toLowerCase());
            return (
              <div
                key={variant.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-mono font-medium text-[var(--text-primary)]">
                    {variant.label}
                  </span>
                  {variant.quantization && (
                    <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                      {variant.quantization}
                    </span>
                  )}
                  {variant.sizeBytes ? (
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {formatBytes(variant.sizeBytes)}
                    </span>
                  ) : null}
                  {variant.contextLength ? (
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {formatContextLength(variant.contextLength)} ctx
                    </span>
                  ) : null}
                  <FitBadge fit={variant.fit} />
                </div>

                <div className="flex items-center gap-2">
                  <code className="hidden max-w-64 truncate rounded bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] lg:inline">
                    {variant.pullRef}
                  </code>
                  {isInstalled ? (
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-400">
                      <Check className="h-3 w-3" />
                      Installed
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onPull(variant.pullRef)}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90"
                    >
                      <Download className="h-3 w-3" />
                      Pull
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DiscoverView({
  providers,
  installedModels,
  hardwareInfo
}: DiscoverViewProps) {
  const {
    discoverProviderId,
    setDiscoverProviderId,
    activeHostId,
    activeHostUrl,
    setActiveTab,
    setLibrarySubTab,
    setSettingsSubTab
  } = useAppStore();

  const pullProviders = useMemo(
    () => providers.filter((p) => p.enabled && p.supportsPull),
    [providers]
  );

  const activeProvider =
    pullProviders.find((p) => p.id === discoverProviderId) ?? pullProviders[0];

  const [queryText, setQueryText] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [filters, setFilters] = useState<DiscoverFilterState>(DEFAULT_DISCOVER_FILTERS);
  const [directPullRef, setDirectPullRef] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pullNotice, setPullNotice] = useState<string | null>(null);

  const installedNames = useMemo(
    () => new Set(installedModels.map((m) => m.name)),
    [installedModels]
  );

  // Pass primary capability to Ollama Library server-side when selected; also filter client-side
  const primaryCapForServer =
    activeProvider?.type === 'ollama-registry' && filters.capabilities.length > 0
      ? filters.capabilities[0]
      : undefined;

  const searchQuery = useQuery({
    queryKey: ['discover-search', activeProvider?.id, submittedQuery, primaryCapForServer],
    queryFn: () =>
      window.ollamaStudio.searchProvider(activeProvider!.id, {
        query: submittedQuery,
        capabilities: primaryCapForServer ? [primaryCapForServer] : undefined,
        limit: 40
      }),
    enabled: Boolean(activeProvider)
  });

  const rawResults = searchQuery.data ?? [];
  const filteredResults = useMemo(
    () => filterAndSortSearchResults(rawResults, filters),
    [rawResults, filters]
  );

  const filtersActive = hasActiveDiscoverFilters(filters);

  const toggleCapability = (cap: ModelCapability) => {
    setFilters((prev) => ({
      ...prev,
      capabilities: prev.capabilities.includes(cap)
        ? prev.capabilities.filter((c) => c !== cap)
        : [...prev.capabilities, cap]
    }));
  };

  const handlePull = async (modelRef: string) => {
    const cleanRef = modelRef.trim();
    if (!cleanRef) return;
    setPullNotice(null);
    try {
      await window.ollamaStudio.startPull({
        modelRef: cleanRef,
        hostId: activeHostId,
        hostUrl: activeHostUrl,
        providerId: activeProvider?.id ?? 'ollama-library'
      });
      setPullNotice(
        `Started pulling "${cleanRef}" — track live progress in the Downloads menu in the top bar.`
      );
    } catch (err) {
      setPullNotice(err instanceof Error ? err.message : 'Failed to start pull');
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {/* Provider Tabs + Direct Pull */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {pullProviders.map((provider) => (
            <button
              key={provider.id}
              type="button"
              onClick={() => {
                setDiscoverProviderId(provider.id);
                setExpandedId(null);
              }}
              className={cn(
                'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                activeProvider?.id === provider.id
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              )}
            >
              {provider.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setActiveTab('settings');
              setSettingsSubTab('providers');
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-dashed border-[var(--border-strong)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Provider
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handlePull(directPullRef);
            setDirectPullRef('');
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            value={directPullRef}
            onChange={(e) => setDirectPullRef(e.target.value)}
            placeholder="Direct pull: llama3.2:3b or hf.co/..."
            className="w-60 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!directPullRef.trim()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Pull
          </button>
        </form>
      </div>

      {/* Search Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSubmittedQuery(queryText);
          setExpandedId(null);
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <div className="flex min-w-64 flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1.5">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={
              activeProvider?.type === 'huggingface'
                ? 'Search GGUF models on Hugging Face (e.g. qwen2.5-coder, bartowski, llama)...'
                : 'Search Ollama Library (e.g. qwen3, llama3.3, deepseek-r1, gemma)...'
            }
            className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90"
        >
          Search
        </button>
      </form>

      {/* Rich Filter Toolbar (Hardware Fit, Tooling/Capabilities, Size, Quant, Sort) */}
      <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Hardware Memory Fit pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
              <Filter className="h-3 w-3" />
              Memory:
            </span>
            {MEMORY_FIT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilters((prev) => ({ ...prev, memoryFit: opt.id }))}
                className={cn(
                  'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                  filters.memoryFit === opt.id
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Multi-select Capability / Tooling pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-[var(--text-muted)]">Tooling:</span>
            {CAPABILITIES.map((cap) => {
              const active = filters.capabilities.includes(cap);
              return (
                <button
                  key={cap}
                  type="button"
                  onClick={() => toggleCapability(cap)}
                  className={cn(
                    'rounded-md border px-2 py-0.5 text-[11px] capitalize transition-colors',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {cap}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
              <span>Max Params</span>
              <select
                value={filters.maxParamBillions ?? ''}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    maxParamBillions: e.target.value ? Number(e.target.value) : null
                  }))
                }
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                {MAX_PARAM_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value ?? ''}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
              <span>Variant Quant</span>
              <select
                value={filters.quantization}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    quantization: e.target.value as QuantFilter
                  }))
                }
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                {QUANT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-[var(--text-muted)]">
              <span>Sort</span>
              <select
                value={filters.sortBy}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    sortBy: e.target.value as DiscoverSortBy
                  }))
                }
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="default">Relevance</option>
                <option value="popular">Most Popular</option>
                <option value="smallest">Smallest First</option>
                <option value="name">Name (A–Z)</option>
              </select>
            </label>
          </div>

          <div className="flex items-center gap-3 text-[var(--text-muted)]">
            <span>
              Showing{' '}
              <strong className="text-[var(--text-primary)]">
                {filteredResults.length}
              </strong>{' '}
              of {rawResults.length}
              {hardwareInfo && hardwareInfo.totalVramBytes > 0
                ? ` · ${formatBytes(hardwareInfo.totalVramBytes)} VRAM`
                : ''}
            </span>
            {filtersActive && (
              <button
                type="button"
                onClick={() => setFilters(DEFAULT_DISCOVER_FILTERS)}
                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {pullNotice && (
        <div className="flex items-center justify-between rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text-primary)]">
          <span>{pullNotice}</span>
          <button
            type="button"
            onClick={() => {
              setActiveTab('library');
              setLibrarySubTab('pulls');
            }}
            className="font-medium text-[var(--accent)] hover:underline"
          >
            View Pull Queue →
          </button>
        </div>
      )}

      {/* Search Results */}
      {searchQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-10 text-xs text-[var(--text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Searching {activeProvider?.name}...
        </div>
      ) : searchQuery.isError ? (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-400">
          {searchQuery.error instanceof Error
            ? searchQuery.error.message
            : 'Search failed'}
          . You can still use the Direct Pull input above.
        </div>
      ) : filteredResults.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-panel)] p-10 text-center text-xs text-[var(--text-muted)]">
          {rawResults.length > 0 && filtersActive ? (
            <div className="space-y-2">
              <p>
                None of the {rawResults.length} returned models match your active filters.
              </p>
              <button
                type="button"
                onClick={() => setFilters(DEFAULT_DISCOVER_FILTERS)}
                className="font-medium text-[var(--accent)] hover:underline"
              >
                Reset filters
              </button>
            </div>
          ) : (
            'No models found. Try a different search term or use Direct Pull above.'
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredResults.map((model) => {
            const isExpanded = expandedId === model.id;
            return (
              <div
                key={model.id}
                className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)]"
              >
                <div
                  onClick={() => setExpandedId(isExpanded ? null : model.id)}
                  className="flex cursor-pointer items-start justify-between gap-3 p-3.5 transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 text-[var(--text-muted)]">
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                          {model.name}
                        </span>
                        <FitBadge fit={model.estimatedFit} />
                        {model.capabilities.map((cap) => (
                          <span
                            key={cap}
                            className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]"
                          >
                            {cap}
                          </span>
                        ))}
                      </div>
                      {model.summary && (
                        <p className="mt-1 line-clamp-2 text-xs text-[var(--text-secondary)]">
                          {model.summary}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        {model.downloads && <span>{model.downloads}</span>}
                        {model.updatedAt && <span>Updated {model.updatedAt}</span>}
                        {model.parameterSizes && model.parameterSizes.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {model.parameterSizes.slice(0, 6).map((sz) => (
                              <span
                                key={sz}
                                className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                              >
                                {sz}
                              </span>
                            ))}
                            {model.parameterSizes.length > 6 && (
                              <span className="text-[10px]">
                                +{model.parameterSizes.length - 6}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {model.url && (
                      <button
                        type="button"
                        onClick={() => void window.ollamaStudio.openExternal(model.url!)}
                        title="Open model page in browser"
                        className="rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : model.id)}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      {isExpanded ? 'Hide Variants' : 'Variants'}
                    </button>
                  </div>
                </div>

                {isExpanded && activeProvider && (
                  <ModelVariantsRow
                    providerId={activeProvider.id}
                    model={model}
                    installedNames={installedNames}
                    filters={filters}
                    onPull={(ref) => void handlePull(ref)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
