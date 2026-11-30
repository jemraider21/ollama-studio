import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Compass,
  Cpu,
  Download,
  HardDrive,
  MessageSquare,
  Palette,
  Play,
  Plug,
  Power,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Zap
} from 'lucide-react';
import type { ChatSessionSummary } from '@shared/types/chat';
import type { ProjectWorkspace } from '@shared/types/harnesses';
import type { NavigationTab } from '@shared/types/ipc';
import type {
  InstalledOllamaModel,
  OllamaHostProfile,
  RunningOllamaModel
} from '@shared/types/ollama';
import type { OllamaDaemonState, ProxyStatus } from '@shared/types/server';
import { BUILTIN_THEME_PRESETS } from '@shared/types/settings';
import { cn } from '@renderer/lib/cn';
import { useAppStore, type SettingsSubTab } from '@renderer/store/useAppStore';

export interface PaletteCommand {
  id: string;
  category: 'Actions' | 'Models' | 'Navigation' | 'Chats' | 'Projects' | 'Themes';
  title: string;
  subtitle?: string;
  keywords?: string;
  badge?: string;
  icon: React.ReactNode;
  run: () => void | Promise<void>;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  activeHost?: OllamaHostProfile;
  installedModels: InstalledOllamaModel[];
  runningModels: RunningOllamaModel[];
  chatSessions: ChatSessionSummary[];
  projects: ProjectWorkspace[];
  proxyStatus: ProxyStatus | null;
  daemonState?: OllamaDaemonState;
  onNewChat: () => Promise<void>;
  onLoadModel: (modelName: string) => Promise<void>;
  onUnloadModel: (modelName: string) => Promise<void>;
  onUnloadAllModels: () => Promise<void>;
  onToggleProxy: () => Promise<void>;
  onToggleDaemon: () => Promise<void>;
  onRefreshAll: () => void;
  onOpenQuickChat: () => void;
}

export function CommandPalette({
  open,
  onClose,
  activeHost,
  installedModels,
  runningModels,
  chatSessions,
  projects,
  proxyStatus,
  daemonState,
  onNewChat,
  onLoadModel,
  onUnloadModel,
  onUnloadAllModels,
  onToggleProxy,
  onToggleDaemon,
  onRefreshAll,
  onOpenQuickChat
}: CommandPaletteProps) {
  const activeHostId = useAppStore((s) => s.activeHostId);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setSettingsSubTab = useAppStore((s) => s.setSettingsSubTab);
  const setActiveChatSessionId = useAppStore((s) => s.setActiveChatSessionId);
  const setActiveProjectId = useAppStore((s) => s.setActiveProjectId);
  const setSelectedModel = useAppStore((s) => s.setSelectedModel);
  const appSettings = useAppStore((s) => s.appSettings);
  const setAppSettings = useAppStore((s) => s.setAppSettings);

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const runningSet = useMemo(
    () => new Set(runningModels.map((m) => m.name)),
    [runningModels]
  );

  const commands = useMemo<PaletteCommand[]>(() => {
    const navGo = (tab: NavigationTab, settingsSub?: SettingsSubTab) => () => {
      setActiveTab(tab);
      if (settingsSub) setSettingsSubTab(settingsSub);
    };

    const list: PaletteCommand[] = [
      {
        id: 'act-quick-chat',
        category: 'Actions',
        title: 'Open Quick-Chat Overlay',
        subtitle: 'Floating mini-chat with your loaded model',
        keywords: 'spotlight raycast popup mini chat',
        badge: appSettings.desktop.quickChatHotkey,
        icon: <Zap className="h-3.5 w-3.5 text-[var(--accent)]" />,
        run: () => onOpenQuickChat()
      },
      {
        id: 'act-new-chat',
        category: 'Actions',
        title: 'New Chat Session',
        subtitle: 'Start a fresh Chat Playground conversation',
        keywords: 'conversation prompt',
        icon: <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" />,
        run: async () => {
          setActiveTab('chat');
          await onNewChat();
        }
      },
      {
        id: 'act-unload-all',
        category: 'Actions',
        title: 'Unload All Loaded Models (Free VRAM)',
        subtitle:
          runningModels.length > 0
            ? `Eject ${runningModels.length} loaded model(s) from memory`
            : 'No models currently loaded',
        keywords: 'eject vram memory free gpu',
        icon: <Power className="h-3.5 w-3.5 text-red-400" />,
        run: () => onUnloadAllModels()
      },
      {
        id: 'act-toggle-proxy',
        category: 'Actions',
        title: proxyStatus?.running
          ? 'Stop Inspecting HTTP Proxy'
          : 'Start Inspecting HTTP Proxy',
        subtitle: proxyStatus?.running
          ? `Listening on ${proxyStatus.listenUrl}`
          : 'Capture Ollama & OpenAI-compatible traffic',
        keywords: 'proxy traffic http server',
        icon: <Radio className="h-3.5 w-3.5 text-[var(--accent)]" />,
        run: () => onToggleProxy()
      },
      {
        id: 'act-toggle-daemon',
        category: 'Actions',
        title: daemonState?.managedByStudio
          ? 'Stop Studio-Managed Ollama Daemon'
          : 'Start Studio-Managed Ollama Daemon',
        subtitle: daemonState?.managedByStudio
          ? `Running on ${daemonState.config.hostBind}`
          : 'Launch managed Ollama server',
        keywords: 'ollama serve daemon start stop',
        icon: <Cpu className="h-3.5 w-3.5 text-emerald-400" />,
        run: () => onToggleDaemon()
      },
      {
        id: 'act-refresh',
        category: 'Actions',
        title: 'Refresh Models, Hardware & Host Status',
        keywords: 'reload sync ping',
        icon: <RefreshCw className="h-3.5 w-3.5 text-[var(--text-secondary)]" />,
        run: () => onRefreshAll()
      },
      {
        id: 'act-export-profile',
        category: 'Actions',
        title: 'Copy Settings Profile Backup (JSON)',
        subtitle: 'Export themes, hosts, MCPs, skills & defaults (secrets excluded)',
        keywords: 'backup export profile json settings',
        icon: <Download className="h-3.5 w-3.5 text-[var(--text-secondary)]" />,
        run: async () => {
          const json = await window.ollamaStudio.exportSettingsProfile();
          await window.ollamaStudio.writeClipboardText(json);
        }
      },
      // Navigation
      {
        id: 'nav-discover',
        category: 'Navigation',
        title: 'Go to Discover',
        subtitle: 'Search & pull Ollama Library and Hugging Face models',
        icon: <Compass className="h-3.5 w-3.5" />,
        run: navGo('discover')
      },
      {
        id: 'nav-library',
        category: 'Navigation',
        title: 'Go to My Models',
        subtitle: 'Grouped model library, capability filters & memory fit',
        icon: <HardDrive className="h-3.5 w-3.5" />,
        run: navGo('library')
      },
      {
        id: 'nav-chat',
        category: 'Navigation',
        title: 'Go to Chat Playground',
        icon: <MessageSquare className="h-3.5 w-3.5" />,
        run: navGo('chat')
      },
      {
        id: 'nav-harnesses',
        category: 'Navigation',
        title: 'Go to Projects & Harnesses',
        subtitle: 'OpenCode, Claude Code, Codex, Hermes, Goose & PTY panes',
        icon: <Bot className="h-3.5 w-3.5" />,
        run: navGo('harnesses')
      },
      {
        id: 'nav-server',
        category: 'Navigation',
        title: 'Go to Server & Proxy (Live GPU Telemetry)',
        icon: <Radio className="h-3.5 w-3.5" />,
        run: navGo('server')
      },
      {
        id: 'nav-settings-mcp',
        category: 'Navigation',
        title: 'Settings → MCP Servers',
        icon: <Plug className="h-3.5 w-3.5" />,
        run: navGo('settings', 'mcp')
      },
      {
        id: 'nav-settings-skills',
        category: 'Navigation',
        title: 'Settings → Agent Skills',
        icon: <Sparkles className="h-3.5 w-3.5" />,
        run: navGo('settings', 'skills')
      },
      {
        id: 'nav-settings-general',
        category: 'Navigation',
        title: 'Settings → General, Tray, Auto-Unload & Profile Backup',
        icon: <Settings className="h-3.5 w-3.5" />,
        run: navGo('settings', 'general')
      }
    ];

    // Installed Models (Load/Unload + Select)
    for (const model of installedModels) {
      const isLoaded = runningSet.has(model.name);
      list.push({
        id: `model-use-${model.name}`,
        category: 'Models',
        title: model.name,
        subtitle: `Select model${model.details.parameter_size ? ` · ${model.details.parameter_size}` : ''}${model.details.quantization_level ? ` · ${model.details.quantization_level}` : ''}`,
        keywords: `use select model ${model.details.family ?? ''} ${(model.capabilities ?? []).join(' ')}`,
        badge: isLoaded ? 'Loaded' : undefined,
        icon: <HardDrive className="h-3.5 w-3.5 text-[var(--accent)]" />,
        run: () => {
          setSelectedModel({
            id: model.name,
            providerId: `ollama-host:${activeHostId}`,
            providerName: activeHost?.name ?? activeHostId,
            providerType: 'ollama-host',
            displayName: model.name,
            isLocal: activeHost?.isLocal ?? activeHostId === 'local-default',
            capabilities: (model.capabilities ?? []).filter(
              (c): c is 'tools' | 'vision' | 'thinking' | 'embedding' =>
                c === 'tools' || c === 'vision' || c === 'thinking' || c === 'embedding'
            ),
            sizeBytes: model.size,
            hostId: activeHostId
          });
        }
      });

      list.push({
        id: `model-toggle-${model.name}`,
        category: 'Models',
        title: isLoaded ? `Unload ${model.name}` : `Load ${model.name}`,
        subtitle: isLoaded ? 'Eject from GPU/RAM memory' : 'Preload into Ollama memory',
        keywords: isLoaded ? 'eject unload stop vram' : 'load start preload vram',
        icon: isLoaded ? (
          <Power className="h-3.5 w-3.5 text-red-400" />
        ) : (
          <Play className="h-3.5 w-3.5 text-emerald-400" />
        ),
        run: () => (isLoaded ? onUnloadModel(model.name) : onLoadModel(model.name))
      });
    }

    // Recent Chats
    for (const chat of chatSessions.slice(0, 12)) {
      list.push({
        id: `chat-${chat.id}`,
        category: 'Chats',
        title: chat.title,
        subtitle: chat.modelId ? `Chat · ${chat.modelId}` : 'Chat session',
        keywords: 'chat conversation history',
        icon: <MessageSquare className="h-3.5 w-3.5 text-[var(--text-secondary)]" />,
        run: () => {
          setActiveChatSessionId(chat.id);
          setActiveTab('chat');
        }
      });
    }

    // Projects
    for (const proj of projects.slice(0, 12)) {
      list.push({
        id: `proj-${proj.id}`,
        category: 'Projects',
        title: proj.name,
        subtitle: proj.rootPath,
        keywords: `project workspace harness ${proj.kind}`,
        icon: <Bot className="h-3.5 w-3.5 text-[var(--text-secondary)]" />,
        run: () => {
          setActiveProjectId(proj.id);
          setActiveTab('harnesses');
        }
      });
    }

    // Themes
    const allThemes = [...BUILTIN_THEME_PRESETS, ...appSettings.appearance.customThemes];
    for (const theme of allThemes) {
      list.push({
        id: `theme-${theme.id}`,
        category: 'Themes',
        title: `Theme: ${theme.name}`,
        subtitle: `${theme.mode} mode${theme.id === appSettings.appearance.activeThemeId ? ' (Active)' : ''}`,
        keywords: `appearance color palette ${theme.mode}`,
        icon: <Palette className="h-3.5 w-3.5 text-[var(--accent)]" />,
        run: async () => {
          const saved = await window.ollamaStudio.saveAppSettings({
            appearance: { activeThemeId: theme.id }
          });
          setAppSettings(saved);
        }
      });
    }

    return list;
  }, [
    activeHost,
    activeHostId,
    appSettings.appearance.activeThemeId,
    appSettings.appearance.customThemes,
    appSettings.desktop.quickChatHotkey,
    chatSessions,
    daemonState?.managedByStudio,
    daemonState?.config.hostBind,
    installedModels,
    onLoadModel,
    onNewChat,
    onOpenQuickChat,
    onRefreshAll,
    onToggleDaemon,
    onToggleProxy,
    onUnloadAllModels,
    onUnloadModel,
    projects,
    proxyStatus?.listenUrl,
    proxyStatus?.running,
    runningModels.length,
    runningSet,
    setActiveChatSessionId,
    setActiveProjectId,
    setActiveTab,
    setAppSettings,
    setSelectedModel,
    setSettingsSubTab
  ]);

  const filtered = useMemo(() => {
    const tokens = query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) {
      return commands.slice(0, 30);
    }
    return commands
      .filter((cmd) => {
        const haystack = `${cmd.category} ${cmd.title} ${cmd.subtitle ?? ''} ${cmd.keywords ?? ''}`.toLowerCase();
        return tokens.every((t) => haystack.includes(t));
      })
      .slice(0, 40);
  }, [commands, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const executeSelected = async (cmd?: PaletteCommand) => {
    const target = cmd ?? filtered[selectedIndex];
    if (!target) return;
    onClose();
    await target.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[12vh] backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((i) =>
                  filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
                );
              } else if (e.key === 'Enter') {
                e.preventDefault();
                void executeSelected();
              }
            }}
            placeholder="Type a command, model name, chat, project, or theme..."
            className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              No matching commands for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const showCategoryHeader =
                idx === 0 || filtered[idx - 1].category !== cmd.category;
              const isSelected = idx === selectedIndex;
              return (
                <div key={cmd.id}>
                  {showCategoryHeader && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                      {cmd.category}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => void executeSelected(cmd)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors',
                      isSelected
                        ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="shrink-0">{cmd.icon}</span>
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--text-primary)]">
                          {cmd.title}
                        </div>
                        {cmd.subtitle && (
                          <div className="truncate text-[10px] text-[var(--text-muted)]">
                            {cmd.subtitle}
                          </div>
                        )}
                      </div>
                    </div>
                    {cmd.badge && (
                      <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                        {cmd.badge}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[10px] text-[var(--text-muted)]">
          <span>↑↓ Navigate · Enter Run · Esc Close</span>
          <span>{filtered.length} commands</span>
        </div>
      </div>
    </div>
  );
}
