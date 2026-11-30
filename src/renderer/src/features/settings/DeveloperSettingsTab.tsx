import { Bug, Radio, Terminal } from 'lucide-react';
import { useAppStore } from '@renderer/store/useAppStore';

export function DeveloperSettingsTab() {
  const appSettings = useAppStore((s) => s.appSettings);
  const setAppSettings = useAppStore((s) => s.setAppSettings);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setServerSubTab = useAppStore((s) => s.setServerSubTab);
  const dev = appSettings.developer;

  const updateDev = async (patch: Partial<typeof dev>) => {
    const saved = await window.ollamaStudio.saveAppSettings({ developer: patch });
    setAppSettings(saved);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <Bug className="h-4 w-4 text-[var(--accent)]" />
              Developer Logs &amp; Inspecting Proxy Defaults
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Control debug verbosity, inline JSON payload inspection, proxy auto-start, and
              host Ollama daemon logging.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setActiveTab('server');
                setServerSubTab('activity');
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Terminal className="h-3.5 w-3.5 text-[var(--accent)]" />
              Open Developer Logs →
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('server');
                setServerSubTab('traffic');
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Radio className="h-3.5 w-3.5 text-[var(--accent)]" />
              Open Proxy →
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Show <code className="font-mono">[DEBUG]</code> Entries by Default
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Include full HTTP request JSON, Ollama load payloads, and harness launch
                specs in the Developer Log console
              </div>
            </div>
            <input
              type="checkbox"
              checked={dev.showDebugLogsByDefault}
              onChange={(e) =>
                void updateDev({ showDebugLogsByDefault: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Expand Inline Request/Response JSON Payloads by Default
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Automatically expands formatted JSON bodies inside the log stream (LM
                Studio verbose log style)
              </div>
            </div>
            <input
              type="checkbox"
              checked={dev.expandJsonPayloadsByDefault}
              onChange={(e) =>
                void updateDev({ expandJsonPayloadsByDefault: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Auto-Start Inspecting HTTP Proxy on Launch
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Immediately listens on your configured proxy port so external tools &amp;
                agent harnesses are logged from startup
              </div>
            </div>
            <input
              type="checkbox"
              checked={dev.autoStartProxyOnLaunch}
              onChange={(e) =>
                void updateDev({ autoStartProxyOnLaunch: e.target.checked })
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
              checked={dev.autoTailSystemOllamaOnLaunch}
              onChange={(e) =>
                void updateDev({ autoTailSystemOllamaOnLaunch: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Enable <code className="font-mono">OLLAMA_DEBUG=1</code> for Studio-Managed
                Ollama
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Passes verbose debug logging flag when launching managed{' '}
                <code className="font-mono">ollama serve</code>
              </div>
            </div>
            <input
              type="checkbox"
              checked={dev.enableOllamaDebugLogs}
              onChange={(e) =>
                void updateDev({ enableOllamaDebugLogs: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
