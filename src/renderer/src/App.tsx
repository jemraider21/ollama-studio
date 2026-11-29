import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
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
  const activeTab = useAppStore((state) => state.activeTab);
  const activeHostUrl = useAppStore((state) => state.activeHostUrl);

  const runtimeQuery = useQuery({
    queryKey: ['runtime-info'],
    queryFn: () => window.ollamaStudio.getRuntimeInfo()
  });

  const pingQuery = useQuery({
    queryKey: ['ollama-ping', activeHostUrl],
    queryFn: () => window.ollamaStudio.pingOllama(activeHostUrl),
    refetchInterval: 15000
  });

  return (
    <AppShell
      runtimeInfo={runtimeQuery.data}
      pingResult={pingQuery.data}
      isPinging={pingQuery.isFetching}
      onRefreshPing={() => void pingQuery.refetch()}
      leftSidebarContent={<LeftSidebarContent activeTab={activeTab} />}
      mainContent={
        <MainWorkspaceContent
          activeTab={activeTab}
          runtimeInfo={runtimeQuery.data}
          pingResult={pingQuery.data}
        />
      }
      rightSidebarContent={<RightInspectorContent runtimeInfo={runtimeQuery.data} />}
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
