import {
  BUILTIN_THEME_PRESETS,
  type AppearanceSettings,
  type ThemePreset
} from '@shared/types/settings';

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `rgba(79, 140, 255, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function resolveThemePreset(appearance: AppearanceSettings): ThemePreset {
  const all = [...BUILTIN_THEME_PRESETS, ...appearance.customThemes];
  return (
    all.find((t) => t.id === appearance.activeThemeId) ?? BUILTIN_THEME_PRESETS[0]
  );
}

export function applyAppearanceToDocument(appearance: AppearanceSettings): ThemePreset {
  const preset = resolveThemePreset(appearance);
  const root = document.documentElement;

  root.setAttribute('data-theme', preset.mode);
  root.setAttribute('data-density', appearance.uiDensity);

  const c = preset.colors;
  root.style.setProperty('--bg-canvas', c.bgCanvas);
  root.style.setProperty('--bg-rail', c.bgRail);
  root.style.setProperty('--bg-panel', c.bgPanel);
  root.style.setProperty('--bg-elevated', c.bgElevated);
  root.style.setProperty('--bg-hover', c.bgHover);
  root.style.setProperty('--border-subtle', c.borderSubtle);
  root.style.setProperty('--border-strong', c.borderStrong);
  root.style.setProperty('--text-primary', c.textPrimary);
  root.style.setProperty('--text-secondary', c.textSecondary);
  root.style.setProperty('--text-muted', c.textMuted);
  root.style.setProperty('--accent', c.accent);
  root.style.setProperty(
    '--accent-soft',
    hexToRgba(c.accent, preset.mode === 'light' ? 0.12 : 0.16)
  );
  root.style.setProperty('--success', c.success);
  root.style.setProperty('--warning', c.warning);
  root.style.setProperty('--danger', c.danger);

  root.style.setProperty('--font-ui', appearance.uiFontFamily);
  root.style.setProperty('--font-mono', appearance.monoFontFamily);
  root.style.setProperty(
    '--font-size-ui',
    `${Math.max(11, Math.min(16, Math.round(appearance.fontSizePx || 13)))}px`
  );

  // Corner Radius tokens (drives Tailwind v4 rounded-* utilities live across the app)
  const r =
    appearance.cornerStyle === 'square'
      ? 0
      : appearance.cornerStyle === 'subtle'
        ? 4
        : appearance.cornerStyle === 'rounded'
          ? 10
          : Math.max(0, Math.min(20, Math.round(appearance.cornerRadiusPx ?? 10)));

  root.style.setProperty('--radius-base', `${Math.max(0, Math.round(r * 0.45))}px`);
  root.style.setProperty('--radius-xs', `${Math.max(0, Math.round(r * 0.25))}px`);
  root.style.setProperty('--radius-sm', `${Math.max(0, Math.round(r * 0.45))}px`);
  root.style.setProperty('--radius-md', `${Math.max(0, Math.round(r * 0.7))}px`);
  root.style.setProperty('--radius-lg', `${r}px`);
  root.style.setProperty('--radius-xl', `${Math.round(r * 1.25)}px`);
  root.style.setProperty('--radius-2xl', `${Math.round(r * 1.6)}px`);

  // Global Electron UI Zoom Scale (85% - 140%)
  const clampedScale = Math.max(85, Math.min(140, Math.round(appearance.uiScalePercent || 100)));
  if (typeof window !== 'undefined') {
    window.ollamaStudio?.setUiZoomFactor?.(clampedScale / 100);
  }

  return preset;
}

export function buildXtermTheme(preset: ThemePreset) {
  const isLight = preset.mode === 'light';
  return {
    background: preset.colors.bgRail,
    foreground: preset.colors.textPrimary,
    cursor: preset.colors.accent,
    selectionBackground: hexToRgba(preset.colors.accent, isLight ? 0.22 : 0.3),
    black: isLight ? '#1f2937' : '#11151e',
    red: preset.colors.danger,
    green: preset.colors.success,
    yellow: preset.colors.warning,
    blue: preset.colors.accent,
    magenta: isLight ? '#9333ea' : '#c084fc',
    cyan: isLight ? '#0891b2' : '#22d3ee',
    white: isLight ? '#f4f6fa' : preset.colors.textPrimary
  };
}
