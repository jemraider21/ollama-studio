import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Cloud, Cpu, RefreshCw, Search } from 'lucide-react';
import type { InferenceModel } from '@shared/types/providers';
import { cn } from '@renderer/lib/cn';
import { formatBytes, formatContextLength } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';

interface UnifiedModelPickerProps {
  models: InferenceModel[];
  isLoading: boolean;
  onRefresh: () => void;
}

export function UnifiedModelPicker({
  models,
  isLoading,
  onRefresh
}: UnifiedModelPickerProps) {
  const selectedModel = useAppStore((s) => s.selectedModel);
  const setSelectedModel = useAppStore((s) => s.setSelectedModel);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  // Auto-select first available local model if nothing selected yet
  useEffect(() => {
    if (!selectedModel && models.length > 0) {
      setSelectedModel(models[0]);
    }
  }, [models, selectedModel, setSelectedModel]);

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
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex max-w-80 items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
      >
        {selectedModel ? (
          <>
            {selectedModel.isLocal ? (
              <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
            ) : (
              <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            )}
            <span className="truncate font-medium">{selectedModel.displayName}</span>
            <span className="shrink-0 rounded bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
              {selectedModel.providerName}
            </span>
          </>
        ) : (
          <span className="text-[var(--text-secondary)]">
            {isLoading ? 'Loading models...' : 'Select a model'}
          </span>
        )}
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-1.5 w-96 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-2xl">
          <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] p-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search local Ollama & Cloud AI models..."
              autoFocus
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <button
              type="button"
              onClick={onRefresh}
              title="Refresh models across all providers"
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto p-1.5">
            {grouped.length === 0 ? (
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
                      return (
                        <button
                          key={`${model.providerId}::${model.id}`}
                          type="button"
                          onClick={() => {
                            setSelectedModel(model);
                            setOpen(false);
                          }}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                            isSelected
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{model.displayName}</div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                            {model.sizeBytes ? <span>{formatBytes(model.sizeBytes)}</span> : null}
                            {model.contextLength ? (
                              <span>{formatContextLength(model.contextLength)} ctx</span>
                            ) : null}
                            {isSelected && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
                          </div>
                        </button>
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
