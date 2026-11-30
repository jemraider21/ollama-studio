import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, Trash2 } from 'lucide-react';
import { cn } from '@renderer/lib/cn';
import { formatContextLength } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';
import { CAPABILITY_BADGE_META } from './modelClassification';

interface LibraryInspectorProps {
  onModelMutated: () => void;
}

export function LibraryInspector({ onModelMutated }: LibraryInspectorProps) {
  const activeHostUrl = useAppStore((s) => s.activeHostUrl);
  const selectedModelName = useAppStore((s) => s.selectedLibraryModelName);
  const setSelectedLibraryModelName = useAppStore((s) => s.setSelectedLibraryModelName);

  const [copyTarget, setCopyTarget] = useState('');
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const showQuery = useQuery({
    queryKey: ['ollama-show', activeHostUrl, selectedModelName],
    queryFn: () => window.ollamaStudio.showModel(selectedModelName!, activeHostUrl),
    enabled: Boolean(selectedModelName)
  });

  if (!selectedModelName) {
    return (
      <div className="space-y-2 text-xs text-[var(--text-secondary)]">
        <p className="font-medium text-[var(--text-primary)]">Model Inspector</p>
        <p className="leading-relaxed">
          Select any installed model in the library to inspect its architecture, context
          length, capabilities, parameters, and Modelfile template.
        </p>
      </div>
    );
  }

  if (showQuery.isLoading) {
    return <p className="text-xs text-[var(--text-muted)]">Inspecting {selectedModelName}...</p>;
  }

  if (showQuery.isError || !showQuery.data) {
    return (
      <p className="text-xs text-[var(--danger)]">
        Failed to inspect model metadata.
      </p>
    );
  }

  const info = showQuery.data;

  const handleCopy = async (e: React.FormEvent) => {
    e.preventDefault();
    const dest = copyTarget.trim();
    if (!dest) return;
    setBusy(true);
    setActionMessage(null);
    try {
      await window.ollamaStudio.copyModel(info.name, dest, activeHostUrl);
      setCopyTarget('');
      setActionMessage(`Copied to "${dest}".`);
      onModelMutated();
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Copy failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete "${info.name}" from Ollama?`)) return;
    setBusy(true);
    try {
      await window.ollamaStudio.deleteModel(info.name, activeHostUrl);
      setSelectedLibraryModelName(null);
      onModelMutated();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <div>
        <div className="font-mono text-sm font-semibold break-all text-[var(--text-primary)]">
          {info.name}
        </div>
        {info.capabilities.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {info.capabilities.map((cap) => {
              const meta = CAPABILITY_BADGE_META[cap.toLowerCase()];
              return (
                <span
                  key={cap}
                  className={cn(
                    'rounded border px-1.5 py-0.5 text-[10px] font-medium',
                    meta?.className ??
                      'border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]'
                  )}
                >
                  {meta?.label ?? cap}
                </span>
              );
            })}
          </div>
        )}
      </div>

      <dl className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
        <div className="flex justify-between gap-2">
          <dt className="text-[var(--text-muted)]">Architecture</dt>
          <dd className="font-mono text-[var(--text-primary)]">
            {info.architecture ?? info.details.family ?? '—'}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-[var(--text-muted)]">Parameters</dt>
          <dd className="font-mono text-[var(--text-primary)]">
            {info.details.parameter_size ?? '—'}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-[var(--text-muted)]">Quantization</dt>
          <dd className="font-mono text-[var(--text-primary)]">
            {info.details.quantization_level ?? '—'}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-[var(--text-muted)]">Context Window</dt>
          <dd className="font-mono text-[var(--text-primary)]">
            {formatContextLength(info.contextLength)}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-[var(--text-muted)]">Format</dt>
          <dd className="font-mono text-[var(--text-primary)]">
            {info.details.format ?? '—'}
          </dd>
        </div>
      </dl>

      {info.parameters && (
        <div>
          <h4 className="mb-1 text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Default Parameters
          </h4>
          <pre className="max-h-28 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 font-mono text-[11px] whitespace-pre-wrap text-[var(--text-secondary)]">
            {info.parameters.trim()}
          </pre>
        </div>
      )}

      {info.system && (
        <div>
          <h4 className="mb-1 text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            System Prompt
          </h4>
          <pre className="max-h-24 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 font-mono text-[11px] whitespace-pre-wrap text-[var(--text-secondary)]">
            {info.system.trim()}
          </pre>
        </div>
      )}

      <form onSubmit={(e) => void handleCopy(e)} className="space-y-1.5">
        <h4 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Clone / Alias Model
        </h4>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={copyTarget}
            onChange={(e) => setCopyTarget(e.target.value)}
            placeholder="new-name:tag"
            className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !copyTarget.trim()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <Copy className="h-3 w-3" />
            Copy
          </button>
        </div>
        {actionMessage && (
          <p className="text-[11px] text-[var(--text-secondary)]">{actionMessage}</p>
        )}
      </form>

      <div className="border-t border-[var(--border-subtle)] pt-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleDelete()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20 disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Delete Model
        </button>
      </div>
    </div>
  );
}
