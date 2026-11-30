import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Radio,
  Search,
  Terminal,
  Trash2
} from 'lucide-react';
import type {
  ActivityCategory,
  ActivityLevel,
  ActivityLogEntry
} from '@shared/types/server';
import { cn } from '@renderer/lib/cn';
import { useAppStore } from '@renderer/store/useAppStore';

interface ModelActivityConsoleProps {
  compact?: boolean;
  onOpenFull?: () => void;
}

const CATEGORY_STYLES: Record<ActivityCategory, { label: string; badge: string }> = {
  request: {
    label: 'REQ',
    badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
  },
  response: {
    label: 'RES',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
  },
  model: {
    label: 'MODEL',
    badge: 'bg-teal-500/15 text-teal-300 border-teal-500/30'
  },
  chat: {
    label: 'CHAT',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30'
  },
  proxy: {
    label: 'PROXY',
    badge: 'bg-violet-500/15 text-violet-300 border-violet-500/30'
  },
  harness: {
    label: 'HARNESS',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
  },
  ollama: {
    label: 'OLLAMA',
    badge: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/30'
  }
};

const LEVEL_BADGE: Record<ActivityLevel, { label: string; cls: string; text: string }> = {
  debug: {
    label: 'DEBUG',
    cls: 'text-slate-400',
    text: 'text-[var(--text-secondary)]'
  },
  info: {
    label: 'INFO',
    cls: 'text-sky-400',
    text: 'text-[var(--text-primary)]'
  },
  success: {
    label: 'OK',
    cls: 'text-emerald-400',
    text: 'text-emerald-200'
  },
  warn: {
    label: 'WARN',
    cls: 'text-amber-400',
    text: 'text-amber-300'
  },
  error: {
    label: 'ERROR',
    cls: 'text-red-400',
    text: 'text-red-300'
  }
};

function formatTimeMs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const base = d.toLocaleTimeString([], { hour12: false });
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${base}.${ms}`;
}

export function ModelActivityConsole({
  compact = false,
  onOpenFull
}: ModelActivityConsoleProps) {
  const activityState = useAppStore((s) => s.activityState);
  const setActivityState = useAppStore((s) => s.setActivityState);
  const devSettings = useAppStore((s) => s.appSettings.developer);
  const [categoryFilter, setCategoryFilter] = useState<'all' | ActivityCategory>('all');
  const [showDebug, setShowDebug] = useState(devSettings.showDebugLogsByDefault);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [expandAllPayloads, setExpandAllPayloads] = useState(
    devSettings.expandJsonPayloadsByDefault
  );
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [togglingTail, setTogglingTail] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activityState.entries.filter((entry) => {
      if (!showDebug && entry.level === 'debug') return false;
      if (errorsOnly && entry.level !== 'error' && entry.level !== 'warn') return false;
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        (entry.model?.toLowerCase().includes(q) ?? false) ||
        (entry.payload?.toLowerCase().includes(q) ?? false) ||
        entry.category.includes(q)
      );
    });
  }, [activityState.entries, categoryFilter, errorsOnly, search, showDebug]);

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [autoScroll, filtered.length]);

  const handleToggleSystemTail = async () => {
    setTogglingTail(true);
    try {
      const next = await window.ollamaStudio.setSystemOllamaTail(
        !activityState.tailingSystemOllama
      );
      setActivityState(next);
    } finally {
      setTogglingTail(false);
    }
  };

  const handleClear = async () => {
    const next = await window.ollamaStudio.clearActivityLogs();
    setActivityState(next);
    setExpandedIds({});
  };

  const copyText = (key: string, text: string) => {
    void window.ollamaStudio.writeClipboardText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  };

  const handleCopyAllLogs = () => {
    const text = filtered
      .map((e) => {
        const header = `[${formatTimeMs(e.timestamp)}] [${e.level.toUpperCase()}] [${e.category.toUpperCase()}] ${e.message}`;
        return e.payload ? `${header}\n${e.payload}` : header;
      })
      .join('\n');
    copyText('__all__', text);
  };

  const isPayloadExpanded = (entry: ActivityLogEntry): boolean => {
    if (entry.id in expandedIds) return Boolean(expandedIds[entry.id]);
    return expandAllPayloads;
  };

  return (
    <div className="space-y-2.5">
      {/* Row 1: Category & Verbosity Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'request', label: 'Requests' },
              { id: 'response', label: 'Responses' },
              { id: 'model', label: 'Model' },
              { id: 'harness', label: 'Harness' },
              { id: 'ollama', label: 'Ollama' }
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setCategoryFilter(pill.id)}
              className={cn(
                'rounded-md border px-2 py-0.5 text-[11px] transition-colors',
                categoryFilter === pill.id
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowDebug((v) => !v)}
            title="Show/hide DEBUG request, payload, and launch diagnostics"
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors',
              showDebug
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
            )}
          >
            <Bug className="h-3 w-3" />
            Debug
          </button>

          <button
            type="button"
            onClick={() => setErrorsOnly((v) => !v)}
            className={cn(
              'rounded-md border px-2 py-0.5 text-[11px] transition-colors',
              errorsOnly
                ? 'border-red-500/40 bg-red-500/15 text-red-400'
                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            Warn/Err
          </button>

          <button
            type="button"
            onClick={() => {
              setExpandAllPayloads((prev) => !prev);
              setExpandedIds({});
            }}
            className={cn(
              'rounded-md border px-2 py-0.5 text-[11px] transition-colors',
              expandAllPayloads
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            {expandAllPayloads ? 'Collapse JSON' : 'Expand All JSON'}
          </button>
        </div>
      </div>

      {/* Row 2: Search, Host Daemon Tail, Auto-scroll, Copy & Clear */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-44 flex-1 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1">
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search logs, models, JSON payloads, or errors..."
            className="w-full bg-transparent text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={togglingTail}
            onClick={() => void handleToggleSystemTail()}
            title="Stream live journalctl logs from host ollama.service"
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors',
              activityState.tailingSystemOllama
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]'
            )}
          >
            <Radio
              className={cn(
                'h-3 w-3',
                activityState.tailingSystemOllama && 'animate-pulse'
              )}
            />
            {activityState.tailingSystemOllama ? 'Tailing ollama.service' : 'Tail ollama.service'}
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            Auto-scroll
          </label>

          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleCopyAllLogs}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            {copiedKey === '__all__' ? (
              <Check className="h-3 w-3 text-emerald-400" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            Copy All
          </button>

          <button
            type="button"
            disabled={activityState.entries.length === 0}
            onClick={() => void handleClear()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-red-500/40 hover:text-red-400 disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </button>

          {compact && onOpenFull && (
            <button
              type="button"
              onClick={onOpenFull}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--accent)] hover:border-[var(--accent)]"
            >
              Full Developer Console →
            </button>
          )}
        </div>
      </div>

      {activityState.systemTailError && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-300">
          Host journal tail notice: {activityState.systemTailError}
        </div>
      )}

      {/* LM Studio–Style Monospace Developer Log Stream */}
      <div
        ref={scrollRef}
        className={cn(
          'overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-rail)] p-2.5 font-mono text-[11px] leading-relaxed',
          compact ? 'max-h-60 min-h-32' : 'h-[32rem]'
        )}
      >
        {filtered.length === 0 ? (
          <div className="flex h-full min-h-24 flex-col items-center justify-center gap-1.5 text-center text-[var(--text-muted)]">
            <Terminal className="h-4 w-4" />
            <span>
              No developer log entries match. Load/tune a model, send a chat prompt, route a
              harness through the proxy, or enable <strong>Tail ollama.service</strong>.
            </span>
          </div>
        ) : (
          <div className="space-y-1">
            {filtered.map((entry) => {
              const cat = CATEGORY_STYLES[entry.category];
              const lvl = LEVEL_BADGE[entry.level];
              const hasPayload = Boolean(entry.payload);
              const expanded = hasPayload && isPayloadExpanded(entry);

              return (
                <div
                  key={entry.id}
                  className="rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)]/50"
                >
                  <div className="flex items-start gap-2">
                    <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                      {formatTimeMs(entry.timestamp)}
                    </span>
                    <span
                      className={cn(
                        'w-10 shrink-0 text-[10px] font-semibold',
                        lvl.cls
                      )}
                    >
                      [{lvl.label}]
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded border px-1 py-0 text-[9px] font-semibold leading-4',
                        cat.badge
                      )}
                    >
                      {cat.label}
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className={cn('break-words', lvl.text)}>{entry.message}</span>
                      {hasPayload && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedIds((prev) => ({
                              ...prev,
                              [entry.id]: !expanded
                            }))
                          }
                          className="ml-2 inline-flex items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0 text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        >
                          {expanded ? (
                            <ChevronDown className="h-2.5 w-2.5" />
                          ) : (
                            <ChevronRight className="h-2.5 w-2.5" />
                          )}
                          {entry.payloadLabel ?? 'Payload'}
                        </button>
                      )}
                    </div>
                  </div>

                  {expanded && entry.payload && (
                    <div className="mt-1.5 ml-14 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
                      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2.5 py-1 text-[10px] text-[var(--text-muted)]">
                        <span>{entry.payloadLabel ?? 'Debug Payload'}</span>
                        <button
                          type="button"
                          onClick={() => copyText(entry.id, entry.payload!)}
                          className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                        >
                          {copiedKey === entry.id ? (
                            <>
                              <Check className="h-2.5 w-2.5 text-emerald-400" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-2.5 w-2.5" />
                              Copy JSON
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="max-h-72 overflow-auto p-2.5 text-[10px] leading-snug text-[var(--text-secondary)]">
                        {entry.payload}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
