import { Sliders } from 'lucide-react';
import { DEFAULT_APP_SETTINGS } from '@shared/types/settings';
import { cn } from '@renderer/lib/cn';
import { useAppStore } from '@renderer/store/useAppStore';

const CTX_PRESETS = [4096, 8192, 16384, 32768, 65536, 131072, 262144];

export function ModelDefaultsTab() {
  const appSettings = useAppStore((s) => s.appSettings);
  const setAppSettings = useAppStore((s) => s.setAppSettings);
  const defaults = appSettings.modelDefaults;

  const updateDefaults = async (patch: Partial<typeof defaults>) => {
    const saved = await window.ollamaStudio.saveAppSettings({ modelDefaults: patch });
    setAppSettings(saved);
  };

  const sliderIndex = (() => {
    const idx = CTX_PRESETS.findIndex((p) => p >= defaults.numCtx);
    return idx === -1 ? CTX_PRESETS.length - 1 : idx;
  })();

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <Sliders className="h-4 w-4 text-[var(--accent)]" />
              Model Inference Defaults
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Default sampling, context window, and keep-alive parameters applied
              automatically to newly created chat sessions.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void updateDefaults({ ...DEFAULT_APP_SETTINGS.modelDefaults })}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
          >
            Restore Defaults
          </button>
        </div>

        {/* Context Length Slider + Presets */}
        <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--text-primary)]">
              Default Context Length (<code className="font-mono">num_ctx</code>)
            </span>
            <input
              type="number"
              min={512}
              step={1024}
              value={defaults.numCtx}
              onChange={(e) =>
                void updateDefaults({
                  numCtx: Math.max(512, Number(e.target.value) || 4096)
                })
              }
              className="w-28 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 text-right font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <input
            type="range"
            min={0}
            max={CTX_PRESETS.length - 1}
            step={1}
            value={sliderIndex}
            onChange={(e) => {
              const preset = CTX_PRESETS[Number(e.target.value)] ?? 8192;
              void updateDefaults({ numCtx: preset });
            }}
            className="w-full accent-[var(--accent)]"
          />
          <div className="flex flex-wrap gap-1.5">
            {CTX_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => void updateDefaults({ numCtx: preset })}
                className={cn(
                  'rounded border px-2 py-0.5 font-mono text-[11px] transition-colors',
                  defaults.numCtx === preset
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {preset / 1024}K
              </button>
            ))}
          </div>
        </div>

        {/* Sampling Sliders & Numeric Controls */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-[var(--text-secondary)]">Temperature</span>
              <span className="font-mono text-[var(--text-primary)]">
                {defaults.temperature.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={defaults.temperature}
              onChange={(e) =>
                void updateDefaults({ temperature: Number(e.target.value) })
              }
              className="w-full accent-[var(--accent)]"
            />
          </label>

          <label className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-[var(--text-secondary)]">Top P</span>
              <span className="font-mono text-[var(--text-primary)]">
                {defaults.topP.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={defaults.topP}
              onChange={(e) => void updateDefaults({ topP: Number(e.target.value) })}
              className="w-full accent-[var(--accent)]"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Top K</span>
            <input
              type="number"
              min={1}
              max={200}
              value={defaults.topK}
              onChange={(e) =>
                void updateDefaults({ topK: Math.max(1, Number(e.target.value) || 40) })
              }
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">Repeat Penalty</span>
            <input
              type="number"
              min={1}
              max={2}
              step={0.05}
              value={defaults.repeatPenalty}
              onChange={(e) =>
                void updateDefaults({
                  repeatPenalty: Math.max(1, Number(e.target.value) || 1.1)
                })
              }
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">
              Max Output Tokens (blank = Unlimited)
            </span>
            <input
              type="number"
              min={1}
              placeholder="Unlimited"
              value={defaults.maxTokens ?? ''}
              onChange={(e) =>
                void updateDefaults({
                  maxTokens: e.target.value ? Number(e.target.value) : null
                })
              }
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">
              Default Keep Alive
            </span>
            <select
              value={defaults.keepAlive}
              onChange={(e) => void updateDefaults({ keepAlive: e.target.value })}
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="5m">5m (Default)</option>
              <option value="15m">15m</option>
              <option value="30m">30m</option>
              <option value="1h">1h</option>
              <option value="-1">Keep loaded indefinitely (-1)</option>
              <option value="0">Unload immediately (0)</option>
            </select>
          </label>
        </div>
      </div>
    </div>
  );
}
