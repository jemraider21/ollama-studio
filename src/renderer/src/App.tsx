import { useEffect, useRef, useState } from 'react';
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
import { AppShell } from '@renderer/components/layout/AppShell';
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
  const clearChatStream = useAppStore((s) => s.clearChatStream);

  const [isStartingLocal, setIsStartingLocal] = useState(false);
  const [startMessage, setStartMessage] = useState<string | null>(null);
  const [chatSearch, setChatSearch] = useState('');
  const completedCountRef = useRef(0);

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
    startChatStream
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

  const runningQuery = useQuery({
    queryKey: ['ollama-running', activeHostUrl],
    queryFn: () => window.ollamaStudio.listRunningModels(activeHostUrl),
    enabled: Boolean(pingQuery.data?.connected),
    refetchInterval: 10000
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

  const handleUnloadModel = async (modelName: string) => {
    await window.ollamaStudio.unloadModel(modelName, activeHostUrl);
    void runningQuery.refetch();
  };

  const handleDeleteModel = async (modelName: string) => {
    await window.ollamaStudio.deleteModel(modelName, activeHostUrl);
    void installedQuery.refetch();
    void runningQuery.refetch();
    void allModelsQuery.refetch();
  };

  const handleNewChat = async () => {
    const created = await window.ollamaStudio.createChatSession({
      providerId: selectedModel?.providerId ?? null,
      modelId: selectedModel?.id ?? null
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
      const created = await window.ollamaStudio.createChatSession({
        providerId: selectedModel.providerId,
        modelId: selectedModel.id
      });
      targetSessionId = created.id;
      setActiveChatSessionId(created.id);
    }

    await window.ollamaStudio.sendChatMessage({
      sessionId: targetSessionId,
      content: input.content,
      attachments: input.attachments,
      providerId: selectedModel.providerId,
      modelId: selectedModel.id,
      hostId: selectedModel.hostId,
      editMessageId: input.editMessageId,
      regenerateFromMessageId: input.regenerateFromMessageId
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

  return (
    <AppShell
      runtimeInfo={runtimeQuery.data}
      hardwareInfo={hardwareQuery.data}
      pingResult={pingQuery.data}
      runningModels={runningModels}
      allModels={allModelsQuery.data ?? []}
      isLoadingModels={allModelsQuery.isFetching}
      isPinging={pingQuery.isFetching}
      pullJobs={pullJobs}
      onRefreshPing={refreshLibrary}
      onRefreshModels={() => void allModelsQuery.refetch()}
      leftSidebarContent={
        <LeftSidebarContent
          activeTab={activeTab}
          hosts={hosts}
          providers={providers}
          installedCount={installedModels.length}
          runningCount={runningModels.length}
          pullCount={pullJobs.length}
          chatSessions={chatSessionsQuery.data ?? []}
          chatSearch={chatSearch}
          onChatSearchChange={setChatSearch}
          onNewChat={() => void handleNewChat()}
          onRenameChat={handleRenameChat}
          onTogglePinChat={(s) => void handleTogglePinChat(s)}
          onDeleteChat={(id) => void handleDeleteChat(id)}
        />
      }
      mainContent={
        <MainWorkspaceContent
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
        />
      }
      rightSidebarContent={
        <RightInspectorContent
          activeTab={activeTab}
          hardwareInfo={hardwareQuery.data}
          activeChatSession={activeChatSessionQuery.data ?? null}
          onModelMutated={refreshLibrary}
          onUpdateChatSession={handleUpdateChatSession}
        />
      }
    />
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <StudioRoot />
    </QueryClientProvider>
  );
}
