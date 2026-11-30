import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_THEME_PRESETS, DEFAULT_APP_SETTINGS } from '@shared/types/settings';
import { SettingsStore } from './settingsStore';

describe('SettingsStore', () => {
  it('returns defaults initially and persists appearance, general, and ollama settings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ollama-studio-settings-'));
    try {
      const store = new SettingsStore(dir);
      expect(store.getSettings()).toEqual(DEFAULT_APP_SETTINGS);

      const saved = store.saveSettings({
        appearance: {
          navPosition: 'bottom',
          fontSizePx: 14,
          uiScalePercent: 120,
          activeThemeId: 'nord'
        },
        general: { autoStartProxy: true, pollIntervalSec: 5 },
        ollama: {
          keepAliveDefault: '30m',
          gpuBackendOverride: 'rocm',
          customEnvVars: { HSA_OVERRIDE_GFX_VERSION: '11.0.0' }
        }
      });

      expect(saved.appearance.navPosition).toBe('bottom');
      expect(saved.appearance.uiScalePercent).toBe(120);
      expect(saved.appearance.activeThemeId).toBe('nord');
      expect(saved.general.autoStartProxy).toBe(true);
      expect(saved.ollama.customEnvVars.HSA_OVERRIDE_GFX_VERSION).toBe('11.0.0');

      const reloaded = new SettingsStore(dir).getSettings();
      expect(reloaded.appearance.fontSizePx).toBe(14);
      expect(reloaded.appearance.uiScalePercent).toBe(120);
      expect(reloaded.ollama.gpuBackendOverride).toBe('rocm');

      const darkCount = BUILTIN_THEME_PRESETS.filter((t) => t.mode === 'dark').length;
      const lightCount = BUILTIN_THEME_PRESETS.filter((t) => t.mode === 'light').length;
      expect(darkCount).toBe(lightCount);
      expect(darkCount).toBe(8);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports creating, updating, and deleting custom theme presets while protecting built-ins', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ollama-studio-themes-'));
    try {
      const store = new SettingsStore(dir);
      const baseColors = BUILTIN_THEME_PRESETS[0].colors;

      expect(() =>
        store.saveCustomTheme({
          id: 'midnight',
          name: 'Overwrite Attempt',
          mode: 'dark',
          builtIn: false,
          colors: baseColors
        })
      ).toThrow();

      const afterSave = store.saveCustomTheme({
        id: 'custom-cyber',
        name: 'Cyber Neon',
        mode: 'dark',
        builtIn: false,
        colors: { ...baseColors, accent: '#ff007c' }
      });
      expect(afterSave.appearance.activeThemeId).toBe('custom-cyber');
      expect(afterSave.appearance.customThemes).toHaveLength(1);

      const afterDelete = store.deleteCustomTheme('custom-cyber');
      expect(afterDelete.appearance.customThemes).toHaveLength(0);
      expect(afterDelete.appearance.activeThemeId).toBe('midnight');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
