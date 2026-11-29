import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Save, Sliders, Zap } from 'lucide-react';
import type { OllamaModelTuningParams } from '@shared/types/ollama';
import { cn } from '@renderer/lib/cn';

const CTX_PRESETS = [4096, 8192, 16384, 32768, 65536, 131072, 262144];

export const DEFAULT_TUNING_PARAMS: OllamaModelTuningParams = {
  numCtx: 32768,
  keepAlive: '15m',
  temperature: null,
  numGpu: null
};

export function suggestTunedModelName(baseModel: string, numCtx: number): string {
  const ctxTag =
    numCtx >= 1024 ? `${Math.round(numCtx / 1024)}k` : String(Math.round(numCtx));
  // Strip hf.co/org/ prefix & existing tag for a clean short local Ollama name
  const lastSegment = baseModel.split('/').pop() ?? baseModel;
  const withoutTag = lastSegment.split(':')[0] || 'model';
  const cleaned = withoutTag
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${cleaned}-${ctxTag}:latest`;
}

interface ModelTuningPanelProps {
  modelName: string;
  hostUrl: string;
  initialTuning?: Partial<OllamaModelTuningParams>;
  compact?: boolean;
  onTuningChange?: (tuning: OllamaModelTuningParams) => void;
  onReloaded?: () => void;
  onAliasCreated?: (newModelName: string) => void;
}

export function ModelTuningPanel({
  modelName,
  hostUrl,
  initialTuning,
  compact = false,
  onTuningChange,
  onReloaded,
  onAliasCreated
}: ModelTuningPanelProps) {
  const [numCtx, setNumCtx] = useState<number>(initialTuning?.numCtx ?? 32768);
  const [keepAlive, setKeepAlive] = useState<string>(initialTuning?.keepAlive ?? '15m');
  const [temperature, setTemperature] = useState<string>(
    initialTuning?.temperature !== undefined && initialTuning?.temperature !== null
      ? String(initialTuning.temperature)
      : ''
  );
  const [numGpu, setNumGpu] = useState<string>(
    initialTuning?.numGpu !== undefined && initialTuning?.numGpu !== null
      ? String(initialTuning.numGpu)
      : ''
  );
  const [aliasName, setAliasName] = useState<string>(() =>
    suggestTunedModelName(modelName, initialTuning?.numCtx ?? 32768)
  );
  const [aliasTouched, setAliasTouched] = useState(false);

  const [busyAction, setBusyAction] = useState<'reload' | 'alias' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (!aliasTouched) {
      setAliasName(suggestTunedModelName(modelName, numCtx));
    }
  }, [aliasTouched, modelName, numCtx]);

  const buildParams = (): OllamaModelTuningParams => ({
    numCtx: Math.max(512, Math.round(numCtx || 4096)),
    keepAlive: keepAlive || '15m',
    temperature: temperature.trim() !== '' ? Number(temperature) : null,
    numGpu: numGpu.trim() !== '' ? Number(numGpu) : null
  });

  const emitChange = (override?: Partial<OllamaModelTuningParams>) => {
    const next = { ...buildParams(), ...override };
    onTuningChange?.(next);
  };

  const handleApplyReload = async () => {
    setBusyAction('reload');
    setFeedback(null);
    const tuning = buildParams();
    try {
      await window.ollamaStudio.loadTunedModel({
        modelName,
        hostUrl,
        tuning
      });
      onTuningChange?.(tuning);
      onReloaded?.();
      setFeedback({
        kind: 'ok',
        text: `Reloaded "${modelName}" with ${tuning.numCtx.toLocaleString()} context window.`
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to reload model'
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveAlias = async () => {
    const cleanName = aliasName.trim();
    if (!cleanName) return;
    setBusyAction('alias');
    setFeedback(null);
    const tuning = buildParams();
    try {
      const res = await window.ollamaStudio.createTunedModel({
        baseModel: modelName,
        newModelName: cleanName,
        hostUrl,
        tuning
      });
      // Also warm-load the newly created tuned alias so it is ready immediately
      await window.ollamaStudio.loadTunedModel({
        modelName: res.modelName,
        hostUrl,
        tuning
      });
      onTuningChange?.(tuning);
      onReloaded?.();
      onAliasCreated?.(res.modelName);
      setFeedback({
        kind: 'ok',
        text: `Created zero-copy tuned model "${res.modelName}" (${tuning.numCtx.toLocaleString()} ctx). External harnesses like OpenCode will now use this context size automatically.`
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to create tuned model'
      });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className={cn(
        'space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]',
        compact ? 'p-2.5 text-[11px]' : 'p-3.5 text-xs'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
          <Sliders className="h-3.5 w-3.5 text-[var(--accent)]" />
          Runtime Model Tuning
        </span>
        <span className="font-mono text-[10px] text-[var(--text-muted)]">
          {numCtx.toLocaleString()} ctx
        </span>
      </div>

      {/* Context Length Slider + Presets + Custom Input */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[var(--text-secondary)]">Context Length (num_ctx)</span>
          <input
            type="number"
            min={512}
            step={1024}
            value={numCtx}
            onChange={(e) => {
              const val = Math.max(512, Number(e.target.value) || 4096);
              setNumCtx(val);
              emitChange({ numCtx: val });
            }}
            className="w-24 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 text-right font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>
        <input
          type="range"
          min={0}
          max={CTX_PRESETS.length - 1}
          step={1}
          value={Math.max(
            0,
            CTX_PRESETS.findIndex((preset) => preset >= numCtx)
          )}
          onChange={(e) => {
            const preset = CTX_PRESETS[Number(e.target.value)] ?? 32768;
            setNumCtx(preset);
            emitChange({ numCtx: preset });
          }}
          className="w-full accent-[var(--accent)]"
        />
        <div className="flex flex-wrap gap-1">
          {CTX_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setNumCtx(preset);
                emitChange({ numCtx: preset });
              }}
              className={cn(
                'rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors',
                numCtx === preset
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              {preset / 1024}K
            </button>
          ))}
        </div>
      </div>

      {/* Keep Alive, Temperature, GPU Layers */}
      <div className="grid grid-cols-3 gap-2">
        <label className="space-y-1">
          <span className="block text-[10px] text-[var(--text-muted)]">Keep Alive</span>
          <select
            value={keepAlive}
            onChange={(e) => {
              setKeepAlive(e.target.value);
              emitChange({ keepAlive: e.target.value });
            }}
            className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-1 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="5m">5m</option>
            <option value="15m">15m</option>
            <option value="1h">1h</option>
            <option value="-1">Always (-1)</option>
          </select>
        </label>

        <label className="space-y-1">
          <span className="block text-[10px] text-[var(--text-muted)]">Temperature</span>
          <input
            type="number"
            min={0}
            max={2}
            step={0.05}
            placeholder="Default"
            value={temperature}
            onChange={(e) => {
              setTemperature(e.target.value);
              emitChange({
                temperature: e.target.value.trim() !== '' ? Number(e.target.value) : null
              });
            }}
            className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-1 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </label>

        <label className="space-y-1">
          <span className="block text-[10px] text-[var(--text-muted)]">GPU Layers</span>
          <input
            type="number"
            min={0}
            max={999}
            placeholder="Auto"
            value={numGpu}
            onChange={(e) => {
              setNumGpu(e.target.value);
              emitChange({
                numGpu: e.target.value.trim() !== '' ? Number(e.target.value) : null
              });
            }}
            className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-1 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </label>
      </div>

      {/* Action 1: Instant Reload in Memory */}
      <button
        type="button"
        disabled={busyAction !== null}
        onClick={() => void handleApplyReload()}
        className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
      >
        {busyAction === 'reload' ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Zap className="h-3.5 w-3.5" />
        )}
        {busyAction === 'reload' ? 'Reloading in Ollama...' : 'Apply & Reload in Memory'}
      </button>

      {/* Action 2: Save Permanent Zero-Copy Alias (crucial for OpenCode / OpenAI-compat harnesses!) */}
      <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
        <div className="text-[10px] leading-snug text-[var(--text-muted)]">
          <strong className="text-[var(--text-secondary)]">
            Persist for OpenCode / external harnesses (0 extra disk space):
          </strong>{' '}
          Saves a lightweight Ollama model alias with this context length baked in as its
          default.
        </div>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={aliasName}
            onChange={(e) => {
              setAliasTouched(true);
              setAliasName(e.target.value);
            }}
            placeholder="tuned-model:latest"
            className="min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="button"
            disabled={busyAction !== null || !aliasName.trim()}
            onClick={() => void handleSaveAlias()}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-40"
          >
            {busyAction === 'alias' ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Save className="h-3 w-3" />
            )}
            Save Alias
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={cn(
            'flex items-start gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px]',
            feedback.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
              : 'border-red-500/30 bg-red-500/10 text-red-400'
          )}
        >
          {feedback.kind === 'ok' && (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
