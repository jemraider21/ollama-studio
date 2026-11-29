import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import {
  DEFAULT_CHAT_PARAMS,
  SYSTEM_PROMPT_PRESETS,
  type ChatInferenceParams,
  type ChatSession
} from '@shared/types/chat';
import { cn } from '@renderer/lib/cn';

interface ChatParametersInspectorProps {
  session: ChatSession | null;
  onUpdateSession: (patch: {
    systemPrompt?: string;
    params?: Partial<ChatInferenceParams>;
  }) => Promise<void>;
}

const CTX_PRESETS = [4096, 8192, 16384, 32768, 65536, 131072];

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ChatParametersInspector({
  session,
  onUpdateSession
}: ChatParametersInspectorProps) {
  const [systemDraft, setSystemDraft] = useState(session?.systemPrompt ?? '');
  const [params, setParams] = useState<ChatInferenceParams>(
    session?.params ?? DEFAULT_CHAT_PARAMS
  );

  useEffect(() => {
    setSystemDraft(session?.systemPrompt ?? '');
    setParams(session?.params ?? DEFAULT_CHAT_PARAMS);
  }, [session?.id, session?.systemPrompt, session?.params]);

  if (!session) {
    return (
      <div className="space-y-2 text-xs text-[var(--text-secondary)]">
        <p className="font-medium text-[var(--text-primary)]">Inference Parameters</p>
        <p className="leading-relaxed">
          Start or select a chat session to configure system prompts, temperature,
          context length, JSON output, and export options.
        </p>
      </div>
    );
  }

  // Approximate context usage from stored message tokens or char heuristic
  const lastAssistantWithPrompt = [...session.messages]
    .reverse()
    .find((m) => m.metrics?.promptTokens);
  const approxUsedTokens = lastAssistantWithPrompt
    ? (lastAssistantWithPrompt.metrics?.promptTokens ?? 0) +
      (lastAssistantWithPrompt.metrics?.completionTokens ?? 0)
    : Math.round(
        (session.systemPrompt.length +
          session.messages.reduce((sum, m) => sum + m.content.length, 0)) /
          4
      );
  const ctxPercent = Math.min(
    100,
    Math.round((approxUsedTokens / Math.max(1, params.numCtx)) * 100)
  );

  const patchParam = <K extends keyof ChatInferenceParams>(
    key: K,
    value: ChatInferenceParams[K]
  ) => {
    const next = { ...params, [key]: value };
    setParams(next);
    void onUpdateSession({ params: { [key]: value } });
  };

  const handleExport = async (format: 'markdown' | 'json') => {
    const output = await window.ollamaStudio.exportChatSession(session.id, format);
    const slug = session.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'chat';
    downloadTextFile(
      `${slug}.${format === 'markdown' ? 'md' : 'json'}`,
      output,
      format === 'markdown' ? 'text/markdown' : 'application/json'
    );
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Context Window Usage */}
      <div className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-[var(--text-secondary)]">Context Usage</span>
          <span className="font-mono text-[var(--text-primary)]">
            {approxUsedTokens.toLocaleString()} / {params.numCtx.toLocaleString()} ({ctxPercent}%)
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-panel)]">
          <div
            className={cn(
              'h-full transition-all',
              ctxPercent > 85
                ? 'bg-[var(--danger)]'
                : ctxPercent > 65
                  ? 'bg-[var(--warning)]'
                  : 'bg-[var(--accent)]'
            )}
            style={{ width: `${ctxPercent}%` }}
          />
        </div>
      </div>

      {/* System Prompt & Presets */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            System Prompt
          </label>
          <select
            defaultValue=""
            onChange={(e) => {
              const preset = SYSTEM_PROMPT_PRESETS.find((p) => p.id === e.target.value);
              if (preset) {
                setSystemDraft(preset.prompt);
                void onUpdateSession({ systemPrompt: preset.prompt });
              }
            }}
            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] focus:outline-none"
          >
            <option value="" disabled>
              Presets...
            </option>
            {SYSTEM_PROMPT_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </select>
        </div>
        <textarea
          rows={4}
          value={systemDraft}
          onChange={(e) => setSystemDraft(e.target.value)}
          onBlur={() => {
            if (systemDraft !== session.systemPrompt) {
              void onUpdateSession({ systemPrompt: systemDraft });
            }
          }}
          placeholder="Optional system instructions for this conversation..."
          className="w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
        />
      </div>

      {/* Sampling Controls */}
      <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
        <div className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Sampling & Limits
        </div>

        <label className="block space-y-1">
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Temperature</span>
            <span className="font-mono text-[var(--text-primary)]">
              {params.temperature.toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={params.temperature}
            onChange={(e) => patchParam('temperature', Number(e.target.value))}
            className="w-full accent-[var(--accent)]"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Top P</span>
            <span className="font-mono text-[var(--text-primary)]">
              {params.topP.toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={params.topP}
            onChange={(e) => patchParam('topP', Number(e.target.value))}
            className="w-full accent-[var(--accent)]"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">Top K</span>
            <input
              type="number"
              min={1}
              max={200}
              value={params.topK}
              onChange={(e) => patchParam('topK', Number(e.target.value) || 40)}
              className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">Repeat Penalty</span>
            <input
              type="number"
              min={1}
              max={2}
              step={0.05}
              value={params.repeatPenalty}
              onChange={(e) => patchParam('repeatPenalty', Number(e.target.value) || 1.1)}
              className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
        </div>

        {/* Context Length */}
        <div className="space-y-1.5">
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Context Length (num_ctx)</span>
            <span className="font-mono text-[var(--text-primary)]">
              {params.numCtx.toLocaleString()}
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {CTX_PRESETS.map((ctx) => (
              <button
                key={ctx}
                type="button"
                onClick={() => patchParam('numCtx', ctx)}
                className={cn(
                  'rounded border px-1.5 py-0.5 font-mono text-[10px]',
                  params.numCtx === ctx
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                )}
              >
                {ctx / 1024}K
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">Max Tokens</span>
            <input
              type="number"
              min={1}
              placeholder="Auto"
              value={params.maxTokens ?? ''}
              onChange={(e) =>
                patchParam('maxTokens', e.target.value ? Number(e.target.value) : null)
              }
              className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">Seed</span>
            <input
              type="number"
              placeholder="Random"
              value={params.seed ?? ''}
              onChange={(e) =>
                patchParam('seed', e.target.value ? Number(e.target.value) : null)
              }
              className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] text-[var(--text-secondary)]">
            Ollama Keep Alive
          </span>
          <select
            value={params.keepAlive}
            onChange={(e) => patchParam('keepAlive', e.target.value)}
            className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="5m">5m (default)</option>
            <option value="15m">15m</option>
            <option value="1h">1h</option>
            <option value="-1">Keep loaded (-1)</option>
            <option value="0">Unload immediately (0)</option>
          </select>
        </label>

        <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2">
          <span className="text-[var(--text-primary)]">Structured JSON Mode</span>
          <input
            type="checkbox"
            checked={params.jsonMode}
            onChange={(e) => patchParam('jsonMode', e.target.checked)}
            className="accent-[var(--accent)]"
          />
        </label>
      </div>

      {/* Export Actions */}
      <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
        <div className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Export Conversation
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => void handleExport('markdown')}
            className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)]"
          >
            <Download className="h-3 w-3" />
            Markdown
          </button>
          <button
            type="button"
            onClick={() => void handleExport('json')}
            className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)]"
          >
            <Download className="h-3 w-3" />
            JSON
          </button>
        </div>
      </div>
    </div>
  );
}
