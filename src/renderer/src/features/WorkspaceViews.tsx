import { useState } from 'react';
import type {
  ChatAttachment,
  ChatInferenceParams,
  ChatSession,
  ChatSessionSummary
} from '@shared/types/chat';
import type {
  HarnessDefinition,
  HarnessHealthInfo,
  ProjectGitStatus,
  ProjectKind,
  ProjectWorkspace,
  PtySessionInfo
} from '@shared/types/harnesses';
import type { AppRuntimeInfo, NavigationTab, OllamaPingResult } from '@shared/types/ipc';
import type {
  HardwareInfo,
  InstalledOllamaModel,
  LocalOllamaStatus,
  OllamaHostProfile,
  PullJob,
  RunningOllamaModel
} from '@shared/types/ollama';
import type { ProviderConfig } from '@shared/types/providers';
import type {
  OllamaDaemonConfig,
  OllamaDaemonState,
  ProxyConfig,
  ProxyStatus,
  TrafficLogEntry
} from '@shared/types/server';
import { cn } from '@renderer/lib/cn';
import { formatBytes } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';
import { ChatParametersInspector } from './chat/ChatParametersInspector';
import { ChatSidebar } from './chat/ChatSidebar';
import { ChatView } from './chat/ChatView';
import { DiscoverView } from './discover/DiscoverView';
import { HarnessInspector } from './harnesses/HarnessInspector';
import { HarnessSidebar } from './harnesses/HarnessSidebar';
import type { PaneNode } from './harnesses/paneTree';
import { HarnessWorkspaceView } from './harnesses/HarnessWorkspaceView';
import { LibraryInspector } from './library/LibraryInspector';
import { LibraryView } from './library/LibraryView';
import { ServerView } from './server/ServerView';
import { TrafficDetailInspector } from './server/TrafficDetailInspector';
import { SettingsView } from './settings/SettingsView';

interface LeftSidebarProps {
  activeTab: NavigationTab;
  hosts: OllamaHostProfile[];
  providers: ProviderConfig[];
  installedCount: number | string;
  runningCount: number;
  pullCount: number;
  chatSessions: ChatSessionSummary[];
  chatSearch: string;
  onChatSearchChange: (value: string) => void;
  onNewChat: () => void;
  onRenameChat: (sessionId: string, newTitle: string) => Promise<void>;
  onTogglePinChat: (session: ChatSessionSummary) => void;
  onDeleteChat: (sessionId: string) => void;
  projects: ProjectWorkspace[];
  harnesses: HarnessDefinition[];
  harnessHealthMap: Map<string, HarnessHealthInfo>;
  isRefreshingHarnessHealth: boolean;
  ptySessions: PtySessionInfo[];
  onCreateProject: (input: {
    name: string;
    kind: ProjectKind;
    rootPath: string;
  }) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onClosePtySession: (sessionId: string) => Promise<void>;
  onRefreshHarnessHealth: () => void;
}

export function LeftSidebarContent({
  activeTab,
  hosts,
  providers,
  installedCount,
  runningCount,
  pullCount,
  chatSessions,
  chatSearch,
  onChatSearchChange,
  onNewChat,
  onRenameChat,
  onTogglePinChat,
  onDeleteChat,
  projects,
  harnesses,
  harnessHealthMap,
  isRefreshingHarnessHealth,
  ptySessions,
  onCreateProject,
  onDeleteProject,
  onClosePtySession,
  onRefreshHarnessHealth
}: LeftSidebarProps) {
  const {
    librarySubTab,
    setLibrarySubTab,
    discoverProviderId,
    setDiscoverProviderId,
    settingsSubTab,
    setSettingsSubTab,
    serverSubTab,
    setServerSubTab,
    trafficLogs,
    activityState,
    activeHostId,
    setActiveHost,
    setActiveTab
  } = useAppStore();

  if (activeTab === 'harnesses') {
    return (
      <HarnessSidebar
        projects={projects}
        harnesses={harnesses}
        healthMap={harnessHealthMap}
        isRefreshingHealth={isRefreshingHarnessHealth}
        ptySessions={ptySessions}
        onCreateProject={onCreateProject}
        onDeleteProject={onDeleteProject}
        onClosePtySession={onClosePtySession}
        onRefreshHealth={onRefreshHarnessHealth}
      />
    );
  }

  if (activeTab === 'chat') {
    return (
      <ChatSidebar
        sessions={chatSessions}
        search={chatSearch}
        onSearchChange={onChatSearchChange}
        onNewChat={onNewChat}
        onRenameSession={onRenameChat}
        onTogglePin={onTogglePinChat}
        onDeleteSession={onDeleteChat}
      />
    );
  }

  if (activeTab === 'library') {
    const items = [
      { id: 'installed' as const, label: 'Installed Models', badge: installedCount },
      { id: 'pulls' as const, label: 'Pull Queue', badge: pullCount }
    ];
    return (
      <div className="space-y-4">
        <div className="space-y-1">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setLibrarySubTab(item.id)}
              className={cn(
                'flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                librarySubTab === item.id
                  ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              )}
            >
              <span>{item.label}</span>
              <span className="font-mono text-[10px] opacity-80">{item.badge}</span>
            </button>
          ))}
        </div>

        <div className="border-t border-[var(--border-subtle)] pt-3">
          <div className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Ollama Hosts
          </div>
          <div className="space-y-0.5">
            {hosts.map((host) => (
              <button
                key={host.id}
                type="button"
                onClick={() => setActiveHost(host.id, host.url)}
                className={cn(
                  'flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                  activeHostId === host.id
                    ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                )}
              >
                <span className="truncate">{host.name}</span>
                {activeHostId === host.id && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (activeTab === 'discover') {
    const pullProviders = providers.filter((p) => p.enabled && p.supportsPull);
    return (
      <div className="space-y-1">
        <div className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Model Providers
        </div>
        {pullProviders.map((provider) => (
          <button
            key={provider.id}
            type="button"
            onClick={() => setDiscoverProviderId(provider.id)}
            className={cn(
              'flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
              discoverProviderId === provider.id
                ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            )}
          >
            <span className="truncate">{provider.name}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setActiveTab('settings');
            setSettingsSubTab('providers');
          }}
          className="mt-2 w-full rounded-md border border-dashed border-[var(--border-strong)] px-2.5 py-1.5 text-left text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          + Manage Providers
        </button>
      </div>
    );
  }

  if (activeTab === 'settings') {
    const items = [
      { id: 'general' as const, label: 'General' },
      { id: 'appearance' as const, label: 'Appearance & Themes' },
      { id: 'chat' as const, label: 'Chat' },
      { id: 'mcp' as const, label: 'MCP Servers' },
      { id: 'skills' as const, label: 'Agent Skills' },
      { id: 'model-defaults' as const, label: 'Model Defaults' },
      { id: 'runtime' as const, label: 'Ollama Runtime' },
      { id: 'providers' as const, label: 'Providers & API Keys' },
      { id: 'hosts' as const, label: 'Ollama Hosts' },
      { id: 'developer' as const, label: 'Developer' },
      { id: 'environment' as const, label: 'Hardware & Environment' }
    ];
    return (
      <div className="space-y-1">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSettingsSubTab(item.id)}
            className={cn(
              'w-full rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
              settingsSubTab === item.id
                ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        {(
          [
            {
              id: 'loaded' as const,
              label: 'Loaded Models & Tuning',
              badge: runningCount
            },
            {
              id: 'activity' as const,
              label: 'Model Activity',
              badge: activityState.entries.length
            },
            { id: 'traffic' as const, label: 'Proxy & Traffic', badge: trafficLogs.length },
            { id: 'daemon' as const, label: 'Local Daemon & Tuning', badge: null }
          ]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setServerSubTab(item.id)}
            className={cn(
              'flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
              serverSubTab === item.id
                ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            )}
          >
            <span>{item.label}</span>
            {item.badge !== null && (
              <span className="font-mono text-[10px] opacity-80">{item.badge}</span>
            )}
          </button>
        ))}
      </div>

      <div className="border-t border-[var(--border-subtle)] pt-3">
        <div className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Upstream Host
        </div>
        <div className="space-y-0.5">
          {hosts.map((host) => (
            <button
              key={host.id}
              type="button"
              onClick={() => setActiveHost(host.id, host.url)}
              className={cn(
                'flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                activeHostId === host.id
                  ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              )}
            >
              <span className="truncate">{host.name}</span>
              {activeHostId === host.id && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

interface MainWorkspaceProps {
  activeHost?: OllamaHostProfile;
  activeTab: NavigationTab;
  runtimeInfo?: AppRuntimeInfo;
  hardwareInfo?: HardwareInfo;
  pingResult?: OllamaPingResult;
  localStatus?: LocalOllamaStatus;
  hosts: OllamaHostProfile[];
  providers: ProviderConfig[];
  installedModels: InstalledOllamaModel[];
  runningModels: RunningOllamaModel[];
  pullJobs: PullJob[];
  isLoadingLibrary: boolean;
  onRefreshLibrary: () => void;
  onStartLocalOllama: () => Promise<void>;
  isStartingLocal: boolean;
  startMessage: string | null;
  onLoadModel: (modelName: string) => Promise<void>;
  onUnloadModel: (modelName: string) => Promise<void>;
  onDeleteModel: (modelName: string) => Promise<void>;
  onDataChanged: () => void;
  onRefreshHardware: () => void;
  activeChatSession: ChatSession | null;
  chatSessions: ChatSessionSummary[];
  onRenameChat: (sessionId: string, newTitle: string) => Promise<void>;
  onSelectChatSession: (sessionId: string) => void;
  onSendChatMessage: (input: {
    content: string;
    attachments: ChatAttachment[];
    editMessageId?: string;
    regenerateFromMessageId?: string;
  }) => Promise<void>;
  onStopChatStream: () => void;
  onBranchFromMessage: (messageId: string) => Promise<void>;
  activeProject: ProjectWorkspace | null;
  activeProjectGitStatus?: ProjectGitStatus;
  harnesses: HarnessDefinition[];
  harnessHealthMap: Map<string, HarnessHealthInfo>;
  ptySessions: PtySessionInfo[];
  onCreateProject: (input: {
    name: string;
    kind: ProjectKind;
    rootPath: string;
  }) => Promise<void>;
  onHarnessesChanged: () => void;
  onRefreshHarnessHealth: () => void;
  proxyStatus: ProxyStatus | null;
  trafficLogs: TrafficLogEntry[];
  daemonState?: OllamaDaemonState;
  onStartProxy: () => Promise<void>;
  onStopProxy: () => Promise<void>;
  onUpdateProxyConfig: (patch: Partial<ProxyConfig>) => Promise<void>;
  onClearTrafficLogs: () => Promise<void>;
  onSaveDaemonConfig: (patch: Partial<OllamaDaemonConfig>) => Promise<void>;
  onStartManagedOllama: () => Promise<{ started: boolean; message: string }>;
  onStopManagedOllama: () => Promise<{ stopped: boolean; message: string }>;
}

export function MainWorkspaceContent(props: MainWorkspaceProps) {
  const [paneTreesByProject, setPaneTreesByProject] = useState<Record<string, PaneNode>>({});
  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null);

  if (props.activeTab === 'harnesses') {
    return (
      <HarnessWorkspaceView
        paneTreesByProject={paneTreesByProject}
        setPaneTreesByProject={setPaneTreesByProject}
        focusedPaneId={focusedPaneId}
        setFocusedPaneId={setFocusedPaneId}
        project={props.activeProject}
        gitStatus={props.activeProjectGitStatus}
        harnesses={props.harnesses}
        healthMap={props.harnessHealthMap}
        ptySessions={props.ptySessions}
        onCreateProject={props.onCreateProject}
        onHarnessesChanged={props.onHarnessesChanged}
        onRefreshHealth={props.onRefreshHarnessHealth}
      />
    );
  }

  if (props.activeTab === 'chat') {
    const childBranches = props.activeChatSession
      ? props.chatSessions
          .filter((s) => s.parentSessionId === props.activeChatSession!.id)
          .map((s) => ({ id: s.id, title: s.title }))
      : [];
    return (
      <ChatView
        session={props.activeChatSession}
        childBranches={childBranches}
        onRenameSession={props.onRenameChat}
        onSelectSession={props.onSelectChatSession}
        onSendMessage={props.onSendChatMessage}
        onStopStream={props.onStopChatStream}
        onBranchFromMessage={props.onBranchFromMessage}
      />
    );
  }

  if (props.activeTab === 'library') {
    return (
      <LibraryView
        activeHost={props.activeHost}
        pingResult={props.pingResult}
        localStatus={props.localStatus}
        installedModels={props.installedModels}
        runningModels={props.runningModels}
        pullJobs={props.pullJobs}
        isLoading={props.isLoadingLibrary}
        onRefresh={props.onRefreshLibrary}
        onStartLocalOllama={props.onStartLocalOllama}
        isStartingLocal={props.isStartingLocal}
        startMessage={props.startMessage}
        onLoadModel={props.onLoadModel}
        onUnloadModel={props.onUnloadModel}
        onDeleteModel={props.onDeleteModel}
      />
    );
  }

  if (props.activeTab === 'discover') {
    return (
      <DiscoverView
        providers={props.providers}
        installedModels={props.installedModels}
        hardwareInfo={props.hardwareInfo}
      />
    );
  }

  if (props.activeTab === 'settings') {
    return (
      <SettingsView
        runtimeInfo={props.runtimeInfo}
        hardwareInfo={props.hardwareInfo}
        hosts={props.hosts}
        providers={props.providers}
        onDataChanged={props.onDataChanged}
        onRefreshHardware={props.onRefreshHardware}
      />
    );
  }

  return (
    <ServerView
      activeHost={props.activeHost}
      pingResult={props.pingResult}
      localStatus={props.localStatus}
      installedModels={props.installedModels}
      runningModels={props.runningModels}
      proxyStatus={props.proxyStatus}
      trafficLogs={props.trafficLogs}
      daemonState={props.daemonState}
      onRefreshModels={props.onRefreshLibrary}
      onLoadModel={props.onLoadModel}
      onUnloadModel={props.onUnloadModel}
      onStartProxy={props.onStartProxy}
      onStopProxy={props.onStopProxy}
      onUpdateProxyConfig={props.onUpdateProxyConfig}
      onClearTrafficLogs={props.onClearTrafficLogs}
      onSaveDaemonConfig={props.onSaveDaemonConfig}
      onStartManagedOllama={props.onStartManagedOllama}
      onStopManagedOllama={props.onStopManagedOllama}
    />
  );
}

export function RightInspectorContent({
  activeTab,
  hardwareInfo,
  activeChatSession,
  activeProject,
  activeProjectGitStatus,
  harnesses,
  harnessHealthMap,
  isRefreshingHarnessHealth,
  onModelMutated,
  onUpdateChatSession,
  onRefreshProjectMeta,
  onRefreshHarnessHealth
}: {
  activeTab: NavigationTab;
  hardwareInfo?: HardwareInfo;
  activeChatSession: ChatSession | null;
  activeProject: ProjectWorkspace | null;
  activeProjectGitStatus?: ProjectGitStatus;
  harnesses: HarnessDefinition[];
  harnessHealthMap: Map<string, HarnessHealthInfo>;
  isRefreshingHarnessHealth: boolean;
  onModelMutated: () => void;
  onUpdateChatSession: (patch: {
    systemPrompt?: string;
    params?: Partial<ChatInferenceParams>;
  }) => Promise<void>;
  onRefreshProjectMeta: () => void;
  onRefreshHarnessHealth: () => void;
}) {
  const trafficLogs = useAppStore((s) => s.trafficLogs);
  const selectedTrafficId = useAppStore((s) => s.selectedTrafficId);

  if (activeTab === 'server') {
    const selectedEntry = trafficLogs.find((t) => t.id === selectedTrafficId) ?? null;
    return <TrafficDetailInspector entry={selectedEntry} />;
  }

  if (activeTab === 'harnesses') {
    return (
      <HarnessInspector
        project={activeProject}
        gitStatus={activeProjectGitStatus}
        harnesses={harnesses}
        healthMap={harnessHealthMap}
        isRefreshingHealth={isRefreshingHarnessHealth}
        onRefreshProjectMeta={onRefreshProjectMeta}
        onRefreshHealth={onRefreshHarnessHealth}
      />
    );
  }

  if (activeTab === 'chat') {
    return (
      <ChatParametersInspector
        session={activeChatSession}
        onUpdateSession={onUpdateChatSession}
      />
    );
  }

  if (activeTab === 'library') {
    return <LibraryInspector onModelMutated={onModelMutated} />;
  }

  return (
    <div className="space-y-4 text-xs">
      <div>
        <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Hardware Capacity
        </h3>
        <div className="mt-2 space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
          <div className="flex justify-between">
            <span className="text-[var(--text-muted)]">VRAM</span>
            <span className="font-mono text-[var(--text-primary)]">
              {hardwareInfo && hardwareInfo.totalVramBytes > 0
                ? formatBytes(hardwareInfo.totalVramBytes)
                : 'CPU Only'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-muted)]">System RAM</span>
            <span className="font-mono text-[var(--text-primary)]">
              {hardwareInfo ? formatBytes(hardwareInfo.ramTotalBytes) : '—'}
            </span>
          </div>
        </div>
      </div>

      <div>
        <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Fit Badge Legend
        </h3>
        <ul className="mt-2 space-y-1.5 text-[11px] text-[var(--text-secondary)]">
          <li>
            <span className="font-medium text-emerald-400">Fits in VRAM:</span> Runs fully
            on GPU.
          </li>
          <li>
            <span className="font-medium text-amber-400">Partial Offload:</span> Splits
            layers across GPU + RAM.
          </li>
          <li>
            <span className="font-medium text-orange-400">CPU Only:</span> Fits in system
            RAM without GPU VRAM.
          </li>
          <li>
            <span className="font-medium text-red-400">Exceeds Memory:</span> Larger than
            detected memory capacity.
          </li>
        </ul>
      </div>
    </div>
  );
}
