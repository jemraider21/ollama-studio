use crate::env::resolve_xdg_paths;
use crate::secrets::SecretStore;
use crate::types::{OllamaHostProfile, ProviderConfig, SaveHostInput, SaveProviderInput};
use anyhow::{anyhow, Result};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use uuid::Uuid;

pub const DEFAULT_OLLAMA_HOST: &str = "http://127.0.0.1:11434";

pub fn normalize_host_url(host_url: Option<&str>) -> String {
    let trimmed = host_url.map(|s| s.trim()).filter(|s| !s.is_empty());
    trimmed
        .unwrap_or(DEFAULT_OLLAMA_HOST)
        .trim_end_matches('/')
        .to_string()
}

fn default_hosts() -> Vec<OllamaHostProfile> {
    vec![OllamaHostProfile {
        id: "local-default".to_string(),
        name: "Local Ollama".to_string(),
        url: DEFAULT_OLLAMA_HOST.to_string(),
        is_local: true,
        is_default: Some(true),
        headers: None,
    }]
}

fn builtin_providers() -> Vec<ProviderConfig> {
    vec![
        ProviderConfig {
            id: "ollama-library".to_string(),
            name: "Ollama Library".to_string(),
            provider_type: "ollama-registry".to_string(),
            built_in: true,
            enabled: true,
            supports_search: true,
            supports_pull: true,
            supports_inference: false,
            base_url: Some("https://ollama.com".to_string()),
            registry_host: None,
            has_api_key: false,
            default_models: None,
            description: Some("Official Ollama model library (ollama.com)".to_string()),
        },
        ProviderConfig {
            id: "huggingface".to_string(),
            name: "Hugging Face (GGUF)".to_string(),
            provider_type: "huggingface".to_string(),
            built_in: true,
            enabled: true,
            supports_search: true,
            supports_pull: true,
            supports_inference: false,
            base_url: Some("https://huggingface.co".to_string()),
            registry_host: None,
            has_api_key: false,
            default_models: None,
            description: Some(
                "Search GGUF models on Hugging Face and pull natively via hf.co".to_string(),
            ),
        },
        ProviderConfig {
            id: "openai".to_string(),
            name: "OpenAI".to_string(),
            provider_type: "openai".to_string(),
            built_in: true,
            enabled: false,
            supports_search: false,
            supports_pull: false,
            supports_inference: true,
            base_url: Some("https://api.openai.com/v1".to_string()),
            registry_host: None,
            has_api_key: false,
            default_models: Some(vec![
                "gpt-4.1".to_string(),
                "gpt-4.1-mini".to_string(),
                "o3-mini".to_string(),
            ]),
            description: Some("OpenAI Cloud API".to_string()),
        },
        ProviderConfig {
            id: "anthropic".to_string(),
            name: "Anthropic".to_string(),
            provider_type: "anthropic".to_string(),
            built_in: true,
            enabled: false,
            supports_search: false,
            supports_pull: false,
            supports_inference: true,
            base_url: Some("https://api.anthropic.com/v1".to_string()),
            registry_host: None,
            has_api_key: false,
            default_models: Some(vec![
                "claude-sonnet-4-5".to_string(),
                "claude-opus-4-1".to_string(),
                "claude-haiku-3-5".to_string(),
            ]),
            description: Some("Anthropic Claude API".to_string()),
        },
        ProviderConfig {
            id: "google-gemini".to_string(),
            name: "Google Gemini".to_string(),
            provider_type: "google-gemini".to_string(),
            built_in: true,
            enabled: false,
            supports_search: false,
            supports_pull: false,
            supports_inference: true,
            base_url: Some("https://generativelanguage.googleapis.com/v1beta".to_string()),
            registry_host: None,
            has_api_key: false,
            default_models: Some(vec![
                "gemini-2.5-pro".to_string(),
                "gemini-2.5-flash".to_string(),
            ]),
            description: Some("Google Gemini Developer API".to_string()),
        },
        ProviderConfig {
            id: "openrouter".to_string(),
            name: "OpenRouter".to_string(),
            provider_type: "openrouter".to_string(),
            built_in: true,
            enabled: false,
            supports_search: false,
            supports_pull: false,
            supports_inference: true,
            base_url: Some("https://openrouter.ai/api/v1".to_string()),
            registry_host: None,
            has_api_key: false,
            default_models: Some(Vec::new()),
            description: Some("Unified gateway to 300+ cloud & open-weight models".to_string()),
        },
    ]
}

fn provider_secret_key(provider_id: &str) -> String {
    format!("provider:{provider_id}:apiKey")
}

pub struct ConfigStore {
    config_dir: PathBuf,
    hosts_path: PathBuf,
    providers_path: PathBuf,
    secrets: Arc<SecretStore>,
}

impl ConfigStore {
    pub fn new(secrets: Arc<SecretStore>, config_dir: Option<PathBuf>) -> Self {
        let dir = config_dir.unwrap_or_else(|| PathBuf::from(resolve_xdg_paths().config_dir));
        Self {
            hosts_path: dir.join("hosts.json"),
            providers_path: dir.join("providers.json"),
            config_dir: dir,
            secrets,
        }
    }

    fn ensure_dir(&self) -> Result<()> {
        fs::create_dir_all(&self.config_dir)?;
        Ok(())
    }

    pub fn list_hosts(&self) -> Vec<OllamaHostProfile> {
        fs::read_to_string(&self.hosts_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<OllamaHostProfile>>(&raw).ok())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(default_hosts)
    }

    pub fn save_host(&self, input: SaveHostInput) -> Result<OllamaHostProfile> {
        let mut hosts = self.list_hosts();
        let id = input
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let name = if input.name.trim().is_empty() {
            "Ollama Host".to_string()
        } else {
            input.name.trim().to_string()
        };
        let normalized = OllamaHostProfile {
            id: id.clone(),
            name,
            url: normalize_host_url(Some(&input.url)),
            is_local: input.is_local,
            is_default: input.is_default,
            headers: input.headers,
        };

        if let Some(pos) = hosts.iter().position(|h| h.id == id) {
            hosts[pos] = normalized.clone();
        } else {
            hosts.push(normalized.clone());
        }

        if normalized.is_default == Some(true) {
            for host in &mut hosts {
                if host.id != id {
                    host.is_default = Some(false);
                }
            }
        }

        self.ensure_dir()?;
        fs::write(&self.hosts_path, serde_json::to_string_pretty(&hosts)?)?;
        Ok(normalized)
    }

    pub fn delete_host(&self, host_id: &str) -> Result<()> {
        if host_id == "local-default" {
            return Err(anyhow!(
                "Cannot delete the default Local Ollama host profile."
            ));
        }
        let hosts: Vec<OllamaHostProfile> = self
            .list_hosts()
            .into_iter()
            .filter(|h| h.id != host_id)
            .collect();
        self.ensure_dir()?;
        fs::write(&self.hosts_path, serde_json::to_string_pretty(&hosts)?)?;
        Ok(())
    }

    fn read_stored_providers(&self) -> Vec<ProviderConfig> {
        let saved: Vec<ProviderConfig> = fs::read_to_string(&self.providers_path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();

        let builtins = builtin_providers();
        let mut merged: Vec<ProviderConfig> = builtins
            .iter()
            .map(|builtin| {
                if let Some(ov) = saved.iter().find(|p| p.id == builtin.id) {
                    let mut m = ov.clone();
                    m.built_in = true;
                    if m.base_url.is_none() {
                        m.base_url = builtin.base_url.clone();
                    }
                    if m.description.is_none() {
                        m.description = builtin.description.clone();
                    }
                    m
                } else {
                    builtin.clone()
                }
            })
            .collect();

        for item in saved {
            if !builtins.iter().any(|b| b.id == item.id) {
                let mut custom = item;
                custom.built_in = false;
                merged.push(custom);
            }
        }

        merged
    }

    pub fn list_providers(&self) -> Vec<ProviderConfig> {
        self.read_stored_providers()
            .into_iter()
            .map(|mut p| {
                p.has_api_key = self.secrets.has_secret(&provider_secret_key(&p.id));
                p
            })
            .collect()
    }

    pub fn get_provider_api_key(&self, provider_id: &str) -> Option<String> {
        self.secrets.get_secret(&provider_secret_key(provider_id))
    }

    pub fn save_provider(&self, input: SaveProviderInput) -> Result<ProviderConfig> {
        let mut providers = self.read_stored_providers();
        let id = input
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| format!("custom-{}", &Uuid::new_v4().to_string()[..8]));
        let existing = providers.iter().find(|p| p.id == id).cloned();

        let is_oci = input.provider_type == "oci-registry";
        let is_search_pull = input.provider_type == "ollama-registry"
            || input.provider_type == "huggingface"
            || is_oci;
        let is_inference = !is_search_pull;

        let name = if !input.name.trim().is_empty() {
            input.name.trim().to_string()
        } else {
            existing
                .as_ref()
                .map(|e| e.name.clone())
                .unwrap_or_else(|| "Custom Provider".to_string())
        };

        let updated = ProviderConfig {
            id: id.clone(),
            name,
            provider_type: input.provider_type.clone(),
            built_in: existing.as_ref().map(|e| e.built_in).unwrap_or(false),
            enabled: input.enabled,
            supports_search: existing.as_ref().map(|e| e.supports_search).unwrap_or(
                input.provider_type == "ollama-registry" || input.provider_type == "huggingface",
            ),
            supports_pull: existing
                .as_ref()
                .map(|e| e.supports_pull)
                .unwrap_or(is_search_pull),
            supports_inference: existing
                .as_ref()
                .map(|e| e.supports_inference)
                .unwrap_or(is_inference),
            base_url: input
                .base_url
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .or_else(|| existing.as_ref().and_then(|e| e.base_url.clone())),
            registry_host: input
                .registry_host
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .or_else(|| existing.as_ref().and_then(|e| e.registry_host.clone())),
            has_api_key: false,
            default_models: input
                .default_models
                .or_else(|| existing.as_ref().and_then(|e| e.default_models.clone())),
            description: input
                .description
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .or_else(|| existing.as_ref().and_then(|e| e.description.clone())),
        };

        if input.clear_api_key == Some(true) {
            self.secrets.delete_secret(&provider_secret_key(&id));
        } else if let Some(ref key) = input.api_key {
            if !key.trim().is_empty() {
                self.secrets
                    .set_secret(&provider_secret_key(&id), key.trim())?;
            }
        }

        if let Some(pos) = providers.iter().position(|p| p.id == id) {
            providers[pos] = updated.clone();
        } else {
            providers.push(updated.clone());
        }

        self.ensure_dir()?;
        fs::write(
            &self.providers_path,
            serde_json::to_string_pretty(&providers)?,
        )?;

        let mut returned = updated;
        returned.has_api_key = self.secrets.has_secret(&provider_secret_key(&id));
        Ok(returned)
    }

    pub fn delete_provider(&self, provider_id: &str) -> Result<()> {
        let providers = self.read_stored_providers();
        let Some(target) = providers.iter().find(|p| p.id == provider_id) else {
            return Ok(());
        };
        if target.built_in {
            return Err(anyhow!(
                "Built-in providers cannot be deleted (disable them instead)."
            ));
        }
        self.secrets
            .delete_secret(&provider_secret_key(provider_id));
        let remaining: Vec<ProviderConfig> = providers
            .into_iter()
            .filter(|p| p.id != provider_id)
            .collect();
        self.ensure_dir()?;
        fs::write(
            &self.providers_path,
            serde_json::to_string_pretty(&remaining)?,
        )?;
        Ok(())
    }
}
