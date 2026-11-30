pub mod activity;
pub mod chat;
pub mod config;
pub mod db;
pub mod env;
pub mod hardware;
pub mod harnesses;
pub mod ollama;
pub mod providers;
pub mod proxy;
pub mod secrets;
pub mod settings;
pub mod types;

use crate::activity::ActivityLogger;
use crate::chat::ChatStreamManager;
use crate::config::{normalize_host_url, ConfigStore, DEFAULT_OLLAMA_HOST};
use crate::db::ChatStore;
use crate::env::{get_flatpak_id, is_running_in_flatpak, resolve_xdg_paths, FLATPAK_APP_ID};
use crate::harnesses::{HarnessRegistry, ProjectStore, PtySessionManager};
use crate::ollama::{
    resolve_effective_ollama_context_length, OllamaDaemonManager, OllamaRuntimeManager,
    PullQueueManager,
};
use crate::providers::ProviderRegistry;
use crate::proxy::InspectingProxyServer;
use crate::secrets::SecretStore;
use crate::settings::SettingsStore;
use crate::types::{
    AppRuntimeInfo, HarnessLaunchContext, LaunchHarnessPtyInput, OllamaModelTuningParams,
};
use anyhow::{anyhow, Result};
use std::collections::HashMap;
use std::sync::Arc;

pub struct StudioCore {
    pub client: reqwest::Client,
    pub secrets: Arc<SecretStore>,
    pub config: Arc<ConfigStore>,
    pub settings: Arc<SettingsStore>,
    pub providers: Arc<ProviderRegistry>,
    pub pull_queue: Arc<PullQueueManager>,
    pub chat_store: Arc<ChatStore>,
    pub activity: Arc<ActivityLogger>,
    pub chat_stream: Arc<ChatStreamManager>,
    pub projects: Arc<ProjectStore>,
    pub harnesses: Arc<HarnessRegistry>,
    pub pty: Arc<PtySessionManager>,
    pub proxy: Arc<InspectingProxyServer>,
    pub daemon: Arc<OllamaDaemonManager>,
    pub runtimes: Arc<OllamaRuntimeManager>,
}

impl StudioCore {
    pub fn new() -> Result<Self> {
        let client = reqwest::Client::builder()
            .user_agent("Ollama-Studio/1.0")
            .build()?;
        let secrets = Arc::new(SecretStore::new(None));
        let config = Arc::new(ConfigStore::new(Arc::clone(&secrets), None));
        let settings = Arc::new(SettingsStore::new(None));
        let providers = Arc::new(ProviderRegistry::new(Arc::clone(&config)));
        let pull_queue = Arc::new(PullQueueManager::new());
        let chat_store = Arc::new(ChatStore::new(None)?);
        let activity = Arc::new(ActivityLogger::new());
        let chat_stream = Arc::new(ChatStreamManager::new(
            Arc::clone(&chat_store),
            Arc::clone(&config),
            Arc::clone(&activity),
        ));
        let projects = Arc::new(ProjectStore::new(None));
        let harnesses = Arc::new(HarnessRegistry::new(None));
        let pty = Arc::new(PtySessionManager::new());
        let proxy = Arc::new(InspectingProxyServer::new(
            client.clone(),
            Arc::clone(&activity),
            None,
            true,
        ));
        let daemon = Arc::new(OllamaDaemonManager::new(Arc::clone(&activity), None));
        let runtimes = Arc::new(OllamaRuntimeManager::new(None, None));

        activity.log(
            "ollama",
            "info",
            None,
            "Ollama Studio Rust Core ready — streaming requests, responses, debug payloads, VRAM snapshots, and Ollama server logs.",
            None,
            None,
            None,
        );

        Ok(Self {
            client,
            secrets,
            config,
            settings,
            providers,
            pull_queue,
            chat_store,
            activity,
            chat_stream,
            projects,
            harnesses,
            pty,
            proxy,
            daemon,
            runtimes,
        })
    }

    pub fn runtime_info(&self, app_version: &str) -> AppRuntimeInfo {
        let flatpak_id = get_flatpak_id();
        AppRuntimeInfo {
            app_version: app_version.to_string(),
            app_id: FLATPAK_APP_ID.to_string(),
            platform: std::env::consts::OS.to_string(),
            arch: std::env::consts::ARCH.to_string(),
            electron_version: "Tauri v2 (Rust)".to_string(),
            node_version: format!("rustc (core {})", env!("CARGO_PKG_VERSION")),
            is_flatpak: is_running_in_flatpak(),
            flatpak_id,
            safe_storage_available: self.secrets.is_available(),
            paths: resolve_xdg_paths(),
        }
    }

    pub fn find_host_headers(&self, host_url: Option<&str>) -> Option<HashMap<String, String>> {
        let normalized = normalize_host_url(host_url);
        self.config
            .list_hosts()
            .into_iter()
            .find(|h| normalize_host_url(Some(&h.url)) == normalized)
            .and_then(|h| h.headers)
    }

    pub async fn resolve_harness_launch_context(
        &self,
        input: &LaunchHarnessPtyInput,
    ) -> Result<HarnessLaunchContext> {
        let project = self
            .projects
            .get_project(&input.project_id)
            .ok_or_else(|| anyhow!("Project \"{}\" not found", input.project_id))?;

        let proxy_status = self.proxy.get_status();

        if let Some(suffix) = input.provider_id.strip_prefix("ollama-host:") {
            let host_id = input.host_id.as_deref().unwrap_or(suffix);
            let host = self
                .config
                .list_hosts()
                .into_iter()
                .find(|h| h.id == host_id);
            let direct_url = normalize_host_url(host.as_ref().map(|h| h.url.as_str()));
            let via_proxy =
                proxy_status.running && proxy_status.config.route_harnesses_through_proxy;
            let ollama_url = if via_proxy {
                proxy_status.listen_url
            } else {
                direct_url.clone()
            };

            let mut model_tuning = project.model_tuning.clone();
            if model_tuning.is_none() && !input.model_id.trim().is_empty() {
                if let Some(ctx_len) = resolve_effective_ollama_context_length(
                    &self.client,
                    &input.model_id,
                    Some(&direct_url),
                    host.as_ref().and_then(|h| h.headers.as_ref()),
                )
                .await
                {
                    model_tuning = Some(OllamaModelTuningParams {
                        num_ctx: ctx_len,
                        keep_alive: "15m".to_string(),
                        temperature: None,
                        top_p: None,
                        repeat_penalty: None,
                        num_gpu: None,
                    });
                }
            }

            return Ok(HarnessLaunchContext {
                project_id: project.id,
                project_dir: project.root_path,
                harness_id: input.harness_id.clone(),
                provider_id: input.provider_id.clone(),
                provider_name: host
                    .as_ref()
                    .map(|h| h.name.clone())
                    .unwrap_or_else(|| "Local Ollama".to_string()),
                provider_type: "ollama-host".to_string(),
                base_url: format!("{ollama_url}/v1"),
                ollama_url,
                model_id: input.model_id.clone(),
                api_key: Some("ollama".to_string()),
                model_tuning,
                extra_env: project.extra_env,
                config_mode: project.config_mode,
            });
        }

        let provider = self
            .config
            .list_providers()
            .into_iter()
            .find(|p| p.id == input.provider_id);
        let api_key = provider
            .as_ref()
            .and_then(|p| self.config.get_provider_api_key(&p.id));
        let base_url = provider
            .as_ref()
            .and_then(|p| p.base_url.clone())
            .unwrap_or_else(|| format!("{DEFAULT_OLLAMA_HOST}/v1"));

        Ok(HarnessLaunchContext {
            project_id: project.id,
            project_dir: project.root_path,
            harness_id: input.harness_id.clone(),
            provider_id: input.provider_id.clone(),
            provider_name: provider
                .as_ref()
                .map(|p| p.name.clone())
                .unwrap_or_else(|| input.provider_id.clone()),
            provider_type: provider
                .as_ref()
                .map(|p| p.provider_type.clone())
                .unwrap_or_else(|| "openai-compatible".to_string()),
            base_url,
            ollama_url: DEFAULT_OLLAMA_HOST.to_string(),
            model_id: input.model_id.clone(),
            api_key,
            model_tuning: project.model_tuning,
            extra_env: project.extra_env,
            config_mode: project.config_mode,
        })
    }

    pub async fn shutdown(&self) {
        self.pty.kill_all();
        self.activity.dispose();
        let _ = self.proxy.stop().await;
        if self.daemon.get_state().config.stop_on_studio_quit {
            let _ = self.daemon.stop_managed().await;
        }
    }
}
