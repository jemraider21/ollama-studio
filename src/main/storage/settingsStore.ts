import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import {
  BUILTIN_THEME_PRESETS,
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ThemePreset
} from '@shared/types/settings';
import { resolveXdgPaths } from '../env/runtime';

export interface AppSettingsPatch {
  appearance?: Partial<AppSettings['appearance']>;
  general?: Partial<AppSettings['general']>;
  chat?: Partial<AppSettings['chat']>;
  modelDefaults?: Partial<AppSettings['modelDefaults']>;
  developer?: Partial<AppSettings['developer']>;
  ollama?: Partial<AppSettings['ollama']>;
  desktop?: Partial<AppSettings['desktop']>;
}

function cloneDefaultSettings(): AppSettings {
  return {
    appearance: {
      ...DEFAULT_APP_SETTINGS.appearance,
      customThemes: []
    },
    general: { ...DEFAULT_APP_SETTINGS.general },
    chat: { ...DEFAULT_APP_SETTINGS.chat },
    modelDefaults: { ...DEFAULT_APP_SETTINGS.modelDefaults },
    developer: { ...DEFAULT_APP_SETTINGS.developer },
    ollama: {
      ...DEFAULT_APP_SETTINGS.ollama,
      customEnvVars: {}
    },
    desktop: { ...DEFAULT_APP_SETTINGS.desktop }
  };
}

export class SettingsStore {
  private readonly configDir: string;
  private readonly filePath: string;

  constructor(configDir?: string) {
    this.configDir = configDir ?? resolveXdgPaths().configDir;
    this.filePath = join(this.configDir, 'settings.json');
  }

  private persist(settings: AppSettings): void {
    mkdirSync(this.configDir, { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(settings, null, 2), 'utf-8');
  }

  getSettings(): AppSettings {
    const defaults = cloneDefaultSettings();
    if (!existsSync(this.filePath)) {
      return defaults;
    }

    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8')) as Partial<AppSettings>;
      return {
        appearance: {
          ...defaults.appearance,
          ...(parsed.appearance ?? {}),
          customThemes: Array.isArray(parsed.appearance?.customThemes)
            ? parsed.appearance.customThemes.map((t) => ({ ...t, builtIn: false }))
            : []
        },
        general: {
          ...defaults.general,
          ...(parsed.general ?? {})
        },
        chat: {
          ...defaults.chat,
          ...(parsed.chat ?? {})
        },
        modelDefaults: {
          ...defaults.modelDefaults,
          ...(parsed.modelDefaults ?? {})
        },
        developer: {
          ...defaults.developer,
          ...(parsed.developer ?? {})
        },
        ollama: {
          ...defaults.ollama,
          ...(parsed.ollama ?? {}),
          customEnvVars:
            parsed.ollama?.customEnvVars && typeof parsed.ollama.customEnvVars === 'object'
              ? { ...parsed.ollama.customEnvVars }
              : {}
        },
        desktop: {
          ...defaults.desktop,
          ...(parsed.desktop ?? {})
        }
      };
    } catch {
      return defaults;
    }
  }

  saveSettings(patch: AppSettingsPatch): AppSettings {
    const current = this.getSettings();
    const next: AppSettings = {
      appearance: {
        ...current.appearance,
        ...(patch.appearance ?? {})
      },
      general: {
        ...current.general,
        ...(patch.general ?? {})
      },
      chat: {
        ...current.chat,
        ...(patch.chat ?? {})
      },
      modelDefaults: {
        ...current.modelDefaults,
        ...(patch.modelDefaults ?? {})
      },
      developer: {
        ...current.developer,
        ...(patch.developer ?? {})
      },
      ollama: {
        ...current.ollama,
        ...(patch.ollama ?? {})
      },
      desktop: {
        ...current.desktop,
        ...(patch.desktop ?? {})
      }
    };
    this.persist(next);
    return next;
  }

  resetSettings(): AppSettings {
    const defaults = cloneDefaultSettings();
    this.persist(defaults);
    return defaults;
  }

  saveCustomTheme(preset: ThemePreset): AppSettings {
    const current = this.getSettings();
    const id = preset.id.trim();
    if (!id) {
      throw new Error('Theme preset id is required');
    }
    if (BUILTIN_THEME_PRESETS.some((b) => b.id === id)) {
      throw new Error('Cannot overwrite a built-in theme preset (clone it with a new ID).');
    }

    const sanitized: ThemePreset = {
      ...preset,
      id,
      name: preset.name.trim() || 'Custom Theme',
      builtIn: false
    };

    const existing = [...current.appearance.customThemes];
    const idx = existing.findIndex((t) => t.id === id);
    if (idx >= 0) {
      existing[idx] = sanitized;
    } else {
      existing.push(sanitized);
    }

    return this.saveSettings({
      appearance: {
        customThemes: existing,
        activeThemeId: sanitized.id
      }
    });
  }

  deleteCustomTheme(themeId: string): AppSettings {
    const current = this.getSettings();
    const remaining = current.appearance.customThemes.filter((t) => t.id !== themeId);
    const nextActive =
      current.appearance.activeThemeId === themeId
        ? DEFAULT_APP_SETTINGS.appearance.activeThemeId
        : current.appearance.activeThemeId;

    return this.saveSettings({
      appearance: {
        customThemes: remaining,
        activeThemeId: nextActive
      }
    });
  }
}
