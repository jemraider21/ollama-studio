import { create } from 'zustand';
import type { NavigationTab, ThemeMode } from '@shared/types/ipc';
import type { PullJob } from '@shared/types/ollama';
import type { InferenceModel } from '@shared/types/providers';

export type LibrarySubTab = 'installed' | 'running' | 'pulls';
export type SettingsSubTab = 'providers' | 'hosts' | 'environment';

interface AppState {
  activeTab: NavigationTab;
  theme: ThemeMode;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  activeHostId: string;
  activeHostUrl: string;
  selectedModel: InferenceModel | null;
  selectedLibraryModelName: string | null;
  librarySubTab: LibrarySubTab;
  discoverProviderId: string;
  settingsSubTab: SettingsSubTab;
  pullJobs: PullJob[];
  setActiveTab: (tab: NavigationTab) => void;
  toggleTheme: () => void;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setActiveHost: (hostId: string, hostUrl: string) => void;
  setSelectedModel: (model: InferenceModel | null) => void;
  setSelectedLibraryModelName: (name: string | null) => void;
  setLibrarySubTab: (subTab: LibrarySubTab) => void;
  setDiscoverProviderId: (providerId: string) => void;
  setSettingsSubTab: (subTab: SettingsSubTab) => void;
  setPullJobs: (jobs: PullJob[]) => void;
}

export const useAppStore = create<AppState>((set) => ({
  activeTab: 'library',
  theme: 'dark',
  leftSidebarOpen: true,
  rightSidebarOpen: true,
  activeHostId: 'local-default',
  activeHostUrl: 'http://127.0.0.1:11434',
  selectedModel: null,
  selectedLibraryModelName: null,
  librarySubTab: 'installed',
  discoverProviderId: 'ollama-library',
  settingsSubTab: 'providers',
  pullJobs: [],
  setActiveTab: (activeTab) => set({ activeTab }),
  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      return { theme: next };
    }),
  toggleLeftSidebar: () =>
    set((state) => ({ leftSidebarOpen: !state.leftSidebarOpen })),
  toggleRightSidebar: () =>
    set((state) => ({ rightSidebarOpen: !state.rightSidebarOpen })),
  setActiveHost: (activeHostId, activeHostUrl) =>
    set({ activeHostId, activeHostUrl, selectedLibraryModelName: null }),
  setSelectedModel: (selectedModel) => set({ selectedModel }),
  setSelectedLibraryModelName: (selectedLibraryModelName) =>
    set({ selectedLibraryModelName }),
  setLibrarySubTab: (librarySubTab) => set({ librarySubTab }),
  setDiscoverProviderId: (discoverProviderId) => set({ discoverProviderId }),
  setSettingsSubTab: (settingsSubTab) => set({ settingsSubTab }),
  setPullJobs: (pullJobs) => set({ pullJobs })
}));
