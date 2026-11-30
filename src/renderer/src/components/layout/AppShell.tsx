import type { ComponentType } from 'react';
import {
  Activity,
  Bot,
  Compass,
  Download,
  HardDrive,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Zap
} from 'lucide-react';
import type { AppRuntimeInfo, NavigationTab, OllamaPingResult } from '@shared/types/ipc';
import type { HardwareInfo, OllamaHostProfile, PullJob, RunningOllamaModel } from '@shared/types/ollama';
import type { InferenceModel } from '@shared/types/providers';
import { cn } from '@renderer/lib/cn';
import { formatBytes } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';
import { PullQueuePopover } from './PullQueuePopover';
import { UnifiedModelPicker } from './UnifiedModelPicker';

interface NavItem {
  id: NavigationTab;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const PRIMARY_NAV: NavItem[] = [
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'library', label: 'My Models', icon: HardDrive },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'harnesses', label: 'Projects & Harnesses', icon: Bot },
  { id: 'server', label: 'Server & Proxy', icon: Radio }
];

interface AppShellProps {
  runtimeInfo?: AppRuntimeInfo;
  hardwareInfo?: HardwareInfo;
  pingResult?: OllamaPingResult;
  activeHost?: OllamaHostProfile;
  runningModels: RunningOllamaModel[];
  allModels: InferenceModel[];
  isLoadingModels: boolean;
  isPinging: boolean;
  pullJobs: PullJob[];
  onRefreshPing: () => void;
  onRefreshModels: () => void;
  onLoadModel: (modelName: string) => Promise<void>;
  onUnloadModel: (modelName: string) => Promise<void>;
  onOpenCommandPalette: () => void;
  onOpenQuickChat: () => void;
  leftSidebarContent: React.ReactNode;
  mainContent: React.ReactNode;
  rightSidebarContent: React.ReactNode;
}

export function AppShell({
  runtimeInfo,
  hardwareInfo,
  pingResult,
  activeHost,
  runningModels,
  allModels,
  isLoadingModels,
  isPinging,
  pullJobs,
  onRefreshPing,
  onRefreshModels,
  onLoadModel,
  onUnloadModel,
  onOpenCommandPalette,
  onOpenQuickChat,
  leftSidebarContent,
  mainContent,
  rightSidebarContent
}: AppShellProps) {
  const {
    activeTab,
    leftSidebarOpen,
    rightSidebarOpen,
    activeHostUrl,
    setActiveTab,
    setLibrarySubTab,
    setServerSubTab,
    toggleLeftSidebar,
    toggleRightSidebar
  } = useAppStore();

  const activeNavLabel =
    PRIMARY_NAV.find((item) => item.id === activeTab)?.label ?? 'Settings';

  const activePull = pullJobs.find(
    (j) => j.status === 'pulling' || j.status === 'verifying' || j.status === 'queued'
  );
  const ptySessions = useAppStore((s) => s.ptySessions);
  const proxyStatus = useAppStore((s) => s.proxyStatus);
  const trafficLogs = useAppStore((s) => s.trafficLogs);
  const telemetryState = useAppStore((s) => s.telemetryState);
  const appearance = useAppStore((s) => s.appSettings.appearance);
  const primaryGpu = telemetryState.latest?.gpus[0];
  const anyAgentNeedsAttention = ptySessions.some(
    (s) => s.status === 'running' && s.activityStatus === 'needs-attention'
  );
  const anyAgentWorking = ptySessions.some(
    (s) => s.status === 'running' && s.activityStatus === 'working'
  );

  const navPosition = appearance.navPosition;
  const isHorizontalNav = navPosition === 'top' || navPosition === 'bottom';
  const mainPaddingClass =
    appearance.uiDensity === 'compact'
      ? 'p-3'
      : appearance.uiDensity === 'spacious'
        ? 'p-7'
        : 'p-5';

  const renderNavBar = () => (
    <aside
      className={cn(
        'flex shrink-0 items-center justify-between bg-[var(--bg-rail)]',
        isHorizontalNav
          ? cn(
              'h-11 w-full flex-row px-3',
              navPosition === 'top'
                ? 'border-b border-[var(--border-subtle)]'
                : 'border-t border-[var(--border-subtle)]'
            )
          : cn(
              'w-13 flex-col py-2.5',
              navPosition === 'left'
                ? 'border-r border-[var(--border-subtle)]'
                : 'border-l border-[var(--border-subtle)]'
            )
      )}
    >
      <div
        className={cn(
          'flex items-center gap-1.5',
          isHorizontalNav ? 'flex-row' : 'flex-col'
        )}
      >
        <div
          className={cn(
            'flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-xs font-bold tracking-tight text-[var(--accent)]',
            isHorizontalNav ? 'mr-1.5' : 'mb-2'
          )}
          title="Ollama Studio"
        >
          OS
        </div>
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              title={item.label}
              className={cn(
                'relative flex items-center justify-center rounded-md transition-colors',
                isHorizontalNav ? 'h-8 gap-1.5 px-2.5 text-xs font-medium' : 'h-9 w-9',
                isActive
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              )}
            >
              <Icon className={isHorizontalNav ? 'h-4 w-4' : 'h-4.5 w-4.5'} />
              {isHorizontalNav && <span>{item.label}</span>}
              {item.id === 'library' && activePull && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
              )}
              {item.id === 'harnesses' && anyAgentNeedsAttention && (
                <span
                  title="An agent session needs your attention"
                  className="absolute top-1.5 right-1.5 h-2 w-2 animate-pulse rounded-full bg-amber-400 ring-2 ring-amber-400/40"
                />
              )}
              {item.id === 'harnesses' && !anyAgentNeedsAttention && anyAgentWorking && (
                <span
                  title="Agent session actively working"
                  className="absolute top-1.5 right-1.5 h-2 w-2 animate-pulse rounded-full bg-emerald-400"
                />
              )}
            </button>
          );
        })}
      </div>

      <div
        className={cn(
          'flex items-center gap-1.5',
          isHorizontalNav ? 'flex-row' : 'flex-col'
        )}
      >
        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          title="Settings"
          className={cn(
            'flex items-center justify-center rounded-md transition-colors',
            isHorizontalNav ? 'h-8 gap-1.5 px-2.5 text-xs font-medium' : 'h-9 w-9',
            activeTab === 'settings'
              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          )}
        >
          <Settings className={isHorizontalNav ? 'h-4 w-4' : 'h-4.5 w-4.5'} />
          {isHorizontalNav && <span>Settings</span>}
        </button>
      </div>
    </aside>
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Horizontal Nav Bar (when navPosition === 'top') */}
      {navPosition === 'top' && renderNavBar()}

      {/* Main workspace row */}
      <div className="flex min-h-0 flex-1">
        {/* Left Icon Rail (default) */}
        {navPosition === 'left' && renderNavBar()}

        {/* Collapsible Left Sidebar */}
        {leftSidebarOpen && (
          <aside className="flex w-60 max-w-[20%] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-panel)]">
            <div className="flex h-10 items-center justify-between border-b border-[var(--border-subtle)] px-3">
              <span className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                {activeNavLabel}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
              {leftSidebarContent}
            </div>
          </aside>
        )}

        {/* Center Pane */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Bar */}
          <header className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={toggleLeftSidebar}
                title="Toggle left sidebar"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
              <span title={activeNavLabel} className="truncate font-semibold text-[var(--text-primary)]">
                {activeNavLabel}
              </span>
            </div>

            <div className="flex min-w-0 max-w-[calc(100%-2.5rem)] items-center gap-2">
              <button
                type="button"
                onClick={onOpenCommandPalette}
                title="Command Palette (Ctrl+K)"
                className="hidden items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] md:inline-flex"
              >
                <Search className="h-3 w-3" />
                <span>Commands</span>
                <kbd className="rounded bg-[var(--bg-panel)] px-1 font-mono text-[9px]">
                  Ctrl+K
                </kbd>
              </button>
              <button
                type="button"
                onClick={onOpenQuickChat}
                title="Open Quick-Chat Overlay (Alt+Space)"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
              >
                <Zap className="h-3.5 w-3.5" />
              </button>
              <PullQueuePopover pullJobs={pullJobs} />
              <UnifiedModelPicker
                models={allModels}
                runningModels={runningModels}
                activeHost={activeHost}
                isLoading={isLoadingModels}
                onRefresh={onRefreshModels}
                onLoadModel={onLoadModel}
                onUnloadModel={onUnloadModel}
              />
              <button
                type="button"
                onClick={toggleRightSidebar}
                title="Toggle right inspector"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <PanelRight className="h-4 w-4" />
              </button>
            </div>
          </header>

          {/* Main Content Area */}
          <main
            className={cn(
              'min-h-0 flex-1',
              activeTab === 'chat' || activeTab === 'harnesses'
                ? 'overflow-hidden'
                : `overflow-y-auto ${mainPaddingClass}`
            )}
          >
            {mainContent}
          </main>
        </div>

        {/* Collapsible Right Inspector */}
        {rightSidebarOpen && (
          <aside className="flex w-76 max-w-[24%] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-panel)]">
            <div className="flex h-10 items-center justify-between border-b border-[var(--border-subtle)] px-3">
              <span className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Inspector
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {rightSidebarContent}
            </div>
          </aside>
        )}

        {/* Right Icon Rail (when navPosition === 'right') */}
        {navPosition === 'right' && renderNavBar()}
      </div>

      {/* Bottom Horizontal Dock Bar (when navPosition === 'bottom') */}
      {navPosition === 'bottom' && renderNavBar()}

      {/* Persistent Bottom Status Bar */}
      {appearance.showStatusBar && (
        <footer className="flex min-h-7 shrink-0 flex-wrap items-center justify-between gap-x-2 whitespace-nowrap border-t border-[var(--border-subtle)] bg-[var(--bg-rail)] px-3 text-[11px] text-[var(--text-secondary)]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          <button
            type="button"
            onClick={onRefreshPing}
            className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)]"
            title="Click to re-check Ollama host connection"
          >
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                pingResult?.connected
                  ? 'bg-[var(--success)]'
                  : 'bg-[var(--warning)]'
              )}
            />
            <span className="truncate">
              Ollama ({activeHostUrl}):{' '}
              {pingResult?.connected
                ? `v${pingResult.version} (${pingResult.latencyMs}ms)`
                : 'Offline'}
            </span>
            <RefreshCw
              className={cn('h-3 w-3 text-[var(--text-muted)]', isPinging && 'animate-spin')}
            />
          </button>

          <span className="text-[var(--border-strong)]">|</span>

          <button
            type="button"
            onClick={() => setActiveTab('server')}
            className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)]"
            title="Open Server & Traffic Inspector"
          >
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                proxyStatus?.running
                  ? 'bg-[var(--success)]'
                  : 'bg-[var(--border-strong)]'
              )}
            />
            <span>
              Proxy:{' '}
              {proxyStatus?.running
                ? `${proxyStatus.listenUrl.replace('http://', '')} (${trafficLogs.length})`
                : 'Off'}
            </span>
          </button>

          <span className="text-[var(--border-strong)]">|</span>

          <button
            type="button"
            onClick={() => {
              setActiveTab('server');
              setServerSubTab('loaded');
            }}
            title="Open Loaded Models & Tuning in Server & Proxy"
            className="rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)]"
          >
            Loaded: {pingResult?.connected === false ? '—' : runningModels.length}
          </button>

          {activePull && (
            <>
              <span className="text-[var(--border-strong)]">|</span>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('library');
                  setLibrarySubTab('pulls');
                }}
                className="flex items-center gap-1.5 rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--accent)]"
              >
                <Download className="h-3 w-3 animate-bounce" />
                <span className="max-w-44 truncate">
                  {activePull.modelRef} ({activePull.percent}%)
                </span>
              </button>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {primaryGpu ? (
            <button
              type="button"
              onClick={() => {
                setActiveTab('server');
                setServerSubTab('loaded');
              }}
              title={`${primaryGpu.name} — Click for live GPU telemetry graphs`}
              className="hidden items-center gap-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:inline-flex"
            >
              <Activity className="h-3 w-3 text-[var(--accent)]" />
              <span>
                GPU {primaryGpu.utilizationPercent !== undefined ? `${Math.round(primaryGpu.utilizationPercent)}%` : '—'}
                {' · '}
                {formatBytes(primaryGpu.vramUsedBytes)}/{formatBytes(primaryGpu.vramTotalBytes)}
                {primaryGpu.temperatureC !== undefined ? ` · ${Math.round(primaryGpu.temperatureC)}°C` : ''}
              </span>
            </button>
          ) : (
            hardwareInfo && (
              <span className="hidden text-[var(--text-muted)] sm:inline">
                {hardwareInfo.totalVramBytes > 0
                  ? `${formatBytes(hardwareInfo.totalVramBytes)} VRAM · `
                  : ''}
                {formatBytes(hardwareInfo.ramTotalBytes)} RAM
              </span>
            )
          )}
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-[10px] font-medium',
              runtimeInfo?.isFlatpak
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
            )}
          >
            {runtimeInfo?.isFlatpak ? 'Flatpak Sandbox' : 'Native Linux'}
          </span>
          <span className="text-[var(--text-muted)]">
            v{runtimeInfo?.appVersion ?? '0.1.0'}
          </span>
        </div>
      </footer>
      )}
    </div>
  );
}
