use crate::env::resolve_xdg_paths;
use crate::types::{AppSettings, ThemePreset};
use anyhow::{anyhow, Result};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;

const BUILTIN_THEME_IDS: &[&str] = &[
    "midnight",
    "lm-obsidian",
    "catppuccin-mocha",
    "tokyo-night",
    "nord",
    "dracula",
    "gruvbox-dark",
    "emerald-terminal",
    "light-paper",
    "catppuccin-latte",
    "tokyo-day",
    "nord-snow",
    "gruvbox-light",
    "solarized-light",
    "alucard-light",
    "mint-studio",
];

fn merge_json_objects(base: &mut Value, patch: &Value) {
    if let (Some(base_map), Some(patch_map)) = (base.as_object_mut(), patch.as_object()) {
        for (k, v) in patch_map {
            match base_map.get_mut(k) {
                Some(existing) if existing.is_object() && v.is_object() => {
                    // For customEnvVars we replace the map directly so deleted keys stay deleted
                    if k == "customEnvVars" {
                        *existing = v.clone();
                    } else {
                        merge_json_objects(existing, v);
                    }
                }
                _ => {
                    base_map.insert(k.clone(), v.clone());
                }
            }
        }
    }
}

pub struct SettingsStore {
    config_dir: PathBuf,
    file_path: PathBuf,
}

impl SettingsStore {
    pub fn new(config_dir: Option<PathBuf>) -> Self {
        let dir = config_dir.unwrap_or_else(|| PathBuf::from(resolve_xdg_paths().config_dir));
        Self {
            file_path: dir.join("settings.json"),
            config_dir: dir,
        }
    }

    fn persist(&self, settings: &AppSettings) -> Result<()> {
        fs::create_dir_all(&self.config_dir)?;
        fs::write(&self.file_path, serde_json::to_string_pretty(settings)?)?;
        Ok(())
    }

    pub fn get_settings(&self) -> AppSettings {
        let Ok(raw) = fs::read_to_string(&self.file_path) else {
            return AppSettings::default();
        };
        let mut settings: AppSettings = serde_json::from_str(&raw).unwrap_or_default();
        for theme in &mut settings.appearance.custom_themes {
            theme.built_in = false;
        }
        settings
    }

    pub fn save_settings(&self, patch: Value) -> Result<AppSettings> {
        let current = self.get_settings();
        let mut merged = serde_json::to_value(&current)?;
        merge_json_objects(&mut merged, &patch);
        let mut next: AppSettings = serde_json::from_value(merged)?;
        for theme in &mut next.appearance.custom_themes {
            theme.built_in = false;
        }
        self.persist(&next)?;
        Ok(next)
    }

    pub fn reset_settings(&self) -> Result<AppSettings> {
        let defaults = AppSettings::default();
        self.persist(&defaults)?;
        Ok(defaults)
    }

    pub fn save_custom_theme(&self, mut preset: ThemePreset) -> Result<AppSettings> {
        let id = preset.id.trim().to_string();
        if id.is_empty() {
            return Err(anyhow!("Theme preset id is required"));
        }
        if BUILTIN_THEME_IDS.contains(&id.as_str()) {
            return Err(anyhow!(
                "Cannot overwrite a built-in theme preset (clone it with a new ID)."
            ));
        }

        preset.id = id.clone();
        if preset.name.trim().is_empty() {
            preset.name = "Custom Theme".to_string();
        } else {
            preset.name = preset.name.trim().to_string();
        }
        preset.built_in = false;

        let mut settings = self.get_settings();
        if let Some(pos) = settings
            .appearance
            .custom_themes
            .iter()
            .position(|t| t.id == id)
        {
            settings.appearance.custom_themes[pos] = preset;
        } else {
            settings.appearance.custom_themes.push(preset);
        }
        settings.appearance.active_theme_id = id;
        self.persist(&settings)?;
        Ok(settings)
    }

    pub fn delete_custom_theme(&self, theme_id: &str) -> Result<AppSettings> {
        let mut settings = self.get_settings();
        settings
            .appearance
            .custom_themes
            .retain(|t| t.id != theme_id);
        if settings.appearance.active_theme_id == theme_id {
            settings.appearance.active_theme_id = AppSettings::default().appearance.active_theme_id;
        }
        self.persist(&settings)?;
        Ok(settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::ThemeColors;
    use tempfile::tempdir;

    #[test]
    fn persists_partial_patches_and_custom_themes() {
        let dir = tempdir().unwrap();
        let store = SettingsStore::new(Some(dir.path().to_path_buf()));
        assert_eq!(store.get_settings().appearance.ui_scale_percent, 100);

        let saved = store
            .save_settings(serde_json::json!({
                "appearance": { "uiScalePercent": 120, "navPosition": "bottom" },
                "ollama": { "gpuBackendOverride": "rocm" }
            }))
            .unwrap();
        assert_eq!(saved.appearance.ui_scale_percent, 120);
        assert_eq!(saved.appearance.nav_position, "bottom");
        assert_eq!(saved.ollama.gpu_backend_override, "rocm");

        let colors = ThemeColors {
            bg_canvas: "#000000".into(),
            bg_rail: "#111111".into(),
            bg_panel: "#222222".into(),
            bg_elevated: "#333333".into(),
            bg_hover: "#444444".into(),
            border_subtle: "#555555".into(),
            border_strong: "#666666".into(),
            text_primary: "#ffffff".into(),
            text_secondary: "#cccccc".into(),
            text_muted: "#999999".into(),
            accent: "#ff007c".into(),
            success: "#00ff00".into(),
            warning: "#ffff00".into(),
            danger: "#ff0000".into(),
        };

        assert!(store
            .save_custom_theme(ThemePreset {
                id: "midnight".into(),
                name: "Bad".into(),
                mode: "dark".into(),
                built_in: false,
                colors: colors.clone(),
            })
            .is_err());

        let with_custom = store
            .save_custom_theme(ThemePreset {
                id: "custom-neon".into(),
                name: "Cyber Neon".into(),
                mode: "dark".into(),
                built_in: false,
                colors,
            })
            .unwrap();
        assert_eq!(with_custom.appearance.active_theme_id, "custom-neon");
        assert_eq!(with_custom.appearance.custom_themes.len(), 1);

        let after_del = store.delete_custom_theme("custom-neon").unwrap();
        assert_eq!(after_del.appearance.custom_themes.len(), 0);
        assert_eq!(after_del.appearance.active_theme_id, "midnight");
    }
}
