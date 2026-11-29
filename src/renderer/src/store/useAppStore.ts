import { create } from 'zustand';
import type { NavigationTab, ThemeMode } from '@shared/types/ipc';

interface AppState {
  activeTab: NavigationTab;
  theme: ThemeMode;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  activeHostUrl: string;
  setActiveTab: (tab: NavigationTab) => void;
  toggleTheme: () => void;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setActiveHostUrl: (hostUrl: string) => void;
}

export const useAppStore = create<AppState>((set) => ({
  activeTab: 'discover',
  theme: 'dark',
  leftSidebarOpen: true,
  rightSidebarOpen: true,
  activeHostUrl: 'http://127.0.0.1:11434',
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
  setActiveHostUrl: (activeHostUrl) => set({ activeHostUrl })
}));
