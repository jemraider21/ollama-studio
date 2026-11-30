import { useState } from 'react';
import { RotateCcw, Sliders } from 'lucide-react';
import type { NavigationTab } from '@shared/types/ipc';
import { useAppStore } from '@renderer/store/useAppStore';

export function GeneralSettingsTab() {
  const appSettings = useAppStore((s) => s.appSettings);
  const setAppSettings = useAppStore((s) => s.setAppSettings);
  const general = appSettings.general;
  const [notice, setNotice] = useState<string | null>(null);

  const updateGeneral = async (patch: Partial<typeof general>) => {
    const saved = await window.ollamaStudio.saveAppSettings({ general: patch });
    setAppSettings(saved);
  };

  const handleResetAll = async () => {
    const confirmed = window.confirm(
      'Reset all Appearance, General, and Ollama Engine settings back to defaults? (Your installed models, API keys, chats, and projects are not affected.)'
    );
    if (!confirmed) return;
    const reset = await window.ollamaStudio.resetAppSettings();
    setAppSettings(reset);
    setNotice('All application settings restored to defaults.');
    setTimeout(() => setNotice(null), 3000);
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          {notice}
        </div>
      )}

      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <Sliders className="h-4 w-4 text-[var(--accent)]" />
            Application Behavior &amp; Startup
          </h3>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Configure startup defaults, background services, and safety prompts.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">
              Default Startup Workspace
            </span>
            <select
              value={general.defaultLandingTab}
              onChange={(e) =>
                void updateGeneral({
                  defaultLandingTab: e.target.value as Exclude<NavigationTab, 'settings'>
                })
              }
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="library">My Models</option>
              <option value="discover">Discover</option>
              <option value="chat">Chat Playground</option>
              <option value="harnesses">Projects &amp; Harnesses</option>
              <option value="server">Server &amp; Proxy</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">
              Loaded Model &amp; Telemetry Refresh Interval
            </span>
            <select
              value={general.pollIntervalSec}
              onChange={(e) =>
                void updateGeneral({ pollIntervalSec: Number(e.target.value) })
              }
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value={5}>Every 5 seconds</option>
              <option value={10}>Every 10 seconds (Default)</option>
              <option value={15}>Every 15 seconds</option>
              <option value={30}>Every 30 seconds</option>
            </select>
          </label>
        </div>

        <div className="space-y-2">
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Auto-Start Inspecting HTTP Proxy on Launch
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Automatically begins listening on your configured proxy port when Ollama
                Studio opens
              </div>
            </div>
            <input
              type="checkbox"
              checked={general.autoStartProxy}
              onChange={(e) =>
                void updateGeneral({ autoStartProxy: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Auto-Tail Host <code className="font-mono">ollama.service</code> Logs on
                Launch
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Streams raw host systemd Ollama runner output straight into Developer Logs
              </div>
            </div>
            <input
              type="checkbox"
              checked={general.autoTailSystemOllama}
              onChange={(e) =>
                void updateGeneral({ autoTailSystemOllama: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Confirm Before Deleting Installed Models
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Show a confirmation dialog before permanently removing models from Ollama
              </div>
            </div>
            <input
              type="checkbox"
              checked={general.confirmBeforeModelDelete}
              onChange={(e) =>
                void updateGeneral({ confirmBeforeModelDelete: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
          <div className="text-xs text-[var(--text-muted)]">
            Restore default theme, typography, nav position, and engine flags.
          </div>
          <button
            type="button"
            onClick={() => void handleResetAll()}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset All Settings
          </button>
        </div>
      </div>
    </div>
  );
}
