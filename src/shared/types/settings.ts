import type { NavigationTab, ThemeMode } from './ipc';

export type NavBarPosition = 'left' | 'right' | 'top' | 'bottom';
export type UiDensity = 'compact' | 'comfortable' | 'spacious';
export type CornerStyle = 'square' | 'subtle' | 'rounded' | 'custom';
export type OllamaGpuBackendOverride = 'auto' | 'cuda' | 'rocm' | 'vulkan' | 'cpu';

export interface ThemeColors {
  bgCanvas: string;
  bgRail: string;
  bgPanel: string;
  bgElevated: string;
  bgHover: string;
  borderSubtle: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  success: string;
  warning: string;
  danger: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  mode: ThemeMode;
  builtIn: boolean;
  colors: ThemeColors;
}

export interface AppearanceSettings {
  activeThemeId: string;
  customThemes: ThemePreset[];
  uiFontFamily: string;
  monoFontFamily: string;
  fontSizePx: number;
  terminalFontSizePx: number;
  uiScalePercent: number;
  navPosition: NavBarPosition;
  uiDensity: UiDensity;
  cornerStyle: CornerStyle;
  cornerRadiusPx: number;
  showStatusBar: boolean;
}

export interface GeneralSettings {
  defaultLandingTab: Exclude<NavigationTab, 'settings'>;
  autoStartProxy: boolean;
  autoTailSystemOllama: boolean;
  confirmBeforeModelDelete: boolean;
  pollIntervalSec: number;
}

export interface ChatBehaviorSettings {
  defaultSystemPrompt: string;
  enterToSend: boolean;
  expandThinkingByDefault: boolean;
  showMessageMetrics: boolean;
}

export interface ModelDefaultsSettings {
  numCtx: number;
  temperature: number;
  topP: number;
  topK: number;
  repeatPenalty: number;
  maxTokens: number | null;
  keepAlive: string;
}

export interface DeveloperSettings {
  showDebugLogsByDefault: boolean;
  expandJsonPayloadsByDefault: boolean;
  autoStartProxyOnLaunch: boolean;
  autoTailSystemOllamaOnLaunch: boolean;
  enableOllamaDebugLogs: boolean;
}

export interface OllamaEngineSettings {
  activeRuntimeId: string; // 'system' or a downloaded runtime id
  customModelsDir: string;
  keepAliveDefault: string;
  gpuBackendOverride: OllamaGpuBackendOverride;
  enableDebugLogs: boolean;
  customEnvVars: Record<string, string>;
}

export interface DesktopAutomationSettings {
  enableTrayIcon: boolean;
  minimizeToTrayOnClose: boolean;
  quickChatHotkey: string;
  telemetryEnabled: boolean;
  telemetryPollIntervalSec: number;
  idleAutoUnloadEnabled: boolean;
  idleAutoUnloadMinutes: number;
  gameModeAutoUnloadEnabled: boolean;
}

export interface ProfileImportSummary {
  schemaVersion: number;
  settingsRestored: boolean;
  hostsImported: number;
  mcpServersImported: number;
  skillsImported: number;
  customHarnessesImported: number;
  daemonRestored: boolean;
  proxyRestored: boolean;
  warnings: string[];
}

export interface AppSettings {
  appearance: AppearanceSettings;
  general: GeneralSettings;
  chat: ChatBehaviorSettings;
  modelDefaults: ModelDefaultsSettings;
  developer: DeveloperSettings;
  ollama: OllamaEngineSettings;
  desktop: DesktopAutomationSettings;
}

export interface InstalledOllamaRuntime {
  id: string;
  name: string;
  version: string;
  flavor: 'system' | 'standard' | 'rocm' | 'arm64' | 'jetpack';
  arch: string;
  binaryPath: string;
  libDir?: string | null;
  sizeBytes?: number;
  installedAt?: string;
  isSystem: boolean;
}

export interface RemoteOllamaReleaseAsset {
  id: string; // e.g. v0.6.8-standard
  version: string;
  tagName: string;
  releaseName: string;
  publishedAt: string;
  prerelease: boolean;
  flavor: 'standard' | 'rocm' | 'arm64' | 'jetpack';
  flavorLabel: string;
  arch: string;
  baseArchive?: { assetName: string; downloadUrl: string; sizeBytes: number };
  assetName: string;
  downloadUrl: string;
  sizeBytes: number;
}

export interface RuntimeDownloadProgress {
  id: string;
  version: string;
  flavorLabel: string;
  status: 'downloading' | 'extracting' | 'completed' | 'cancelled' | 'error';
  statusText: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  error?: string;
}

export const BUILTIN_THEME_PRESETS: ThemePreset[] = [
  {
    id: 'midnight',
    name: 'Midnight Studio',
    mode: 'dark',
    builtIn: true,
    colors: {
      bgCanvas: '#0b0d12',
      bgRail: '#090b10',
      bgPanel: '#11151e',
      bgElevated: '#171c28',
      bgHover: '#1e2535',
      borderSubtle: '#232a3a',
      borderStrong: '#323c52',
      textPrimary: '#e6ebf5',
      textSecondary: '#97a3ba',
      textMuted: '#66738c',
      accent: '#4f8cff',
      success: '#22c55e',
      warning: '#eab308',
      danger: '#ef4444'
    }
  },
  {
    id: 'lm-obsidian',
    name: 'LM Obsidian',
    mode: 'dark',
    builtIn: true,
    colors: {
      bgCanvas: '#0e0e11',
      bgRail: '#09090b',
      bgPanel: '#141418',
      bgElevated: '#1c1c22',
      bgHover: '#26262f',
      borderSubtle: '#272730',
      borderStrong: '#3a3a47',
      textPrimary: '#f4f4f5',
      textSecondary: '#a1a1aa',
      textMuted: '#71717a',
      accent: '#8b5cf6',
      success: '#22c55e',
      warning: '#f59e0b',
      danger: '#ef4444'
    }
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    mode: 'dark',
    builtIn: true,
    colors: {
      bgCanvas: '#11111b',
      bgRail: '#181825',
      bgPanel: '#1e1e2e',
      bgElevated: '#313244',
      bgHover: '#45475a',
      borderSubtle: '#313244',
      borderStrong: '#585b70',
      textPrimary: '#cdd6f4',
      textSecondary: '#bac2de',
      textMuted: '#7f849c',
      accent: '#89b4fa',
      success: '#a6e3a1',
      warning: '#f9e2af',
      danger: '#f38ba8'
    }
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    mode: 'dark',
    builtIn: true,
    colors: {
      bgCanvas: '#16161e',
      bgRail: '#13131a',
      bgPanel: '#1a1b26',
      bgElevated: '#24283b',
      bgHover: '#2f3549',
      borderSubtle: '#292e42',
      borderStrong: '#414868',
      textPrimary: '#c0caf5',
      textSecondary: '#a9b1d6',
      textMuted: '#565f89',
      accent: '#7aa2f7',
      success: '#9ece6a',
      warning: '#e0af68',
      danger: '#f7768e'
    }
  },
  {
    id: 'nord',
    name: 'Nord Polar',
    mode: 'dark',
    builtIn: true,
    colors: {
      bgCanvas: '#242933',
      bgRail: '#1f242d',
      bgPanel: '#2e3440',
      bgElevated: '#3b4252',
      bgHover: '#434c5e',
      borderSubtle: '#3b4252',
      borderStrong: '#4c566a',
      textPrimary: '#eceff4',
      textSecondary: '#d8dee9',
      textMuted: '#8892a8',
      accent: '#88c0d0',
      success: '#a3be8c',
      warning: '#ebcb8b',
      danger: '#bf616a'
    }
  },
  {
    id: 'dracula',
    name: 'Dracula',
    mode: 'dark',
    builtIn: true,
    colors: {
      bgCanvas: '#1e1f29',
      bgRail: '#191a21',
      bgPanel: '#282a36',
      bgElevated: '#343746',
      bgHover: '#44475a',
      borderSubtle: '#3b3e4f',
      borderStrong: '#6272a4',
      textPrimary: '#f8f8f2',
      textSecondary: '#cbd0e6',
      textMuted: '#7c88b8',
      accent: '#bd93f9',
      success: '#50fa7b',
      warning: '#f1fa8c',
      danger: '#ff5555'
    }
  },
  {
    id: 'gruvbox-dark',
    name: 'Gruvbox Dark',
    mode: 'dark',
    builtIn: true,
    colors: {
      bgCanvas: '#1d2021',
      bgRail: '#17191a',
      bgPanel: '#282828',
      bgElevated: '#3c3836',
      bgHover: '#504945',
      borderSubtle: '#3c3836',
      borderStrong: '#665c54',
      textPrimary: '#ebdbb2',
      textSecondary: '#d5c4a1',
      textMuted: '#928374',
      accent: '#fe8019',
      success: '#b8bb26',
      warning: '#fabd2f',
      danger: '#fb4934'
    }
  },
  {
    id: 'emerald-terminal',
    name: 'Matrix Terminal',
    mode: 'dark',
    builtIn: true,
    colors: {
      bgCanvas: '#060c09',
      bgRail: '#040806',
      bgPanel: '#0b1410',
      bgElevated: '#122019',
      bgHover: '#192d23',
      borderSubtle: '#1a3326',
      borderStrong: '#274d3a',
      textPrimary: '#e2f7ec',
      textSecondary: '#8ec4a8',
      textMuted: '#54826a',
      accent: '#10b981',
      success: '#34d399',
      warning: '#f59e0b',
      danger: '#f87171'
    }
  },
  {
    id: 'light-paper',
    name: 'Daylight Paper',
    mode: 'light',
    builtIn: true,
    colors: {
      bgCanvas: '#f4f6fa',
      bgRail: '#eaeef5',
      bgPanel: '#ffffff',
      bgElevated: '#f1f4f9',
      bgHover: '#e5eaf3',
      borderSubtle: '#d8dfec',
      borderStrong: '#bcc7dc',
      textPrimary: '#121826',
      textSecondary: '#4a5568',
      textMuted: '#718096',
      accent: '#2563eb',
      success: '#16a34a',
      warning: '#ca8a04',
      danger: '#dc2626'
    }
  },
  {
    id: 'catppuccin-latte',
    name: 'Catppuccin Latte',
    mode: 'light',
    builtIn: true,
    colors: {
      bgCanvas: '#e6e9ef',
      bgRail: '#dce0e8',
      bgPanel: '#eff1f5',
      bgElevated: '#e6e9ef',
      bgHover: '#ccd0da',
      borderSubtle: '#ccd0da',
      borderStrong: '#acb0be',
      textPrimary: '#4c4f69',
      textSecondary: '#5c5f77',
      textMuted: '#7c7f93',
      accent: '#1e66f5',
      success: '#40a02b',
      warning: '#df8e1d',
      danger: '#d20f39'
    }
  },
  {
    id: 'tokyo-day',
    name: 'Tokyo Day',
    mode: 'light',
    builtIn: true,
    colors: {
      bgCanvas: '#e1e2e7',
      bgRail: '#d5d6db',
      bgPanel: '#eceef3',
      bgElevated: '#dfe1e8',
      bgHover: '#cfd2de',
      borderSubtle: '#c4c8da',
      borderStrong: '#a8aecb',
      textPrimary: '#3760bf',
      textSecondary: '#4b587c',
      textMuted: '#6e7b9e',
      accent: '#2e7de9',
      success: '#587539',
      warning: '#8c6c3e',
      danger: '#f52a65'
    }
  },
  {
    id: 'nord-snow',
    name: 'Nord Snow Storm',
    mode: 'light',
    builtIn: true,
    colors: {
      bgCanvas: '#e5e9f0',
      bgRail: '#d8dee9',
      bgPanel: '#eceff4',
      bgElevated: '#e2e7f0',
      bgHover: '#d3dbe8',
      borderSubtle: '#cfd7e6',
      borderStrong: '#b4c0d4',
      textPrimary: '#2e3440',
      textSecondary: '#434c5e',
      textMuted: '#6c7a96',
      accent: '#5e81ac',
      success: '#5f8756',
      warning: '#c08b30',
      danger: '#bf616a'
    }
  },
  {
    id: 'gruvbox-light',
    name: 'Gruvbox Light',
    mode: 'light',
    builtIn: true,
    colors: {
      bgCanvas: '#f2e5bc',
      bgRail: '#ebdbb2',
      bgPanel: '#fbf1c7',
      bgElevated: '#f2e5bc',
      bgHover: '#e5d5a7',
      borderSubtle: '#d5c4a1',
      borderStrong: '#bdae93',
      textPrimary: '#3c3836',
      textSecondary: '#504945',
      textMuted: '#7c6f64',
      accent: '#d65d0e',
      success: '#79740e',
      warning: '#b57614',
      danger: '#cc241d'
    }
  },
  {
    id: 'solarized-light',
    name: 'Solarized Light',
    mode: 'light',
    builtIn: true,
    colors: {
      bgCanvas: '#eee8d5',
      bgRail: '#e4ddc8',
      bgPanel: '#fdf6e3',
      bgElevated: '#f3ecd8',
      bgHover: '#e6dec6',
      borderSubtle: '#d9d0b8',
      borderStrong: '#c2b89e',
      textPrimary: '#073642',
      textSecondary: '#586e75',
      textMuted: '#839496',
      accent: '#268bd2',
      success: '#859900',
      warning: '#b58900',
      danger: '#dc322f'
    }
  },
  {
    id: 'alucard-light',
    name: 'Alucard Violet',
    mode: 'light',
    builtIn: true,
    colors: {
      bgCanvas: '#f4f2f9',
      bgRail: '#eae6f3',
      bgPanel: '#fcfbfe',
      bgElevated: '#f1edf8',
      bgHover: '#e6dff2',
      borderSubtle: '#dcd4eb',
      borderStrong: '#c2b5db',
      textPrimary: '#242130',
      textSecondary: '#4d4663',
      textMuted: '#7a7196',
      accent: '#7c3aed',
      success: '#16a34a',
      warning: '#d97706',
      danger: '#dc2626'
    }
  },
  {
    id: 'mint-studio',
    name: 'Mint Studio',
    mode: 'light',
    builtIn: true,
    colors: {
      bgCanvas: '#edf5f1',
      bgRail: '#e1eee7',
      bgPanel: '#f7fbf9',
      bgElevated: '#eaf4ef',
      bgHover: '#dceddf',
      borderSubtle: '#cde2d6',
      borderStrong: '#a7cbb8',
      textPrimary: '#122920',
      textSecondary: '#2d5243',
      textMuted: '#5a8070',
      accent: '#059669',
      success: '#10b981',
      warning: '#d97706',
      danger: '#dc2626'
    }
  }
];

export const UI_FONT_PRESETS = [
  {
    label: 'Inter / System Sans (Default)',
    value: "'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
  },
  {
    label: 'Cantarell / GNOME Sans',
    value: "'Cantarell', 'Noto Sans', ui-sans-serif, system-ui, sans-serif"
  },
  {
    label: 'Ubuntu / Humanist Sans',
    value: "'Ubuntu', 'Noto Sans', ui-sans-serif, system-ui, sans-serif"
  },
  {
    label: 'IBM Plex Sans',
    value: "'IBM Plex Sans', ui-sans-serif, system-ui, sans-serif"
  },
  {
    label: 'Monospace UI',
    value: "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, monospace"
  }
];

export const MONO_FONT_PRESETS = [
  {
    label: 'JetBrains Mono (Default)',
    value: "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, monospace"
  },
  {
    label: 'Fira Code',
    value: "'Fira Code', 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace"
  },
  {
    label: 'Cascadia Code / CaskaydiaCove',
    value: "'Cascadia Code', 'CaskaydiaCove Nerd Font', ui-monospace, monospace"
  },
  {
    label: 'Hack',
    value: "'Hack', 'DejaVu Sans Mono', ui-monospace, monospace"
  },
  {
    label: 'Source Code Pro',
    value: "'Source Code Pro', ui-monospace, SFMono-Regular, monospace"
  },
  {
    label: 'System Monospace',
    value: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
  }
];

export const DEFAULT_APP_SETTINGS: AppSettings = {
  appearance: {
    activeThemeId: 'midnight',
    customThemes: [],
    uiFontFamily: UI_FONT_PRESETS[0].value,
    monoFontFamily: MONO_FONT_PRESETS[0].value,
    fontSizePx: 13,
    terminalFontSizePx: 13,
    uiScalePercent: 100,
    navPosition: 'left',
    uiDensity: 'comfortable',
    cornerStyle: 'rounded',
    cornerRadiusPx: 10,
    showStatusBar: true
  },
  general: {
    defaultLandingTab: 'library',
    autoStartProxy: false,
    autoTailSystemOllama: false,
    confirmBeforeModelDelete: true,
    pollIntervalSec: 10
  },
  chat: {
    defaultSystemPrompt: '',
    enterToSend: true,
    expandThinkingByDefault: false,
    showMessageMetrics: true
  },
  modelDefaults: {
    numCtx: 8192,
    temperature: 0.7,
    topP: 0.9,
    topK: 40,
    repeatPenalty: 1.1,
    maxTokens: null,
    keepAlive: '5m'
  },
  developer: {
    showDebugLogsByDefault: true,
    expandJsonPayloadsByDefault: false,
    autoStartProxyOnLaunch: false,
    autoTailSystemOllamaOnLaunch: false,
    enableOllamaDebugLogs: false
  },
  ollama: {
    activeRuntimeId: 'system',
    customModelsDir: '',
    keepAliveDefault: '5m',
    gpuBackendOverride: 'auto',
    enableDebugLogs: false,
    customEnvVars: {}
  },
  desktop: {
    enableTrayIcon: true,
    minimizeToTrayOnClose: false,
    quickChatHotkey: 'Alt+Space',
    telemetryEnabled: true,
    telemetryPollIntervalSec: 3,
    idleAutoUnloadEnabled: false,
    idleAutoUnloadMinutes: 15,
    gameModeAutoUnloadEnabled: false
  }
};
