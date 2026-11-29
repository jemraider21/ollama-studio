import { useEffect, useRef, useState } from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient
} from '@tanstack/react-query';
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
  const pullJobs = useAppStore((s) => s.pullJobs);
  const setPullJobs = useAppStore((s) => s.setPullJobs);

  const [isStartingLocal, setIsStartingLocal] = useState(false);
  const [startMessage, setStartMessage] = useState<string | null>(null);
  const completedCountRef = useRef(0);

  // Initial pull jobs fetch + live IPC progress subscription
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
            void window.ollamaStudio.getHardwareInfo(true).then(() => hardwareQuery.refetch());
          }}
        />
      }
      rightSidebarContent={
        <RightInspectorContent
          activeTab={activeTab}
          hardwareInfo={hardwareQuery.data}
          onModelMutated={refreshLibrary}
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
