import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Cloud,
  Cpu,
  Loader2,
  Play,
  Power,
  RefreshCw,
  Search,
  Zap
} from 'lucide-react';
import type { OllamaHostProfile, RunningOllamaModel } from '@shared/types/ollama';
import type { InferenceModel } from '@shared/types/providers';
import { cn } from '@renderer/lib/cn';
import { formatBytes, formatContextLength } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';

interface UnifiedModelPickerProps {
  models: InferenceModel[];
  runningModels: RunningOllamaModel[];
  activeHost?: OllamaHostProfile;
  isLoading: boolean;
  onRefresh: () => void;
  onLoadModel: (modelName: string) => Promise<void>;
  onUnloadModel: (modelName: string) => Promise<void>;
}

export function UnifiedModelPicker({
  models,
  runningModels,
  activeHost,
  isLoading,
  onRefresh,
  onLoadModel,
  onUnloadModel
}: UnifiedModelPickerProps) {
  const activeHostId = useAppStore((s) => s.activeHostId);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const setSelectedModel = useAppStore((s) => s.setSelectedModel);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [busyAction, setBusyAction] = useState<{ model: string; kind: 'load' | 'unload' } | null>(
    null
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleLoad = async (modelName: string) => {
    setBusyAction({ model: modelName, kind: 'load' });
    setActionError(null);
    try {
      await onLoadModel(modelName);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Failed to load ${modelName}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnload = async (modelName: string) => {
    setBusyAction({ model: modelName, kind: 'unload' });
    setActionError(null);
    try {
      await onUnloadModel(modelName);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Failed to unload ${modelName}`);
    } finally {
      setBusyAction(null);
    }
  };

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  const activeProviderId = `ollama-host:${activeHostId}`;

  const toInferenceModelFromRunning = useMemo(() => {
    return (item: RunningOllamaModel): InferenceModel => {
      const existing = models.find(
        (m) =>
          m.providerId === activeProviderId &&
          (m.id === item.name || m.id === item.model)
      );
      if (existing) {
        return {
          ...existing,
          contextLength: item.context_length ?? existing.contextLength
        };
      }
      return {
        id: item.name,
        providerId: activeProviderId,
        providerName: activeHost?.name ?? activeHostId,
        providerType: 'ollama-host',
        displayName: item.name,
        isLocal: activeHost?.isLocal ?? (activeHostId === 'local-default'),
        capabilities: [],
        sizeBytes: item.size,
        contextLength: item.context_length,
        hostId: activeHostId
      };
    };
  }, [activeHostId, activeHost, activeProviderId, models]);

  // Auto-select a loaded model first, or first available local model if nothing selected yet
  useEffect(() => {
    if (!selectedModel) {
      if (runningModels.length > 0) {
        setSelectedModel(toInferenceModelFromRunning(runningModels[0]));
      } else if (models.length > 0) {
        setSelectedModel(models[0]);
      }
    }
  }, [models, runningModels, selectedModel, setSelectedModel, toInferenceModelFromRunning]);

  const runningByName = useMemo(() => {
    const map = new Map<string, RunningOllamaModel>();
    for (const item of runningModels) {
      map.set(item.name, item);
      if (item.model) map.set(item.model, item);
    }
    return map;
  }, [runningModels]);

  const selectedRunning =
    selectedModel?.providerId === activeProviderId
      ? runningByName.get(selectedModel.id)
      : undefined;

  const filteredRunning = useMemo(() => {
    const term = filter.trim().toLowerCase();
    if (!term) return runningModels;
    return runningModels.filter(
      (item) =>
        item.name.toLowerCase().includes(term) ||
        item.model.toLowerCase().includes(term) ||
        'loaded on server'.includes(term)
    );
  }, [filter, runningModels]);

  const grouped = useMemo(() => {
    const term = filter.trim().toLowerCase();
    const filtered = term
      ? models.filter(
          (m) =>
            m.displayName.toLowerCase().includes(term) ||
            m.providerName.toLowerCase().includes(term) ||
            m.id.toLowerCase().includes(term)
        )
      : models;

    const map = new Map<string, { label: string; isLocal: boolean; items: InferenceModel[] }>();
    for (const model of filtered) {
      const existing = map.get(model.providerId);
      if (existing) {
        existing.items.push(model);
      } else {
        map.set(model.providerId, {
          label: model.providerName,
          isLocal: model.isLocal,
          items: [model]
        });
      }
    }
    return Array.from(map.entries());
  }, [filter, models]);

  return (
    <div ref={containerRef} className="relative min-w-0 max-w-96">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex max-w-full items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
      >
        {selectedModel ? (
          <>
            {selectedRunning ? (
              <span
                title="Loaded on Ollama server"
                className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400"
              />
            ) : selectedModel.isLocal ? (
              <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
            ) : (
              <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            )}
            <span className="truncate font-medium">{selectedModel.displayName}</span>
            {selectedRunning?.context_length ? (
              <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-400">
                {formatContextLength(selectedRunning.context_length)} ctx
              </span>
            ) : null}
            <span className="shrink-0 rounded bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
              {selectedModel.providerName}
            </span>
          </>
        ) : (
          <span className="truncate text-[var(--text-secondary)]">
            {isLoading ? 'Loading models...' : 'Select a model'}
          </span>
        )}
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-1.5 w-[26rem] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-2xl">
          <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] p-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search loaded, local Ollama & Cloud AI models..."
              autoFocus
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <button
              type="button"
              onClick={onRefresh}
              title="Refresh loaded & installed models across all providers"
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
            </button>
          </div>

          <div className="max-h-96 overflow-y-auto p-1.5">
            {actionError && (
              <div className="mb-2 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-400">
                {actionError}
              </div>
            )}

            {/* Loaded on Server Section */}
            {filteredRunning.length > 0 && (
              <div className="mb-2 border-b border-[var(--border-subtle)] pb-2">
                <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold tracking-wider text-emerald-400 uppercase">
                  <span className="flex items-center gap-1.5">
                    <Zap className="h-3 w-3" />
                    Loaded on Server
                  </span>
                  <span>{filteredRunning.length}</span>
                </div>
                <div className="space-y-0.5">
                  {filteredRunning.map((item) => {
                    const candidate = toInferenceModelFromRunning(item);
                    const isSelected =
                      selectedModel?.providerId === candidate.providerId &&
                      selectedModel?.id === candidate.id;
                    const vramPct =
                      item.size > 0
                        ? Math.min(100, Math.round((item.size_vram / item.size) * 100))
                        : 0;
                    const isUnloading =
                      busyAction?.model === item.name && busyAction.kind === 'unload';

                    return (
                      <div
                        key={`loaded::${item.name}`}
                        className={cn(
                          'flex w-full items-center justify-between gap-1.5 rounded-md px-2 py-1 text-xs transition-colors',
                          isSelected
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedModel(candidate);
                            setOpen(false);
                          }}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 py-0.5 text-left"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                            <span className="truncate font-mono font-medium">{item.name}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 text-[10px]">
                            {item.context_length ? (
                              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono font-medium text-[var(--accent)]">
                                {formatContextLength(item.context_length)} ctx
                              </span>
                            ) : null}
                            <span className="font-mono text-[var(--text-muted)]">
                              {vramPct}% GPU
                            </span>
                            {isSelected && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                          </div>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleUnload(item.name);
                          }}
                          title="Unload from server memory"
                          className="inline-flex shrink-0 items-center gap-0.5 rounded border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-400 hover:bg-red-500/20 disabled:opacity-40"
                        >
                          {isUnloading ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <Power className="h-2.5 w-2.5" />
                          )}
                          Eject
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {grouped.length === 0 && filteredRunning.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
                {models.length === 0
                  ? 'No models available yet. Start Ollama, pull a model in Discover, or add a Cloud AI API key in Settings.'
                  : 'No models match your search.'}
              </div>
            ) : (
              grouped.map(([providerId, group]) => (
                <div key={providerId} className="mb-2 last:mb-0">
                  <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    <span className="flex items-center gap-1.5">
                      {group.isLocal ? (
                        <Cpu className="h-3 w-3 text-[var(--success)]" />
                      ) : (
                        <Cloud className="h-3 w-3 text-[var(--accent)]" />
                      )}
                      {group.label}
                    </span>
                    <span>{group.items.length}</span>
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((model) => {
                      const isSelected =
                        selectedModel?.providerId === model.providerId &&
                        selectedModel?.id === model.id;
                      const isActiveOllamaHost = model.providerId === activeProviderId;
                      const loadedMatch = isActiveOllamaHost
                        ? runningByName.get(model.id)
                        : undefined;
                      const effectiveCtx = loadedMatch?.context_length ?? model.contextLength;
                      const isBusyThis = busyAction?.model === model.id;

                      return (
                        <div
                          key={`${model.providerId}::${model.id}`}
                          className={cn(
                            'flex w-full items-center justify-between gap-1.5 rounded-md px-2 py-1 text-xs transition-colors',
                            isSelected
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedModel(
                                loadedMatch
                                  ? { ...model, contextLength: loadedMatch.context_length }
                                  : model
                              );
                              setOpen(false);
                            }}
                            className="flex min-w-0 flex-1 items-center justify-between gap-2 py-0.5 text-left"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              {loadedMatch && (
                                <span
                                  title="Loaded in Ollama memory"
                                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                                />
                              )}
                              <span className="truncate font-medium">{model.displayName}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                              {model.sizeBytes ? <span>{formatBytes(model.sizeBytes)}</span> : null}
                              {effectiveCtx ? (
                                <span
                                  className={cn(
                                    loadedMatch &&
                                      'rounded bg-emerald-500/15 px-1 py-0.5 font-mono text-emerald-400'
                                  )}
                                >
                                  {formatContextLength(effectiveCtx)} ctx
                                </span>
                              ) : null}
                              {isSelected && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
                            </div>
                          </button>

                          {isActiveOllamaHost &&
                            (loadedMatch ? (
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleUnload(model.id);
                                }}
                                title="Unload from server memory"
                                className="inline-flex shrink-0 items-center rounded border border-red-500/30 bg-red-500/10 p-1 text-red-400 hover:bg-red-500/20 disabled:opacity-40"
                              >
                                {isBusyThis && busyAction.kind === 'unload' ? (
                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                ) : (
                                  <Power className="h-2.5 w-2.5" />
                                )}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleLoad(model.id);
                                }}
                                title="Load model onto server with defaults"
                                className="inline-flex shrink-0 items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:border-emerald-500/40 hover:text-emerald-400 disabled:opacity-40"
                              >
                                {isBusyThis && busyAction.kind === 'load' ? (
                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                ) : (
                                  <Play className="h-2.5 w-2.5" />
                                )}
                                Load
                              </button>
                            ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
