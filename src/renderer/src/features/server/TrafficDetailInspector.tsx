import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { TrafficLogEntry } from '@shared/types/server';
import { cn } from '@renderer/lib/cn';

function formatPrettyJson(raw: string | null): string {
  if (!raw) return '—';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function TrafficDetailInspector({
  entry
}: {
  entry: TrafficLogEntry | null;
}) {
  const [copiedField, setCopiedField] = useState<string | null>(null);

  if (!entry) {
    return (
      <div className="space-y-2 text-xs text-[var(--text-secondary)]">
        <p className="font-medium text-[var(--text-primary)]">Traffic Inspector</p>
        <p className="leading-relaxed">
          Select any captured request in the Traffic table to inspect its full request
          JSON, redacted headers, latency breakdown, token usage, and streamed response.
        </p>
      </div>
    );
  }

  const copyText = (field: string, value: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedField(field);
    setTimeout(() => setCopiedField((cur) => (cur === field ? null : cur)), 1500);
  };

  const prettyReq = formatPrettyJson(entry.requestBody);
  const prettyRes = formatPrettyJson(entry.responsePreview);

  return (
    <div className="space-y-4 text-xs">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono font-semibold text-[var(--accent)]">
            {entry.method} {entry.path}
          </span>
          <span
            className={cn(
              'rounded px-1.5 py-0.5 font-mono text-[10px]',
              entry.status === 'completed'
                ? 'bg-emerald-500/15 text-emerald-400'
                : entry.status === 'error'
                  ? 'bg-red-500/15 text-red-400'
                  : 'bg-[var(--accent-soft)] text-[var(--accent)]'
            )}
          >
            {entry.statusCode ?? entry.status}
          </span>
        </div>
        <div className="mt-1 truncate font-mono text-[10px] text-[var(--text-muted)]">
          {entry.targetUrl}
        </div>
      </div>

      <dl className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-[11px]">
        <div className="flex justify-between">
          <dt className="text-[var(--text-muted)]">Model</dt>
          <dd className="font-mono text-[var(--text-primary)]">{entry.model ?? '—'}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-[var(--text-muted)]">TTFT</dt>
          <dd className="font-mono text-[var(--text-primary)]">
            {entry.ttftMs !== null ? `${entry.ttftMs}ms` : '—'}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-[var(--text-muted)]">Total Latency</dt>
          <dd className="font-mono text-[var(--text-primary)]">
            {entry.latencyMs !== null ? `${entry.latencyMs}ms` : 'In flight'}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-[var(--text-muted)]">Tokens (in → out)</dt>
          <dd className="font-mono text-[var(--text-primary)]">
            {entry.promptTokens !== null || entry.completionTokens !== null
              ? `${entry.promptTokens ?? 0} → ${entry.completionTokens ?? 0}`
              : '—'}
          </dd>
        </div>
      </dl>

      {entry.error && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 p-2 text-[11px] text-red-400">
          {entry.error}
        </div>
      )}

      {/* Request Body */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Request Payload
          </span>
          {entry.requestBody && (
            <button
              type="button"
              onClick={() => copyText('req', prettyReq)}
              className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {copiedField === 'req' ? (
                <Check className="h-3 w-3 text-[var(--success)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              Copy
            </button>
          )}
        </div>
        <pre className="max-h-52 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-rail)] p-2 font-mono text-[10px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
          {prettyReq}
        </pre>
      </div>

      {/* Response Body / Stream */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Response / Stream Preview
          </span>
          {entry.responsePreview && (
            <button
              type="button"
              onClick={() => copyText('res', prettyRes)}
              className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {copiedField === 'res' ? (
                <Check className="h-3 w-3 text-[var(--success)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              Copy
            </button>
          )}
        </div>
        <pre className="max-h-64 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-rail)] p-2 font-mono text-[10px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
          {prettyRes || 'Waiting for upstream response...'}
        </pre>
      </div>
    </div>
  );
}
