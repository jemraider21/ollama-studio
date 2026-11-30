import { create } from 'zustand';
import type { ChatToolCallRecord } from '@shared/types/chat';
import type { AgentActivityStatus, PtySessionInfo } from '@shared/types/harnesses';
import type { NavigationTab, ThemeMode } from '@shared/types/ipc';
import type { PullJob } from '@shared/types/ollama';
import type { InferenceModel } from '@shared/types/providers';
import type {
  ActivityStreamState,
  ProxyStatus,
  TrafficLogEntry
} from '@shared/types/server';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings
} from '@shared/types/settings';
import { applyAppearanceToDocument } from '@renderer/lib/themeEngine';

export type LibrarySubTab = 'installed' | 'pulls';
export type SettingsSubTab =
  | 'general'
  | 'appearance'
  | 'chat'
  | 'mcp'
  | 'skills'
  | 'model-defaults'
  | 'runtime'
  | 'providers'
  | 'hosts'
  | 'developer'
  | 'environment';
export type ServerSubTab = 'loaded' | 'activity' | 'traffic' | 'daemon';

export interface ActiveChatStreamState {
  streamId: string;
  sessionId: string;
  messageId: string;
  content: string;
  thinking: string;
  toolCalls: ChatToolCallRecord[];
}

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
  activeChatSessionId: string | null;
  activeChatStream: ActiveChatStreamState | null;
  activeProjectId: string | null;
  selectedHarnessId: string;
  ptySessions: PtySessionInfo[];
  activePtySessionId: string | null;
  serverSubTab: ServerSubTab;
  proxyStatus: ProxyStatus | null;
  trafficLogs: TrafficLogEntry[];
  selectedTrafficId: string | null;
  activityState: ActivityStreamState;
  appSettings: AppSettings;
  setActiveTab: (tab: NavigationTab) => void;
  toggleTheme: () => void;
  setAppSettings: (settings: AppSettings) => void;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setActiveHost: (hostId: string, hostUrl: string) => void;
  setSelectedModel: (model: InferenceModel | null) => void;
  setSelectedLibraryModelName: (name: string | null) => void;
  setLibrarySubTab: (subTab: LibrarySubTab) => void;
  setDiscoverProviderId: (providerId: string) => void;
  setSettingsSubTab: (subTab: SettingsSubTab) => void;
  setPullJobs: (jobs: PullJob[]) => void;
  setActiveChatSessionId: (sessionId: string | null) => void;
  startChatStream: (
    stream: Omit<ActiveChatStreamState, 'content' | 'thinking' | 'toolCalls'>
  ) => void;
  appendChatStreamDelta: (streamId: string, delta: string) => void;
  appendChatStreamThinking: (streamId: string, thinkingDelta: string) => void;
  upsertChatStreamToolCall: (streamId: string, toolCall: ChatToolCallRecord) => void;
  clearChatStream: (streamId?: string) => void;
  chatDisabledMcpIds: string[];
  chatDisabledSkillIds: string[];
  toggleChatMcpServer: (serverId: string) => void;
  toggleChatSkill: (skillId: string) => void;
  setActiveProjectId: (projectId: string | null) => void;
  setSelectedHarnessId: (harnessId: string) => void;
  addPtySession: (session: PtySessionInfo) => void;
  updatePtySessionStatus: (
    sessionId: string,
    activityStatus: AgentActivityStatus,
    statusReason?: string
  ) => void;
  markPtySessionExited: (sessionId: string, exitCode: number | null) => void;
  removePtySession: (sessionId: string) => void;
  setActivePtySessionId: (sessionId: string | null) => void;
  setServerSubTab: (subTab: ServerSubTab) => void;
  setProxyStatus: (status: ProxyStatus | null) => void;
  setTrafficLogs: (logs: TrafficLogEntry[]) => void;
  setSelectedTrafficId: (id: string | null) => void;
  setActivityState: (state: ActivityStreamState) => void;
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
  settingsSubTab: 'general',
  pullJobs: [],
  activeChatSessionId: null,
  activeChatStream: null,
  chatDisabledMcpIds: [],
  chatDisabledSkillIds: [],
  activeProjectId: null,
  selectedHarnessId: 'opencode',
  ptySessions: [],
  activePtySessionId: null,
  serverSubTab: 'loaded',
  proxyStatus: null,
  trafficLogs: [],
  selectedTrafficId: null,
  activityState: {
    entries: [],
    tailingSystemOllama: false,
    systemTailError: null
  },
  appSettings: DEFAULT_APP_SETTINGS,
  setActiveTab: (activeTab) => set({ activeTab }),
  toggleTheme: () =>
    set((state) => {
      const nextMode: ThemeMode = state.theme === 'dark' ? 'light' : 'dark';
      const nextThemeId = nextMode === 'light' ? 'light-paper' : 'midnight';
      const nextSettings: AppSettings = {
        ...state.appSettings,
        appearance: {
          ...state.appSettings.appearance,
          activeThemeId: nextThemeId
        }
      };
      applyAppearanceToDocument(nextSettings.appearance);
      void window.ollamaStudio.saveAppSettings({
        appearance: { activeThemeId: nextThemeId }
      });
      return { theme: nextMode, appSettings: nextSettings };
    }),
  setAppSettings: (appSettings) =>
    set(() => {
      const preset = applyAppearanceToDocument(appSettings.appearance);
      return { appSettings, theme: preset.mode };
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
  setPullJobs: (pullJobs) => set({ pullJobs }),
  setActiveChatSessionId: (activeChatSessionId) => set({ activeChatSessionId }),
  startChatStream: (stream) =>
    set({
      activeChatStream: { ...stream, content: '', thinking: '', toolCalls: [] }
    }),
  appendChatStreamDelta: (streamId, delta) =>
    set((state) => {
      if (!state.activeChatStream || state.activeChatStream.streamId !== streamId) {
        return state;
      }
      return {
        activeChatStream: {
          ...state.activeChatStream,
          content: state.activeChatStream.content + delta
        }
      };
    }),
  appendChatStreamThinking: (streamId, thinkingDelta) =>
    set((state) => {
      if (!state.activeChatStream || state.activeChatStream.streamId !== streamId) {
        return state;
      }
      return {
        activeChatStream: {
          ...state.activeChatStream,
          thinking: state.activeChatStream.thinking + thinkingDelta
        }
      };
    }),
  upsertChatStreamToolCall: (streamId, toolCall) =>
    set((state) => {
      if (!state.activeChatStream || state.activeChatStream.streamId !== streamId) {
        return state;
      }
      const existingIdx = state.activeChatStream.toolCalls.findIndex(
        (t) => t.id === toolCall.id
      );
      const nextCalls =
        existingIdx >= 0
          ? state.activeChatStream.toolCalls.map((t, idx) =>
              idx === existingIdx ? toolCall : t
            )
          : [...state.activeChatStream.toolCalls, toolCall];
      return {
        activeChatStream: {
          ...state.activeChatStream,
          toolCalls: nextCalls
        }
      };
    }),
  clearChatStream: (streamId) =>
    set((state) => {
      if (streamId && state.activeChatStream?.streamId !== streamId) {
        return state;
      }
      return { activeChatStream: null };
    }),
  toggleChatMcpServer: (serverId) =>
    set((state) => ({
      chatDisabledMcpIds: state.chatDisabledMcpIds.includes(serverId)
        ? state.chatDisabledMcpIds.filter((id) => id !== serverId)
        : [...state.chatDisabledMcpIds, serverId]
    })),
  toggleChatSkill: (skillId) =>
    set((state) => ({
      chatDisabledSkillIds: state.chatDisabledSkillIds.includes(skillId)
        ? state.chatDisabledSkillIds.filter((id) => id !== skillId)
        : [...state.chatDisabledSkillIds, skillId]
    })),
  setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
  setSelectedHarnessId: (selectedHarnessId) => set({ selectedHarnessId }),
  addPtySession: (session) =>
    set((state) => ({
      ptySessions: [...state.ptySessions, session],
      activePtySessionId: session.sessionId
    })),
  updatePtySessionStatus: (sessionId, activityStatus, statusReason) =>
    set((state) => ({
      ptySessions: state.ptySessions.map((s) =>
        s.sessionId === sessionId ? { ...s, activityStatus, statusReason } : s
      )
    })),
  markPtySessionExited: (sessionId, exitCode) =>
    set((state) => ({
      ptySessions: state.ptySessions.map((s) =>
        s.sessionId === sessionId
          ? {
              ...s,
              status: 'exited',
              activityStatus: 'exited',
              statusReason:
                exitCode === 0 ? 'Completed' : `Exited with code ${exitCode ?? 1}`,
              exitCode
            }
          : s
      )
    })),
  removePtySession: (sessionId) =>
    set((state) => {
      const remaining = state.ptySessions.filter((s) => s.sessionId !== sessionId);
      const nextActive =
        state.activePtySessionId === sessionId
          ? (remaining[remaining.length - 1]?.sessionId ?? null)
          : state.activePtySessionId;
      return {
        ptySessions: remaining,
        activePtySessionId: nextActive
      };
    }),
  setActivePtySessionId: (activePtySessionId) => set({ activePtySessionId }),
  setServerSubTab: (serverSubTab) => set({ serverSubTab }),
  setProxyStatus: (proxyStatus) => set({ proxyStatus }),
  setTrafficLogs: (trafficLogs) => set({ trafficLogs }),
  setSelectedTrafficId: (selectedTrafficId) => set({ selectedTrafficId }),
  setActivityState: (activityState) => set({ activityState })
}));
