import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Radio,
  Search,
  Terminal,
  Trash2
} from 'lucide-react';
import type { ActivityCategory, ActivityLogEntry } from '@shared/types/server';
import { cn } from '@renderer/lib/cn';
import { useAppStore } from '@renderer/store/useAppStore';

interface ModelActivityConsoleProps {
  compact?: boolean;
  onOpenFull?: () => void;
}

const CATEGORY_STYLES: Record<ActivityCategory, { label: string; badge: string }> = {
  model: { label: 'MODEL', badge: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  chat: { label: 'CHAT', badge: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
  proxy: { label: 'PROXY', badge: 'bg-violet-500/15 text-violet-400 border-violet-500/30' },
  harness: { label: 'HARNESS', badge: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  ollama: { label: 'OLLAMA', badge: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/30' }
};

const LEVEL_TEXT: Record<ActivityLogEntry['level'], string> = {
  info: 'text-[var(--text-primary)]',
  success: 'text-emerald-300',
  warn: 'text-amber-300',
  error: 'text-red-400'
};

function formatTimeMs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour12: false });
}

export function ModelActivityConsole({
  compact = false,
  onOpenFull
}: ModelActivityConsoleProps) {
  const activityState = useAppStore((s) => s.activityState);
  const setActivityState = useAppStore((s) => s.setActivityState);
  const [categoryFilter, setCategoryFilter] = useState<'all' | ActivityCategory>('all');
  const [search, setSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const [togglingTail, setTogglingTail] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activityState.entries.filter((entry) => {
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        (entry.model?.toLowerCase().includes(q) ?? false) ||
        entry.category.includes(q)
      );
    });
  }, [activityState.entries, categoryFilter, search]);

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
  };

  const handleCopyLogs = () => {
    const text = filtered
      .map(
        (e) =>
          `[${formatTimeMs(e.timestamp)}] [${e.category.toUpperCase()}] ${e.message}`
      )
      .join('\n');
    void window.ollamaStudio.writeClipboardText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-2.5">
      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'model', label: 'Model' },
              { id: 'chat', label: 'Chat' },
              { id: 'proxy', label: 'Proxy' },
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
          {!compact && (
            <div className="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5">
              <Search className="h-3 w-3 text-[var(--text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter activity..."
                className="w-36 bg-transparent text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>
          )}

          <button
            type="button"
            disabled={togglingTail}
            onClick={() => void handleToggleSystemTail()}
            title="Stream live journalctl logs from the host ollama.service daemon"
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors',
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

          <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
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
            onClick={handleCopyLogs}
            title="Copy log lines"
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            {copied ? (
              <Check className="h-3 w-3 text-emerald-400" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            Copy
          </button>

          <button
            type="button"
            disabled={activityState.entries.length === 0}
            onClick={() => void handleClear()}
            title="Clear activity logs"
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-red-500/40 hover:text-red-400 disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </button>

          {compact && onOpenFull && (
            <button
              type="button"
              onClick={onOpenFull}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--accent)] hover:border-[var(--accent)]"
            >
              Full Console →
            </button>
          )}
        </div>
      </div>

      {activityState.systemTailError && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-300">
          Host journal tail notice: {activityState.systemTailError}
        </div>
      )}

      {/* Live Monospace Activity Console */}
      <div
        ref={scrollRef}
        className={cn(
          'overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-rail)] p-2.5 font-mono text-[11px] leading-relaxed',
          compact ? 'max-h-52 min-h-28' : 'h-[28rem]'
        )}
      >
        {filtered.length === 0 ? (
          <div className="flex h-full min-h-20 flex-col items-center justify-center gap-1 text-center text-[var(--text-muted)]">
            <Terminal className="h-4 w-4" />
            <span>
              No activity lines match yet. Load a model, send a chat prompt, launch a harness,
              or enable <strong>Tail ollama.service</strong> to watch live server logs.
            </span>
          </div>
        ) : (
          <div className="space-y-1">
            {filtered.map((entry) => {
              const cat = CATEGORY_STYLES[entry.category];
              return (
                <div
                  key={entry.id}
                  className="flex items-start gap-2 rounded px-1 py-0.5 hover:bg-[var(--bg-hover)]/60"
                >
                  <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                    {formatTimeMs(entry.timestamp)}
                  </span>
                  <span
                    className={cn(
                      'shrink-0 rounded border px-1 py-0 text-[9px] font-semibold leading-4',
                      cat.badge
                    )}
                  >
                    {cat.label}
                  </span>
                  <span className={cn('min-w-0 flex-1 break-words', LEVEL_TEXT[entry.level])}>
                    {entry.message}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
