import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Copy,
  Download,
  Gamepad2,
  Monitor,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Upload,
  Zap
} from 'lucide-react';
import type { NavigationTab } from '@shared/types/ipc';
import type { ProfileImportSummary } from '@shared/types/settings';
import { useAppStore } from '@renderer/store/useAppStore';

export function GeneralSettingsTab() {
  const queryClient = useQueryClient();
  const appSettings = useAppStore((s) => s.appSettings);
  const setAppSettings = useAppStore((s) => s.setAppSettings);
  const general = appSettings.general;
  const desktop = appSettings.desktop;

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showImportDrawer, setShowImportDrawer] = useState(false);
  const [importDraft, setImportDraft] = useState('');
  const [importSummary, setImportSummary] = useState<ProfileImportSummary | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateGeneral = async (patch: Partial<typeof general>) => {
    const saved = await window.ollamaStudio.saveAppSettings({ general: patch });
    setAppSettings(saved);
  };

  const updateDesktop = async (patch: Partial<typeof desktop>) => {
    const saved = await window.ollamaStudio.saveAppSettings({ desktop: patch });
    setAppSettings(saved);
  };

  const handleResetAll = async () => {
    const confirmed = window.confirm(
      'Reset all Appearance, General, Desktop Automation, and Ollama Engine settings back to defaults? (Your installed models, API keys, chats, and projects are not affected.)'
    );
    if (!confirmed) return;
    const reset = await window.ollamaStudio.resetAppSettings();
    setAppSettings(reset);
    setNotice('All application settings restored to defaults.');
    setTimeout(() => setNotice(null), 3500);
  };

  const handleCopyProfileJson = async () => {
    setError(null);
    try {
      const json = await window.ollamaStudio.exportSettingsProfile();
      await window.ollamaStudio.writeClipboardText(json);
      setNotice('Copied sanitized Settings Profile JSON to clipboard (encrypted secrets excluded).');
      setTimeout(() => setNotice(null), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export profile');
    }
  };

  const handleDownloadProfileFile = async () => {
    setError(null);
    try {
      const json = await window.ollamaStudio.exportSettingsProfile();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ollama-studio-profile-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Downloaded Settings Profile backup file (encrypted secrets excluded).');
      setTimeout(() => setNotice(null), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export profile');
    }
  };

  const runProfileImport = async (rawJson: string) => {
    setError(null);
    setImportSummary(null);
    try {
      const summary = await window.ollamaStudio.importSettingsProfile(rawJson);
      setImportSummary(summary);
      setImportDraft('');
      setShowImportDrawer(false);
      const refreshed = await window.ollamaStudio.getAppSettings();
      setAppSettings(refreshed);
      void queryClient.invalidateQueries({ queryKey: ['hosts'] });
      void queryClient.invalidateQueries({ queryKey: ['mcp-servers'] });
      void queryClient.invalidateQueries({ queryKey: ['agent-skills'] });
      void queryClient.invalidateQueries({ queryKey: ['harnesses'] });
      void queryClient.invalidateQueries({ queryKey: ['daemon-state'] });
      setNotice('Settings Profile restored successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import profile JSON');
    }
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
          {error}
        </div>
      )}

      {/* 1. Application Behavior & Startup */}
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
              Loaded Model &amp; Status Refresh Interval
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

      {/* 2. Linux Desktop Integration: System Tray & Quick-Chat */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <Monitor className="h-4 w-4 text-[var(--accent)]" />
              System Tray, Quick-Chat Overlay &amp; Shortcuts
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Keep Ollama Studio running in your Linux desktop tray and summon Quick-Chat or the
              Command Palette (<code className="font-mono">Ctrl+K</code>) instantly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void window.ollamaStudio.toggleQuickChatWindow()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-soft)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent)] hover:opacity-90"
          >
            <Zap className="h-3.5 w-3.5" />
            Launch Quick-Chat
          </button>
        </div>

        <div className="space-y-2">
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Show System Tray Icon
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Provides quick menu access to Open Studio, Quick-Chat, Unload All Models, and
                Managed Daemon controls (applies on next launch)
              </div>
            </div>
            <input
              type="checkbox"
              checked={desktop.enableTrayIcon}
              onChange={(e) => void updateDesktop({ enableTrayIcon: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Minimize to Tray on Window Close
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Clicking the window close button hides Ollama Studio to the tray so proxy and
                background models stay alive (use Tray → Quit to exit)
              </div>
            </div>
            <input
              type="checkbox"
              checked={desktop.minimizeToTrayOnClose}
              onChange={(e) => void updateDesktop({ minimizeToTrayOnClose: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">
                Quick-Chat Shortcut Label
              </span>
              <input
                type="text"
                value={desktop.quickChatHotkey}
                onChange={(e) => void updateDesktop({ quickChatHotkey: e.target.value })}
                placeholder="Alt+Space"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">
                Live GPU Telemetry Sample Interval
              </span>
              <select
                value={desktop.telemetryPollIntervalSec}
                onChange={(e) =>
                  void updateDesktop({ telemetryPollIntervalSec: Number(e.target.value) })
                }
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value={2}>Every 2 seconds</option>
                <option value={3}>Every 3 seconds (Default)</option>
                <option value={5}>Every 5 seconds</option>
                <option value={10}>Every 10 seconds</option>
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* 3. Live GPU Telemetry & Smart GPU Idle / Game-Mode Auto-Unload */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <Gamepad2 className="h-4 w-4 text-[var(--accent)]" />
            Live Hardware Telemetry &amp; Smart VRAM Auto-Unload
          </h3>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Stream live GPU utilization, VRAM, temperature, and wattage sparklines, and
            automatically free VRAM when your desktop goes idle or launches Linux Game-Mode.
          </p>
        </div>

        <div className="space-y-2">
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <Activity className="h-3.5 w-3.5 text-[var(--accent)]" />
              <div>
                <div className="font-medium text-[var(--text-primary)]">
                  Enable Live GPU Telemetry &amp; Sparklines
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  Polls NVIDIA (`nvidia-smi`) or AMD/Intel Linux DRM sensors in Server &amp; Proxy
                  and the status bar
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={desktop.telemetryEnabled}
              onChange={(e) => void updateDesktop({ telemetryEnabled: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Game-Mode Auto-Unload (Free VRAM for Games)
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Automatically ejects loaded Ollama models when Linux <code className="font-mono">gamemoded</code> or{' '}
                <code className="font-mono">gamescope</code> / Proton becomes active
              </div>
            </div>
            <input
              type="checkbox"
              checked={desktop.gameModeAutoUnloadEnabled}
              onChange={(e) =>
                void updateDesktop({ gameModeAutoUnloadEnabled: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={desktop.idleAutoUnloadEnabled}
                onChange={(e) =>
                  void updateDesktop({ idleAutoUnloadEnabled: e.target.checked })
                }
                className="accent-[var(--accent)]"
              />
              <div>
                <div className="font-medium text-[var(--text-primary)]">
                  Desktop Idle Auto-Unload
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  Eject loaded models after sustained Linux desktop inactivity
                </div>
              </div>
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-muted)]">After</span>
              <input
                type="number"
                min={1}
                max={240}
                value={desktop.idleAutoUnloadMinutes}
                onChange={(e) =>
                  void updateDesktop({
                    idleAutoUnloadMinutes: Math.max(1, Math.min(240, Number(e.target.value) || 15))
                  })
                }
                className="w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-right font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
              <span className="text-[11px] text-[var(--text-muted)]">min</span>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Settings Profile Export / Import */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Settings Profile Backup &amp; Restore
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Export or restore your themes, model defaults, MCP servers, Agent Skills, custom
              harnesses, hosts, daemon, and proxy settings as portable JSON. Encrypted secrets and
              API tokens are never exported.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyProfileJson()}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy JSON
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadProfileFile()}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3.5 w-3.5" />
              Download .json
            </button>
            <button
              type="button"
              onClick={() => setShowImportDrawer((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent)] hover:opacity-90"
            >
              <Upload className="h-3.5 w-3.5" />
              Import Profile
            </button>
          </div>
        </div>

        {showImportDrawer && (
          <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-primary)]">
                Paste Profile JSON or Choose a Backup File
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => setImportDraft(String(reader.result ?? ''));
                  reader.readAsText(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Load .json File
              </button>
            </div>
            <textarea
              rows={5}
              value={importDraft}
              onChange={(e) => setImportDraft(e.target.value)}
              placeholder='{"schemaVersion": 1, "settings": { ... }}'
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImportDrawer(false)}
                className="rounded-md px-3 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!importDraft.trim()}
                onClick={() => void runProfileImport(importDraft)}
                className="rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
              >
                Restore Profile
              </button>
            </div>
          </div>
        )}

        {importSummary && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-300">
            Restored profile v{importSummary.schemaVersion}: {importSummary.hostsImported} host(s),{' '}
            {importSummary.mcpServersImported} MCP server(s), {importSummary.skillsImported}{' '}
            skill(s), {importSummary.customHarnessesImported} custom harness(es)
            {importSummary.daemonRestored ? ', daemon config' : ''}
            {importSummary.proxyRestored ? ', proxy config' : ''}.
          </div>
        )}

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
          <div className="text-xs text-[var(--text-muted)]">
            Restore default theme, typography, nav position, automation rules, and engine flags.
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
