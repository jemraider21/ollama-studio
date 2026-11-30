import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Layout,
  Palette,
  Plus,
  Save,
  Trash2,
  Type,
  Upload,
  X,
  ZoomIn
} from 'lucide-react';
import {
  BUILTIN_THEME_PRESETS,
  MONO_FONT_PRESETS,
  UI_FONT_PRESETS,
  type CornerStyle,
  type NavBarPosition,
  type ThemeColors,
  type ThemePreset,
  type UiDensity
} from '@shared/types/settings';
import { cn } from '@renderer/lib/cn';
import { applyAppearanceToDocument, resolveThemePreset } from '@renderer/lib/themeEngine';
import { useAppStore } from '@renderer/store/useAppStore';

const COLOR_FIELDS: Array<{ key: keyof ThemeColors; label: string }> = [
  { key: 'bgCanvas', label: 'Canvas' },
  { key: 'bgRail', label: 'Nav Rail' },
  { key: 'bgPanel', label: 'Panels' },
  { key: 'bgElevated', label: 'Cards / Inputs' },
  { key: 'bgHover', label: 'Hover' },
  { key: 'borderSubtle', label: 'Border Subtle' },
  { key: 'borderStrong', label: 'Border Strong' },
  { key: 'textPrimary', label: 'Text Primary' },
  { key: 'textSecondary', label: 'Text Secondary' },
  { key: 'textMuted', label: 'Text Muted' },
  { key: 'accent', label: 'Accent' },
  { key: 'success', label: 'Success' },
  { key: 'warning', label: 'Warning' },
  { key: 'danger', label: 'Danger' }
];

const NAV_POSITIONS: Array<{ id: NavBarPosition; label: string; desc: string }> = [
  { id: 'left', label: 'Left Rail', desc: 'Classic vertical icon rail on the left' },
  { id: 'right', label: 'Right Rail', desc: 'Vertical icon rail docked on the right' },
  { id: 'top', label: 'Top Bar', desc: 'Horizontal navigation bar across the top' },
  { id: 'bottom', label: 'Bottom Dock', desc: 'Horizontal dock along the bottom' }
];

const CORNER_PRESETS: Array<{
  id: Exclude<CornerStyle, 'custom'>;
  label: string;
  radiusPx: number;
  desc: string;
}> = [
  { id: 'square', label: 'Square', radiusPx: 0, desc: '0px crisp edges' },
  { id: 'subtle', label: 'Slightly Rounded', radiusPx: 4, desc: '4px subtle corners' },
  { id: 'rounded', label: 'Rounded', radiusPx: 10, desc: '10px modern cards' }
];

const UI_SCALE_PRESETS = [
  { percent: 90, label: '90%', desc: 'Compact' },
  { percent: 100, label: '100%', desc: 'Default' },
  { percent: 110, label: '110%', desc: 'Large' },
  { percent: 120, label: '120%', desc: 'Larger' },
  { percent: 130, label: '130%', desc: 'Extra Large' }
];

export function AppearanceSettingsTab() {
  const appSettings = useAppStore((s) => s.appSettings);
  const setAppSettings = useAppStore((s) => s.setAppSettings);
  const appearance = appSettings.appearance;
  const activePreset = resolveThemePreset(appearance);

  const [themeFilter, setThemeFilter] = useState<'all' | 'dark' | 'light' | 'custom'>('all');
  const [editingTheme, setEditingTheme] = useState<ThemePreset | null>(null);
  const [importJsonOpen, setImportJsonOpen] = useState(false);
  const [importDraft, setImportDraft] = useState('');
  const [themeNotice, setThemeNotice] = useState<string | null>(null);

  const updateAppearance = async (
    patch: Partial<typeof appearance>
  ): Promise<void> => {
    const saved = await window.ollamaStudio.saveAppSettings({ appearance: patch });
    setAppSettings(saved);
  };

  const startNewThemeFrom = (source: ThemePreset, isClone: boolean) => {
    const id = isClone
      ? `custom-${source.id}-${Date.now().toString(36).slice(-4)}`
      : source.id;
    const draft: ThemePreset = {
      id,
      name: isClone ? `${source.name} (Custom)` : source.name,
      mode: source.mode,
      builtIn: false,
      colors: { ...source.colors }
    };
    setEditingTheme(draft);
    // Live-preview immediately
    applyAppearanceToDocument({
      ...appearance,
      activeThemeId: draft.id,
      customThemes: [
        ...appearance.customThemes.filter((t) => t.id !== draft.id),
        draft
      ]
    });
  };

  const handleEditColor = (key: keyof ThemeColors, value: string) => {
    if (!editingTheme) return;
    const next: ThemePreset = {
      ...editingTheme,
      colors: { ...editingTheme.colors, [key]: value }
    };
    setEditingTheme(next);
    applyAppearanceToDocument({
      ...appearance,
      activeThemeId: next.id,
      customThemes: [
        ...appearance.customThemes.filter((t) => t.id !== next.id),
        next
      ]
    });
  };

  const handleSaveCustomTheme = async () => {
    if (!editingTheme) return;
    const saved = await window.ollamaStudio.saveCustomTheme(editingTheme);
    setAppSettings(saved);
    setEditingTheme(null);
    setThemeNotice(`Saved custom theme "${editingTheme.name}"`);
    setTimeout(() => setThemeNotice(null), 3000);
  };

  const handleCancelEdit = () => {
    setEditingTheme(null);
    applyAppearanceToDocument(appearance);
  };

  const handleExportTheme = (preset: ThemePreset) => {
    void window.ollamaStudio.writeClipboardText(JSON.stringify(preset, null, 2));
    setThemeNotice(`Copied "${preset.name}" JSON to clipboard`);
    setTimeout(() => setThemeNotice(null), 2500);
  };

  const handleImportTheme = async () => {
    try {
      const parsed = JSON.parse(importDraft) as Partial<ThemePreset>;
      if (!parsed.colors || typeof parsed.colors !== 'object') {
        throw new Error('JSON must include a "colors" object.');
      }
      const preset: ThemePreset = {
        id: `custom-import-${Date.now().toString(36).slice(-4)}`,
        name: parsed.name?.trim() || 'Imported Theme',
        mode: parsed.mode === 'light' ? 'light' : 'dark',
        builtIn: false,
        colors: {
          ...BUILTIN_THEME_PRESETS[0].colors,
          ...parsed.colors
        }
      };
      const saved = await window.ollamaStudio.saveCustomTheme(preset);
      setAppSettings(saved);
      setImportDraft('');
      setImportJsonOpen(false);
      setThemeNotice(`Imported theme "${preset.name}"`);
      setTimeout(() => setThemeNotice(null), 3000);
    } catch (err) {
      setThemeNotice(
        err instanceof Error ? `Invalid theme JSON: ${err.message}` : 'Invalid JSON'
      );
    }
  };

  const allThemes = [...BUILTIN_THEME_PRESETS, ...appearance.customThemes];
  const darkCount = allThemes.filter((t) => t.mode === 'dark').length;
  const lightCount = allThemes.filter((t) => t.mode === 'light').length;
  const visibleThemes = allThemes.filter((t) => {
    if (themeFilter === 'dark') return t.mode === 'dark';
    if (themeFilter === 'light') return t.mode === 'light';
    if (themeFilter === 'custom') return !t.builtIn;
    return true;
  });

  const effectiveRadiusPx =
    appearance.cornerStyle === 'square'
      ? 0
      : appearance.cornerStyle === 'subtle'
        ? 4
        : appearance.cornerStyle === 'rounded'
          ? 10
          : appearance.cornerRadiusPx;

  return (
    <div className="space-y-5">
      {/* 1. Color Themes & Custom Presets */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <Palette className="h-4 w-4 text-[var(--accent)]" />
              Color Themes &amp; Custom Presets
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Switch instantly between built-in palettes or clone and customize your own
              colors (terminals update automatically too).
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => startNewThemeFrom(activePreset, true)}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              New Custom Theme
            </button>
            <button
              type="button"
              onClick={() => setImportJsonOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            >
              <Upload className="h-3.5 w-3.5" />
              Import JSON
            </button>
          </div>
        </div>

        {themeNotice && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-400">
            {themeNotice}
          </div>
        )}

        {importJsonOpen && (
          <div className="space-y-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3">
            <div className="flex items-center justify-between text-xs font-medium text-[var(--text-primary)]">
              <span>Paste Theme JSON</span>
              <button
                type="button"
                onClick={() => setImportJsonOpen(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <textarea
              rows={5}
              value={importDraft}
              onChange={(e) => setImportDraft(e.target.value)}
              placeholder='{"name": "My Theme", "mode": "dark", "colors": { "accent": "#f97316", ... }}'
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportJsonOpen(false)}
                className="rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!importDraft.trim()}
                onClick={() => void handleImportTheme()}
                className="rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
              >
                Import &amp; Apply
              </button>
            </div>
          </div>
        )}

        {/* Theme Mode Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `All (${allThemes.length})` },
              { id: 'dark', label: `Dark (${darkCount})` },
              { id: 'light', label: `Light (${lightCount})` },
              { id: 'custom', label: `Custom (${appearance.customThemes.length})` }
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setThemeFilter(pill.id)}
              className={cn(
                'rounded-md border px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                themeFilter === pill.id
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {/* Theme Preset Swatch Grid */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {visibleThemes.length === 0 ? (
            <div className="col-span-full rounded-lg border border-dashed border-[var(--border-strong)] p-6 text-center text-xs text-[var(--text-muted)]">
              No custom themes saved yet. Click <strong>New Custom Theme</strong> or clone
              any built-in preset above.
            </div>
          ) : (
            visibleThemes.map((preset) => {
            const isActive = appearance.activeThemeId === preset.id;
            return (
              <div
                key={preset.id}
                onClick={() => void updateAppearance({ activeThemeId: preset.id })}
                className={cn(
                  'group cursor-pointer rounded-lg border p-2.5 transition-all',
                  isActive
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                )}
              >
                {/* Mini Workspace Preview Swatch */}
                <div
                  className="mb-2 flex h-10 overflow-hidden rounded border"
                  style={{
                    backgroundColor: preset.colors.bgCanvas,
                    borderColor: preset.colors.borderSubtle
                  }}
                >
                  <div
                    className="w-3 shrink-0"
                    style={{ backgroundColor: preset.colors.bgRail }}
                  />
                  <div
                    className="w-8 shrink-0 border-r p-1"
                    style={{
                      backgroundColor: preset.colors.bgPanel,
                      borderColor: preset.colors.borderSubtle
                    }}
                  >
                    <div
                      className="h-1.5 w-full rounded-sm"
                      style={{ backgroundColor: preset.colors.accent }}
                    />
                    <div
                      className="mt-1 h-1 w-4/5 rounded-sm opacity-50"
                      style={{ backgroundColor: preset.colors.textSecondary }}
                    />
                  </div>
                  <div className="flex flex-1 flex-col justify-between p-1.5">
                    <div
                      className="h-1.5 w-2/3 rounded-sm"
                      style={{ backgroundColor: preset.colors.textPrimary }}
                    />
                    <div className="flex gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: preset.colors.accent }}
                      />
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: preset.colors.success }}
                      />
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: preset.colors.warning }}
                      />
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: preset.colors.danger }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {preset.name}
                      </span>
                      {isActive && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      )}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {preset.mode === 'light' ? 'Light' : 'Dark'}
                      {!preset.builtIn ? ' · Custom' : ''}
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => startNewThemeFrom(preset, preset.builtIn)}
                      title={preset.builtIn ? 'Clone & customize' : 'Edit custom theme'}
                      className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportTheme(preset)}
                      title="Copy theme JSON"
                      className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Download className="h-3 w-3" />
                    </button>
                    {!preset.builtIn && (
                      <button
                        type="button"
                        onClick={async () => {
                          const saved = await window.ollamaStudio.deleteCustomTheme(
                            preset.id
                          );
                          setAppSettings(saved);
                        }}
                        title="Delete custom theme"
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
          )}
        </div>

        {/* Inline Live Custom Theme Editor */}
        {editingTheme && (
          <div className="space-y-3 rounded-lg border border-[var(--accent)]/50 bg-[var(--bg-elevated)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Custom Theme Editor (Live Preview)
                </span>
                <select
                  value={editingTheme.mode}
                  onChange={(e) => {
                    const next: ThemePreset = {
                      ...editingTheme,
                      mode: e.target.value === 'light' ? 'light' : 'dark'
                    };
                    setEditingTheme(next);
                    applyAppearanceToDocument({
                      ...appearance,
                      activeThemeId: next.id,
                      customThemes: [
                        ...appearance.customThemes.filter((t) => t.id !== next.id),
                        next
                      ]
                    });
                  }}
                  className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 text-[11px] text-[var(--text-primary)]"
                >
                  <option value="dark">Dark Mode</option>
                  <option value="light">Light Mode</option>
                </select>
              </div>
              <input
                type="text"
                value={editingTheme.name}
                onChange={(e) =>
                  setEditingTheme({ ...editingTheme, name: e.target.value })
                }
                placeholder="Theme Name"
                className="w-56 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
              {COLOR_FIELDS.map((field) => (
                <label
                  key={field.key}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1.5 text-[11px]"
                >
                  <span className="truncate text-[var(--text-secondary)]">
                    {field.label}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">
                      {editingTheme.colors[field.key]}
                    </span>
                    <input
                      type="color"
                      value={editingTheme.colors[field.key]}
                      onChange={(e) => handleEditColor(field.key, e.target.value)}
                      className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                  </div>
                </label>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelEdit}
                className="rounded-md border border-[var(--border-subtle)] px-3 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSaveCustomTheme()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 py-1 text-xs font-medium text-white hover:opacity-90"
              >
                <Save className="h-3.5 w-3.5" />
                Save Custom Preset
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. UI Element Size & Zoom Scale */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <ZoomIn className="h-4 w-4 text-[var(--accent)]" />
              UI Element Size &amp; Interface Scale
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Scale all buttons, menus, icons, text, and panels proportionally. You can also
              adjust anytime with <code className="font-mono">Ctrl +</code>,{' '}
              <code className="font-mono">Ctrl -</code>, and{' '}
              <code className="font-mono">Ctrl 0</code>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-xs font-semibold text-[var(--accent)]">
              {appearance.uiScalePercent ?? 100}%
            </span>
            {(appearance.uiScalePercent ?? 100) !== 100 && (
              <button
                type="button"
                onClick={() => void updateAppearance({ uiScalePercent: 100 })}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-5 gap-2">
          {UI_SCALE_PRESETS.map((preset) => {
            const active = (appearance.uiScalePercent ?? 100) === preset.percent;
            return (
              <button
                key={preset.percent}
                type="button"
                onClick={() => void updateAppearance({ uiScalePercent: preset.percent })}
                className={cn(
                  'rounded-lg border px-2 py-2 text-center transition-colors',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                )}
              >
                <div
                  className={cn(
                    'font-mono text-xs font-semibold',
                    active ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                  )}
                >
                  {preset.label}
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">{preset.desc}</div>
              </button>
            );
          })}
        </div>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span>Fine-Tune Interface Scale</span>
            <span className="font-mono text-[var(--text-primary)]">
              85% (Smaller) ← {appearance.uiScalePercent ?? 100}% → 140% (Largest)
            </span>
          </div>
          <input
            type="range"
            min={85}
            max={140}
            step={5}
            value={appearance.uiScalePercent ?? 100}
            onChange={(e) =>
              void updateAppearance({ uiScalePercent: Number(e.target.value) })
            }
            className="w-full accent-[var(--accent)]"
          />
        </label>
      </div>

      {/* 3. Typography & Font Sizing */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <Type className="h-4 w-4 text-[var(--accent)]" />
            Fonts &amp; Typography
          </h3>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Customize interface and monospace/terminal fonts as well as text scaling.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">UI Font Family</span>
            <select
              value={
                UI_FONT_PRESETS.some((p) => p.value === appearance.uiFontFamily)
                  ? appearance.uiFontFamily
                  : '__custom__'
              }
              onChange={(e) => {
                if (e.target.value !== '__custom__') {
                  void updateAppearance({ uiFontFamily: e.target.value });
                }
              }}
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              {UI_FONT_PRESETS.map((preset) => (
                <option key={preset.label} value={preset.value}>
                  {preset.label}
                </option>
              ))}
              {!UI_FONT_PRESETS.some((p) => p.value === appearance.uiFontFamily) && (
                <option value="__custom__">Custom Stack</option>
              )}
            </select>
            <input
              type="text"
              value={appearance.uiFontFamily}
              onChange={(e) => void updateAppearance({ uiFontFamily: e.target.value })}
              placeholder="Custom CSS font-family stack..."
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">
              Code &amp; Terminal Font Family
            </span>
            <select
              value={
                MONO_FONT_PRESETS.some((p) => p.value === appearance.monoFontFamily)
                  ? appearance.monoFontFamily
                  : '__custom__'
              }
              onChange={(e) => {
                if (e.target.value !== '__custom__') {
                  void updateAppearance({ monoFontFamily: e.target.value });
                }
              }}
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              {MONO_FONT_PRESETS.map((preset) => (
                <option key={preset.label} value={preset.value}>
                  {preset.label}
                </option>
              ))}
              {!MONO_FONT_PRESETS.some((p) => p.value === appearance.monoFontFamily) && (
                <option value="__custom__">Custom Stack</option>
              )}
            </select>
            <input
              type="text"
              value={appearance.monoFontFamily}
              onChange={(e) => void updateAppearance({ monoFontFamily: e.target.value })}
              placeholder="Custom monospace font-family stack..."
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>

          <label className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">Interface Font Size</span>
              <span className="font-mono text-[var(--text-primary)]">
                {appearance.fontSizePx}px
              </span>
            </div>
            <input
              type="range"
              min={11}
              max={16}
              step={1}
              value={appearance.fontSizePx}
              onChange={(e) =>
                void updateAppearance({ fontSizePx: Number(e.target.value) })
              }
              className="w-full accent-[var(--accent)]"
            />
          </label>

          <label className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">Terminal Font Size</span>
              <span className="font-mono text-[var(--text-primary)]">
                {appearance.terminalFontSizePx}px
              </span>
            </div>
            <input
              type="range"
              min={11}
              max={18}
              step={1}
              value={appearance.terminalFontSizePx}
              onChange={(e) =>
                void updateAppearance({ terminalFontSizePx: Number(e.target.value) })
              }
              className="w-full accent-[var(--accent)]"
            />
          </label>
        </div>
      </div>

      {/* 3. Navigation Bar Position & Workspace Layout */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <Layout className="h-4 w-4 text-[var(--accent)]" />
            Navigation Bar &amp; Layout
          </h3>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Move the primary navigation bar to any edge of the window and adjust layout
            density.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {NAV_POSITIONS.map((pos) => {
            const active = appearance.navPosition === pos.id;
            return (
              <button
                key={pos.id}
                type="button"
                onClick={() => void updateAppearance({ navPosition: pos.id })}
                className={cn(
                  'flex flex-col items-start gap-1.5 rounded-lg border p-2.5 text-left transition-colors',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                )}
              >
                {/* Mini Wireframe Diagram */}
                <div className="relative h-8 w-full overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <div
                    className={cn(
                      'absolute bg-[var(--accent)]/70',
                      pos.id === 'left' && 'inset-y-0 left-0 w-2.5',
                      pos.id === 'right' && 'inset-y-0 right-0 w-2.5',
                      pos.id === 'top' && 'inset-x-0 top-0 h-2.5',
                      pos.id === 'bottom' && 'inset-x-0 bottom-0 h-2.5'
                    )}
                  />
                </div>
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {pos.label}
                </span>
                <span className="text-[10px] leading-snug text-[var(--text-muted)]">
                  {pos.desc}
                </span>
              </button>
            );
          })}
        </div>

        {/* Corner Rounding Presets & Fine-Grained Radius Slider */}
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Corner Radius &amp; Shape
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Choose sharp square edges, slightly rounded corners, rounded panels, or dial
                in an exact pixel radius.
              </div>
            </div>
            <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">
              {effectiveRadiusPx}px
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {CORNER_PRESETS.map((preset) => {
              const active = appearance.cornerStyle === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    void updateAppearance({
                      cornerStyle: preset.id,
                      cornerRadiusPx: preset.radiusPx
                    })
                  }
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg border p-2.5 text-left transition-colors',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                  )}
                >
                  <div
                    className="h-6 w-6 shrink-0 border-2 border-[var(--accent)] bg-[var(--bg-panel)]"
                    style={{ borderRadius: `${preset.radiusPx}px` }}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {preset.label}
                    </div>
                    <div className="truncate text-[10px] text-[var(--text-muted)]">
                      {preset.desc}
                    </div>
                  </div>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() =>
                void updateAppearance({
                  cornerStyle: 'custom',
                  cornerRadiusPx: effectiveRadiusPx
                })
              }
              className={cn(
                'flex items-center gap-2.5 rounded-lg border p-2.5 text-left transition-colors',
                appearance.cornerStyle === 'custom'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
              )}
            >
              <div
                className="h-6 w-6 shrink-0 border-2 border-[var(--accent)] bg-[var(--bg-panel)]"
                style={{ borderRadius: `${effectiveRadiusPx}px` }}
              />
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                  Custom
                </div>
                <div className="truncate text-[10px] text-[var(--text-muted)]">
                  {effectiveRadiusPx}px slider
                </div>
              </div>
            </button>
          </div>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <span>Fine-Tune Corner Radius</span>
              <span className="font-mono text-[var(--text-primary)]">
                0px (Square) ← {effectiveRadiusPx}px → 20px (Pillowy)
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={20}
              step={1}
              value={effectiveRadiusPx}
              onChange={(e) => {
                const px = Number(e.target.value);
                const nextStyle: CornerStyle =
                  px === 0
                    ? 'square'
                    : px === 4
                      ? 'subtle'
                      : px === 10
                        ? 'rounded'
                        : 'custom';
                void updateAppearance({
                  cornerStyle: nextStyle,
                  cornerRadiusPx: px
                });
              }}
              className="w-full accent-[var(--accent)]"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <span className="text-xs text-[var(--text-secondary)]">Workspace Density</span>
            <div className="flex gap-1.5">
              {(['compact', 'comfortable', 'spacious'] as UiDensity[]).map((density) => (
                <button
                  key={density}
                  type="button"
                  onClick={() => void updateAppearance({ uiDensity: density })}
                  className={cn(
                    'flex-1 rounded-md border py-1 text-xs capitalize transition-colors',
                    appearance.uiDensity === density
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {density}
                </button>
              ))}
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                Show Bottom Status Bar
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Displays Ollama connection, Proxy status, Loaded count &amp; VRAM
              </div>
            </div>
            <input
              type="checkbox"
              checked={appearance.showStatusBar}
              onChange={(e) =>
                void updateAppearance({ showStatusBar: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
