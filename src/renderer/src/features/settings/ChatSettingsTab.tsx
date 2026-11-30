import { MessageSquare } from 'lucide-react';
import { SYSTEM_PROMPT_PRESETS } from '@shared/types/chat';
import { useAppStore } from '@renderer/store/useAppStore';

export function ChatSettingsTab() {
  const appSettings = useAppStore((s) => s.appSettings);
  const setAppSettings = useAppStore((s) => s.setAppSettings);
  const chat = appSettings.chat;

  const updateChat = async (patch: Partial<typeof chat>) => {
    const saved = await window.ollamaStudio.saveAppSettings({ chat: patch });
    setAppSettings(saved);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <MessageSquare className="h-4 w-4 text-[var(--accent)]" />
            Chat Playground Behavior
          </h3>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Configure default system instructions, keyboard send behavior, reasoning display,
            and message telemetry for Chat Playground.
          </p>
        </div>

        {/* Default System Prompt */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              Default System Prompt for New Chats
            </label>
            <select
              defaultValue=""
              onChange={(e) => {
                const preset = SYSTEM_PROMPT_PRESETS.find((p) => p.id === e.target.value);
                if (preset) {
                  void updateChat({ defaultSystemPrompt: preset.prompt });
                }
              }}
              className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] focus:outline-none"
            >
              <option value="" disabled>
                Load preset...
              </option>
              {SYSTEM_PROMPT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <textarea
            rows={4}
            value={chat.defaultSystemPrompt}
            onChange={(e) => void updateChat({ defaultSystemPrompt: e.target.value })}
            placeholder="Optional default system instructions applied to every new chat session..."
            className="w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        {/* Keyboard & Display Toggles */}
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Send Messages with <kbd className="rounded bg-[var(--bg-panel)] px-1 font-mono text-[10px]">Enter</kbd>
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                When enabled, Enter sends and Shift+Enter inserts a newline. When disabled,
                Ctrl+Enter sends and Enter inserts a newline.
              </div>
            </div>
            <input
              type="checkbox"
              checked={chat.enterToSend}
              onChange={(e) => void updateChat({ enterToSend: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Expand Thinking / Reasoning Blocks by Default
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Automatically show <code className="font-mono">&lt;think&gt;</code> chains
                for reasoning models instead of collapsing them after generation
              </div>
            </div>
            <input
              type="checkbox"
              checked={chat.expandThinkingByDefault}
              onChange={(e) =>
                void updateChat({ expandThinkingByDefault: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Show Token &amp; Speed Telemetry on Assistant Messages
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Display tok/s, TTFT, prompt/completion token counts, and total latency below
                each reply
              </div>
            </div>
            <input
              type="checkbox"
              checked={chat.showMessageMetrics}
              onChange={(e) =>
                void updateChat({ showMessageMetrics: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
