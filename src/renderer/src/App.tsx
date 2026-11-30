import { mutedFor, useChatCapabilities } from './features/chat/chatCapabilities';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient
} from '@tanstack/react-query';
import type {
  ChatAttachment,
  ChatInferenceParams,
  ChatSessionSummary
} from '@shared/types/chat';
import type { ProjectKind } from '@shared/types/harnesses';
import type { OllamaDaemonConfig, ProxyConfig } from '@shared/types/server';
import { CommandPalette } from '@renderer/components/common/CommandPalette';
import { AppShell } from '@renderer/components/layout/AppShell';
import { QuickChatOverlay } from '@renderer/features/chat/QuickChatOverlay';
import {
  clearPtyBuffer,
  pushPtyBufferData
} from '@renderer/features/harnesses/ptyBuffer';
import {
  LeftSidebarContent,
  MainWorkspaceContent,
  RightInspectorContent
} from '@renderer/features/WorkspaceViews';
import { useAppStore } from '@renderer/store/useAppStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false
    }
  }
});

function StudioRoot() {
  const qc = useQueryClient();
  const activeTab = useAppStore((s) => s.activeTab);
  const activeHostId = useAppStore((s) => s.activeHostId);
  const activeHostUrl = useAppStore((s) => s.activeHostUrl);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const pullJobs = useAppStore((s) => s.pullJobs);
  const setPullJobs = useAppStore((s) => s.setPullJobs);
  const activeChatSessionId = useAppStore((s) => s.activeChatSessionId);
  const setActiveChatSessionId = useAppStore((s) => s.setActiveChatSessionId);
  const activeChatStream = useAppStore((s) => s.activeChatStream);
  const startChatStream = useAppStore((s) => s.startChatStream);
  const appendChatStreamDelta = useAppStore((s) => s.appendChatStreamDelta);
  const appendChatStreamThinking = useAppStore((s) => s.appendChatStreamThinking);
  const upsertChatStreamToolCall = useAppStore((s) => s.upsertChatStreamToolCall);
  const clearChatStream = useAppStore((s) => s.clearChatStream);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const setActiveProjectId = useAppStore((s) => s.setActiveProjectId);
  const ptySessions = useAppStore((s) => s.ptySessions);
  const updatePtySessionStatus = useAppStore((s) => s.updatePtySessionStatus);
  const markPtySessionExited = useAppStore((s) => s.markPtySessionExited);
  const removePtySession = useAppStore((s) => s.removePtySession);
  const proxyStatus = useAppStore((s) => s.proxyStatus);
  const setProxyStatus = useAppStore((s) => s.setProxyStatus);
  const trafficLogs = useAppStore((s) => s.trafficLogs);
  const setTrafficLogs = useAppStore((s) => s.setTrafficLogs);
  const setActivityState = useAppStore((s) => s.setActivityState);
  const setTelemetryState = useAppStore((s) => s.setTelemetryState);
  const appSettings = useAppStore((s) => s.appSettings);
  const setAppSettings = useAppStore((s) => s.setAppSettings);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  const isStandaloneQuickChat =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('view') === 'quick-chat';

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [quickChatOpen, setQuickChatOpen] = useState(false);
  const [isStartingLocal, setIsStartingLocal] = useState(false);
  const [startMessage, setStartMessage] = useState<string | null>(null);
  const [chatSearch, setChatSearch] = useState('');
  const completedCountRef = useRef(0);
  const settingsBootstrappedRef = useRef(false);

  // Load persisted Phase 5 Application Settings on startup & apply appearance/startup behaviors
  useEffect(() => {
    if (settingsBootstrappedRef.current) return;
    settingsBootstrappedRef.current = true;
    void window.ollamaStudio.getAppSettings().then((loaded) => {
      setAppSettings(loaded);
      if (loaded.general.defaultLandingTab) {
        setActiveTab(loaded.general.defaultLandingTab);
      }
      if (loaded.developer.autoStartProxyOnLaunch || loaded.general.autoStartProxy) {
        void window.ollamaStudio.startProxy(activeHostUrl).then(setProxyStatus);
      }
      if (
        loaded.developer.autoTailSystemOllamaOnLaunch ||
        loaded.general.autoTailSystemOllama
      ) {
        void window.ollamaStudio.setSystemOllamaTail(true).then(setActivityState);
      }
    });

    // Auto-start Studio-managed Ollama daemon on startup if configured
    void window.ollamaStudio.getDaemonState().then(async (state) => {
      if (state.config.autoStartWithStudio && !state.managedByStudio) {
        const result = await window.ollamaStudio.startManagedOllama();
        if (result.started) {
          void qc.invalidateQueries({ queryKey: ['daemon-state'] });
          void qc.invalidateQueries({ queryKey: ['ollama-ping'] });
          void qc.invalidateQueries({ queryKey: ['ollama-installed'] });
          void qc.invalidateQueries({ queryKey: ['ollama-running'] });
        }
      }
    });
  }, [activeHostUrl, qc, setActiveTab, setActivityState, setAppSettings, setProxyStatus]);

  // Global keyboard shortcuts: Command Palette (Ctrl+K), Quick-Chat (Alt+Space), Zoom (Ctrl +/-/0)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }
      if ((e.altKey && e.code === 'Space') || ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'Space')) {
        e.preventDefault();
        setQuickChatOpen((prev) => !prev);
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key;
      let nextScale: number | null = null;
      const current = useAppStore.getState().appSettings.appearance.uiScalePercent ?? 100;
      if (key === '=' || key === '+') {
        nextScale = Math.min(140, current + 5);
      } else if (key === '-') {
        nextScale = Math.max(85, current - 5);
      } else if (key === '0') {
        nextScale = 100;
      }
      if (nextScale !== null && nextScale !== current) {
        e.preventDefault();
        void window.ollamaStudio
          .saveAppSettings({ appearance: { uiScalePercent: nextScale } })
          .then(setAppSettings);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setAppSettings]);

  // Live GPU Telemetry & Desktop Tray Action subscriptions
  useEffect(() => {
    void window.ollamaStudio.getTelemetryState().then(setTelemetryState);
    const unsubTelemetry = window.ollamaStudio.onTelemetryUpdated((state) => {
      setTelemetryState(state);
    });
    const unsubDesktop = window.ollamaStudio.onDesktopAction((action) => {
      if (action.type === 'models-unloaded') {
        void qc.invalidateQueries({ queryKey: ['ollama-running'] });
        void qc.invalidateQueries({ queryKey: ['ollama-installed'] });
      } else if (action.type === 'daemon-toggled') {
        void qc.invalidateQueries({ queryKey: ['daemon-state'] });
        void qc.invalidateQueries({ queryKey: ['ollama-ping'] });
        void qc.invalidateQueries({ queryKey: ['ollama-running'] });
      }
    });
    return () => {
      unsubTelemetry();
      unsubDesktop();
    };
  }, [qc, setTelemetryState]);

  // Proxy status & live traffic log subscription
  useEffect(() => {
    void window.ollamaStudio.getProxyStatus().then(setProxyStatus);
    void window.ollamaStudio.listTrafficLogs().then(setTrafficLogs);
    const unsubscribe = window.ollamaStudio.onTrafficLogsUpdated((logs) => {
      setTrafficLogs(logs);
      void window.ollamaStudio.getProxyStatus().then(setProxyStatus);
    });
    return unsubscribe;
  }, [setProxyStatus, setTrafficLogs]);

  // Live Model Activity & Ollama server log subscription
  useEffect(() => {
    void window.ollamaStudio.getActivityState().then(setActivityState);
    const unsubscribe = window.ollamaStudio.onActivityUpdated((state) => {
      setActivityState(state);
    });
    return unsubscribe;
  }, [setActivityState]);

  // Keep proxy upstream synced to active Ollama host
  useEffect(() => {
    void window.ollamaStudio.setProxyTarget(activeHostUrl).then(setProxyStatus);
  }, [activeHostUrl, setProxyStatus]);

  // Global PTY stream event subscription (preserves terminal buffers & live agent status across tab switches)
  useEffect(() => {
    const unsubscribe = window.ollamaStudio.onPtyEvent((event) => {
      if (event.type === 'data' && event.data) {
        pushPtyBufferData(event.sessionId, event.data);
      } else if (event.type === 'status' && event.activityStatus) {
        updatePtySessionStatus(event.sessionId, event.activityStatus, event.statusReason);
      } else if (event.type === 'exit') {
        pushPtyBufferData(
          event.sessionId,
          `\r\n\x1b[90m[Process exited with code ${event.exitCode ?? 0}]\x1b[0m\r\n`
        );
        markPtySessionExited(event.sessionId, event.exitCode ?? 0);
      } else if (event.type === 'error' && event.error) {
        pushPtyBufferData(
          event.sessionId,
          `\r\n\x1b[31m[PTY Error: ${event.error}]\x1b[0m\r\n`
        );
        markPtySessionExited(event.sessionId, 1);
      }
    });
    return unsubscribe;
  }, [markPtySessionExited, updatePtySessionStatus]);

  // Pull queue subscription
  useEffect(() => {
    void window.ollamaStudio.listPullJobs().then(setPullJobs);
    const unsubscribe = window.ollamaStudio.onPullJobsUpdated((jobs) => {
      setPullJobs(jobs);
      const completedCount = jobs.filter((j) => j.status === 'completed').length;
      if (completedCount > completedCountRef.current) {
        completedCountRef.current = completedCount;
        void qc.invalidateQueries({ queryKey: ['ollama-installed'] });
        void qc.invalidateQueries({ queryKey: ['all-inference-models'] });
      }
    });
    return unsubscribe;
  }, [qc, setPullJobs]);

  // Live chat streaming subscription
  useEffect(() => {
    const unsubscribe = window.ollamaStudio.onChatStreamEvent((event) => {
      if (event.type === 'start') {
        startChatStream({
          streamId: event.streamId,
          sessionId: event.sessionId,
          messageId: event.messageId
        });
        void qc.invalidateQueries({ queryKey: ['chat-session', event.sessionId] });
        void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
      } else if (event.type === 'delta' && event.delta) {
        appendChatStreamDelta(event.streamId, event.delta);
      } else if (event.type === 'thinking' && event.thinkingDelta) {
        appendChatStreamThinking(event.streamId, event.thinkingDelta);
      } else if (
        (event.type === 'tool-call' || event.type === 'tool-result') &&
        event.toolCall
      ) {
        upsertChatStreamToolCall(event.streamId, event.toolCall);
      } else if (
        event.type === 'done' ||
        event.type === 'error' ||
        event.type === 'aborted'
      ) {
        clearChatStream(event.streamId);
        void qc.invalidateQueries({ queryKey: ['chat-session', event.sessionId] });
        void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
        void qc.invalidateQueries({ queryKey: ['ollama-running'] });
      }
    });
    return unsubscribe;
  }, [
    appendChatStreamDelta,
    appendChatStreamThinking,
    clearChatStream,
    qc,
    startChatStream,
    upsertChatStreamToolCall
  ]);

  const runtimeQuery = useQuery({
    queryKey: ['runtime-info'],
    queryFn: () => window.ollamaStudio.getRuntimeInfo()
  });

  const hardwareQuery = useQuery({
    queryKey: ['hardware-info'],
    queryFn: () => window.ollamaStudio.getHardwareInfo(false)
  });

  const hostsQuery = useQuery({
    queryKey: ['hosts'],
    queryFn: () => window.ollamaStudio.listHosts()
  });

  const providersQuery = useQuery({
    queryKey: ['providers'],
    queryFn: () => window.ollamaStudio.listProviders()
  });

  const pingQuery = useQuery({
    queryKey: ['ollama-ping', activeHostUrl],
    queryFn: () => window.ollamaStudio.pingOllama(activeHostUrl),
    refetchInterval: 15000
  });

  const localDetectQuery = useQuery({
    queryKey: ['ollama-detect-local'],
    queryFn: () => window.ollamaStudio.detectLocalOllama()
  });

  const installedQuery = useQuery({
    queryKey: ['ollama-installed', activeHostUrl],
    queryFn: () => window.ollamaStudio.listInstalledModels(activeHostUrl),
    enabled: Boolean(pingQuery.data?.connected)
  });

  const pollMs = Math.max(5000, (appSettings.general.pollIntervalSec || 10) * 1000);

  const runningQuery = useQuery({
    queryKey: ['ollama-running', activeHostUrl],
    queryFn: () => window.ollamaStudio.listRunningModels(activeHostUrl),
    enabled: Boolean(pingQuery.data?.connected),
    refetchInterval: pollMs
  });

  const allModelsQuery = useQuery({
    queryKey: ['all-inference-models', activeHostId],
    queryFn: () => window.ollamaStudio.listAllInferenceModels(activeHostId)
  });

  const chatSessionsQuery = useQuery({
    queryKey: ['chat-sessions', chatSearch],
    queryFn: () => window.ollamaStudio.listChatSessions(chatSearch || undefined)
  });

  const activeChatSessionQuery = useQuery({
    queryKey: ['chat-session', activeChatSessionId],
    queryFn: () => window.ollamaStudio.getChatSession(activeChatSessionId!),
    enabled: Boolean(activeChatSessionId)
  });

  const mcpServersQuery = useQuery({
    queryKey: ['mcp-servers'],
    queryFn: () => window.ollamaStudio.listMcpServers()
  });

  const skillsQuery = useQuery({
    queryKey: ['agent-skills'],
    queryFn: () => window.ollamaStudio.listSkills()
  });

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: () => window.ollamaStudio.listProjects()
  });

  const harnessesQuery = useQuery({
    queryKey: ['harnesses'],
    queryFn: () => window.ollamaStudio.listHarnesses()
  });

  const harnessHealthQuery = useQuery({
    queryKey: ['harness-health', harnessesQuery.data?.length ?? 0],
    queryFn: () => window.ollamaStudio.detectHarnessHealth(),
    enabled: Boolean(harnessesQuery.data)
  });

  const projects = projectsQuery.data ?? [];
  const harnesses = harnessesQuery.data ?? [];

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [activeProjectId, projects]
  );

  const activeProjectGitQuery = useQuery({
    queryKey: ['project-git', activeProject?.rootPath],
    queryFn: () => window.ollamaStudio.getProjectGitStatus(activeProject!.rootPath),
    enabled: Boolean(activeProject?.rootPath)
  });

  const daemonStateQuery = useQuery({
    queryKey: ['daemon-state'],
    queryFn: () => window.ollamaStudio.getDaemonState(),
    refetchInterval: activeTab === 'server' ? 5000 : false
  });

  const harnessHealthMap = useMemo(
    () => new Map((harnessHealthQuery.data ?? []).map((h) => [h.harnessId, h])),
    [harnessHealthQuery.data]
  );

  // Select the most recent project automatically if none is selected
  useEffect(() => {
    if (!activeProjectId && projects.length > 0) {
      setActiveProjectId(projects[0].id);
    }
  }, [activeProjectId, projects, setActiveProjectId]);

  const handleCreateProject = async (input: {
    name: string;
    kind: ProjectKind;
    rootPath: string;
  }) => {
    const saved = await window.ollamaStudio.saveProject({
      ...input,
      defaultProviderId: selectedModel?.providerId ?? null,
      defaultModelId: selectedModel?.id ?? null
    });
    setActiveProjectId(saved.id);
    void projectsQuery.refetch();
  };

  const handleDeleteProject = async (projectId: string) => {
    await window.ollamaStudio.deleteProject(projectId);
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
    }
    void projectsQuery.refetch();
  };

  const handleClosePtySession = async (sessionId: string) => {
    await window.ollamaStudio.killPtySession(sessionId);
    clearPtyBuffer(sessionId);
    removePtySession(sessionId);
  };

  const handleStartProxy = async () => {
    const status = await window.ollamaStudio.startProxy(activeHostUrl);
    setProxyStatus(status);
    void qc.invalidateQueries({ queryKey: ['harness-launch-preview'] });
  };

  const handleStopProxy = async () => {
    const status = await window.ollamaStudio.stopProxy();
    setProxyStatus(status);
    void qc.invalidateQueries({ queryKey: ['harness-launch-preview'] });
  };

  const handleUpdateProxyConfig = async (patch: Partial<ProxyConfig>) => {
    const status = await window.ollamaStudio.updateProxyConfig(patch);
    setProxyStatus(status);
    void qc.invalidateQueries({ queryKey: ['harness-launch-preview'] });
  };

  const handleClearTrafficLogs = async () => {
    await window.ollamaStudio.clearTrafficLogs();
    setTrafficLogs([]);
  };

  const handleSaveDaemonConfig = async (patch: Partial<OllamaDaemonConfig>) => {
    await window.ollamaStudio.saveDaemonConfig(patch);
    void daemonStateQuery.refetch();
  };

  const handleStartManagedOllama = async () => {
    const res = await window.ollamaStudio.startManagedOllama();
    void daemonStateQuery.refetch();
    void localDetectQuery.refetch();
    refreshLibrary();
    return { started: res.started, message: res.message };
  };

  const handleStopManagedOllama = async () => {
    const res = await window.ollamaStudio.stopManagedOllama();
    void daemonStateQuery.refetch();
    refreshLibrary();
    return { stopped: res.stopped, message: res.message };
  };

  // Select the most recent chat session automatically if none is selected
  useEffect(() => {
    const sessions = chatSessionsQuery.data;
    if (!activeChatSessionId && sessions && sessions.length > 0) {
      setActiveChatSessionId(sessions[0].id);
    }
  }, [activeChatSessionId, chatSessionsQuery.data, setActiveChatSessionId]);

  const refreshLibrary = () => {
    void pingQuery.refetch();
    void installedQuery.refetch();
    void runningQuery.refetch();
    void allModelsQuery.refetch();
  };

  const refreshAllConfigData = () => {
    void hostsQuery.refetch();
    void providersQuery.refetch();
    void allModelsQuery.refetch();
    void pingQuery.refetch();
  };

  const handleStartLocalOllama = async () => {
    setIsStartingLocal(true);
    setStartMessage(null);
    try {
      const result = await window.ollamaStudio.startLocalOllama();
      setStartMessage(result.message);
      if (result.started) {
        refreshLibrary();
      }
    } finally {
      setIsStartingLocal(false);
    }
  };

  const handleLoadModel = async (modelName: string) => {
    await window.ollamaStudio.loadModel(modelName, activeHostUrl);
    void runningQuery.refetch();
  };

  const handleUnloadModel = async (modelName: string) => {
    await window.ollamaStudio.unloadModel(modelName, activeHostUrl);
    void runningQuery.refetch();
  };

  const handleDeleteModel = async (modelName: string) => {
    await window.ollamaStudio.deleteModel(modelName, activeHostUrl);
    const [, , inventory] = await Promise.all([
      installedQuery.refetch(),
      runningQuery.refetch(),
      allModelsQuery.refetch()
    ]);
    const { selectedModel: current, setSelectedModel } = useAppStore.getState();
    const providerId = `ollama-host:${activeHostId}`;
    if (current?.providerId === providerId && current.id === modelName) {
      const replacement = inventory.data?.find((model) =>
        model.providerId !== providerId || model.id !== modelName
      );
      setSelectedModel(replacement ?? null);
    }
  };

  const handleNewChat = async () => {
    const md = appSettings.modelDefaults;
    const created = await window.ollamaStudio.createChatSession({
      providerId: selectedModel?.providerId ?? null,
      modelId: selectedModel?.id ?? null,
      systemPrompt: appSettings.chat.defaultSystemPrompt || undefined,
      params: {
        numCtx: md.numCtx,
        temperature: md.temperature,
        topP: md.topP,
        topK: md.topK,
        repeatPenalty: md.repeatPenalty,
        maxTokens: md.maxTokens,
        keepAlive: md.keepAlive
      }
    });
    setActiveChatSessionId(created.id);
    void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
  };

  const handleTogglePinChat = async (session: ChatSessionSummary) => {
    await window.ollamaStudio.updateChatSession(session.id, {
      pinned: !session.pinned
    });
    void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
  };

  const handleRenameChat = async (sessionId: string, newTitle: string) => {
    await window.ollamaStudio.updateChatSession(sessionId, { title: newTitle });
    void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
    void qc.invalidateQueries({ queryKey: ['chat-session', sessionId] });
  };

  const handleDeleteChat = async (sessionId: string) => {
    await window.ollamaStudio.deleteChatSession(sessionId);
    useChatCapabilities.getState().forget(sessionId);
    if (activeChatSessionId === sessionId) {
      setActiveChatSessionId(null);
    }
    void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
  };

  const handleUpdateChatSession = async (patch: {
    systemPrompt?: string;
    params?: Partial<ChatInferenceParams>;
  }) => {
    if (!activeChatSessionId) return;
    await window.ollamaStudio.updateChatSession(activeChatSessionId, patch);
    void qc.invalidateQueries({ queryKey: ['chat-session', activeChatSessionId] });
    void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
  };

  const handleSendChatMessage = async (input: {
    content: string;
    attachments: ChatAttachment[];
    editMessageId?: string;
    regenerateFromMessageId?: string;
  }) => {
    if (!selectedModel) return;

    let targetSessionId = activeChatSessionId;
    if (!targetSessionId) {
      const md = appSettings.modelDefaults;
      const created = await window.ollamaStudio.createChatSession({
        providerId: selectedModel.providerId,
        modelId: selectedModel.id,
        systemPrompt: appSettings.chat.defaultSystemPrompt || undefined,
        params: {
          numCtx: md.numCtx,
          temperature: md.temperature,
          topP: md.topP,
          topK: md.topK,
          repeatPenalty: md.repeatPenalty,
          maxTokens: md.maxTokens,
          keepAlive: md.keepAlive
        }
      });
      targetSessionId = created.id;
      useChatCapabilities.getState().adoptDraft(created.id);
      setActiveChatSessionId(created.id);
    }

    const muted = mutedFor(useChatCapabilities.getState(), targetSessionId);
    const activeMcpServerIds = (mcpServersQuery.data ?? [])
      .filter((srv) => srv.enabled && !muted.servers.includes(srv.id))
      .map((srv) => srv.id);
    const activeSkillIds = (skillsQuery.data ?? [])
      .filter((sk) => sk.enabled && !muted.skills.includes(sk.id))
      .map((sk) => sk.id);

    await window.ollamaStudio.sendChatMessage({
      sessionId: targetSessionId,
      content: input.content,
      attachments: input.attachments,
      providerId: selectedModel.providerId,
      modelId: selectedModel.id,
      hostId: selectedModel.hostId,
      editMessageId: input.editMessageId,
      regenerateFromMessageId: input.regenerateFromMessageId,
      enabledMcpServerIds: activeMcpServerIds,
      enabledSkillIds: activeSkillIds,
      workspaceRootDir: activeProject?.rootPath
    });

    void qc.invalidateQueries({ queryKey: ['chat-session', targetSessionId] });
    void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
  };

  const handleStopChatStream = () => {
    if (activeChatStream) {
      void window.ollamaStudio.stopChatStream(activeChatStream.streamId);
    }
  };

  const handleBranchFromMessage = async (messageId: string) => {
    if (!activeChatSessionId) return;
    const branched = await window.ollamaStudio.branchChatSession(
      activeChatSessionId,
      messageId
    );
    setActiveChatSessionId(branched.id);
    void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
  };

  const installedModels = installedQuery.data ?? [];
  const runningModels = runningQuery.data ?? [];
  const hosts = hostsQuery.data ?? [];
  const providers = providersQuery.data ?? [];
  const activeHost = hosts.find((host) => host.id === activeHostId);

  const handleOpenQuickChat = () => {
    if ('__TAURI_INTERNALS__' in window) {
      void window.ollamaStudio.toggleQuickChatWindow().catch(() => {
        setQuickChatOpen(true);
      });
    } else {
      setQuickChatOpen((prev) => !prev);
    }
  };

  if (isStandaloneQuickChat) {
    return (
      <QuickChatOverlay
        standalone
        allModels={allModelsQuery.data ?? []}
        runningModels={runningModels}
      />
    );
  }

  return (
    <>
    <AppShell
      runtimeInfo={runtimeQuery.data}
      hardwareInfo={hardwareQuery.data}
      pingResult={pingQuery.data}
      activeHost={activeHost}
      runningModels={runningModels}
      allModels={allModelsQuery.data ?? []}
      isLoadingModels={allModelsQuery.isFetching || runningQuery.isFetching}
      isPinging={pingQuery.isFetching}
      pullJobs={pullJobs}
      onRefreshPing={refreshLibrary}
      onRefreshModels={() => {
        void allModelsQuery.refetch();
        void runningQuery.refetch();
      }}
      onLoadModel={handleLoadModel}
      onUnloadModel={handleUnloadModel}
      onOpenCommandPalette={() => setCommandPaletteOpen(true)}
      onOpenQuickChat={handleOpenQuickChat}
      leftSidebarContent={
        <LeftSidebarContent
          activeTab={activeTab}
          hosts={hosts}
          providers={providers}
          installedCount={pingQuery.data?.connected === false ? '—' : installedModels.length}
          runningCount={runningModels.length}
          pullCount={pullJobs.length}
          chatSessions={chatSessionsQuery.data ?? []}
          chatSearch={chatSearch}
          onChatSearchChange={setChatSearch}
          onNewChat={() => void handleNewChat()}
          onRenameChat={handleRenameChat}
          onTogglePinChat={(s) => void handleTogglePinChat(s)}
          onDeleteChat={(id) => void handleDeleteChat(id)}
          projects={projects}
          harnesses={harnesses}
          harnessHealthMap={harnessHealthMap}
          isRefreshingHarnessHealth={harnessHealthQuery.isFetching}
          ptySessions={ptySessions}
          onCreateProject={handleCreateProject}
          onDeleteProject={handleDeleteProject}
          onClosePtySession={handleClosePtySession}
          onRefreshHarnessHealth={() => void harnessHealthQuery.refetch()}
        />
      }
      mainContent={
        <MainWorkspaceContent
          activeHost={activeHost}
          activeTab={activeTab}
          runtimeInfo={runtimeQuery.data}
          hardwareInfo={hardwareQuery.data}
          pingResult={pingQuery.data}
          localStatus={localDetectQuery.data}
          hosts={hosts}
          providers={providers}
          installedModels={installedModels}
          runningModels={runningModels}
          pullJobs={pullJobs}
          isLoadingLibrary={installedQuery.isFetching || runningQuery.isFetching}
          onRefreshLibrary={refreshLibrary}
          onStartLocalOllama={handleStartLocalOllama}
          isStartingLocal={isStartingLocal}
          startMessage={startMessage}
          onLoadModel={handleLoadModel}
          onUnloadModel={handleUnloadModel}
          onDeleteModel={handleDeleteModel}
          onDataChanged={refreshAllConfigData}
          onRefreshHardware={() => {
            void window.ollamaStudio
              .getHardwareInfo(true)
              .then(() => hardwareQuery.refetch());
          }}
          activeChatSession={activeChatSessionQuery.data ?? null}
          chatSessions={chatSessionsQuery.data ?? []}
          onRenameChat={handleRenameChat}
          onSelectChatSession={setActiveChatSessionId}
          onSendChatMessage={handleSendChatMessage}
          onStopChatStream={handleStopChatStream}
          onBranchFromMessage={handleBranchFromMessage}
          activeProject={activeProject}
          activeProjectGitStatus={activeProjectGitQuery.data}
          harnesses={harnesses}
          harnessHealthMap={harnessHealthMap}
          ptySessions={ptySessions}
          onCreateProject={handleCreateProject}
          onHarnessesChanged={() => {
            void harnessesQuery.refetch();
            void harnessHealthQuery.refetch();
          }}
          onRefreshHarnessHealth={() => void harnessHealthQuery.refetch()}
          proxyStatus={proxyStatus}
          trafficLogs={trafficLogs}
          daemonState={daemonStateQuery.data}
          onStartProxy={handleStartProxy}
          onStopProxy={handleStopProxy}
          onUpdateProxyConfig={handleUpdateProxyConfig}
          onClearTrafficLogs={handleClearTrafficLogs}
          onSaveDaemonConfig={handleSaveDaemonConfig}
          onStartManagedOllama={handleStartManagedOllama}
          onStopManagedOllama={handleStopManagedOllama}
        />
      }
      rightSidebarContent={
        <RightInspectorContent
          activeTab={activeTab}
          hardwareInfo={hardwareQuery.data}
          activeChatSession={activeChatSessionQuery.data ?? null}
          activeProject={activeProject}
          activeProjectGitStatus={activeProjectGitQuery.data}
          harnesses={harnesses}
          harnessHealthMap={harnessHealthMap}
          isRefreshingHarnessHealth={harnessHealthQuery.isFetching}
          onModelMutated={refreshLibrary}
          onUpdateChatSession={handleUpdateChatSession}
          onRefreshProjectMeta={() => {
            void activeProjectGitQuery.refetch();
            void qc.invalidateQueries({ queryKey: ['project-files'] });
          }}
          onRefreshHarnessHealth={() => void harnessHealthQuery.refetch()}
        />
      }
    />

    <CommandPalette
      open={commandPaletteOpen}
      onClose={() => setCommandPaletteOpen(false)}
      activeHost={activeHost}
      installedModels={installedModels}
      runningModels={runningModels}
      chatSessions={chatSessionsQuery.data ?? []}
      projects={projects}
      proxyStatus={proxyStatus}
      daemonState={daemonStateQuery.data}
      onNewChat={handleNewChat}
      onLoadModel={handleLoadModel}
      onUnloadModel={handleUnloadModel}
      onUnloadAllModels={async () => {
        await window.ollamaStudio.unloadAllModels(activeHostUrl);
        void runningQuery.refetch();
      }}
      onToggleProxy={async () => {
        if (proxyStatus?.running) {
          await handleStopProxy();
        } else {
          await handleStartProxy();
        }
      }}
      onToggleDaemon={async () => {
        if (daemonStateQuery.data?.managedByStudio) {
          await handleStopManagedOllama();
        } else {
          await handleStartManagedOllama();
        }
      }}
      onRefreshAll={refreshLibrary}
      onOpenQuickChat={handleOpenQuickChat}
    />

    {quickChatOpen && (
      <QuickChatOverlay
        onClose={() => setQuickChatOpen(false)}
        onOpenInMainChat={(sid) => {
          setQuickChatOpen(false);
          setActiveChatSessionId(sid);
          setActiveTab('chat');
          void qc.invalidateQueries({ queryKey: ['chat-sessions'] });
        }}
        allModels={allModelsQuery.data ?? []}
        runningModels={runningModels}
      />
    )}
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <StudioRoot />
    </QueryClientProvider>
  );
}
