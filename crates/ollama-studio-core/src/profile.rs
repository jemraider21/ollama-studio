use crate::types::{
    AgentSkill, AppSettings, HarnessDefinition, McpServerConfig, OllamaDaemonConfig,
    OllamaHostProfile, ProfileImportSummary, ProxyConfig, SaveAgentSkillInput,
    SaveCustomHarnessInput, SaveHostInput, SaveMcpServerInput,
};
use crate::StudioCore;
use anyhow::{anyhow, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const PROFILE_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioProfileBundle {
    pub schema_version: u32,
    pub exported_at: String,
    pub app_version: String,
    pub secrets_excluded: bool,
    #[serde(default)]
    pub settings: Option<AppSettings>,
    #[serde(default)]
    pub hosts: Vec<OllamaHostProfile>,
    #[serde(default)]
    pub mcp_servers: Vec<McpServerConfig>,
    #[serde(default)]
    pub skills: Vec<AgentSkill>,
    #[serde(default)]
    pub custom_harnesses: Vec<HarnessDefinition>,
    #[serde(default)]
    pub daemon_config: Option<OllamaDaemonConfig>,
    #[serde(default)]
    pub proxy_config: Option<ProxyConfig>,
}

fn sanitize_headers(headers: Option<HashMap<String, String>>) -> Option<HashMap<String, String>> {
    let map = headers?;
    let cleaned: HashMap<String, String> = map
        .into_iter()
        .filter(|(k, _)| {
            let lower = k.to_ascii_lowercase();
            !lower.contains("authorization")
                && !lower.contains("api-key")
                && !lower.contains("apikey")
                && !lower.contains("token")
                && !lower.contains("secret")
                && !lower.contains("cookie")
        })
        .collect();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

fn sanitize_env(env: Option<HashMap<String, String>>) -> Option<HashMap<String, String>> {
    let map = env?;
    let cleaned: HashMap<String, String> = map
        .into_iter()
        .filter(|(k, _)| {
            let upper = k.to_ascii_uppercase();
            !upper.contains("KEY")
                && !upper.contains("TOKEN")
                && !upper.contains("SECRET")
                && !upper.contains("PASSWORD")
        })
        .collect();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

impl StudioCore {
    pub fn export_profile_json(&self, app_version: &str) -> Result<String> {
        let settings = self.settings.get_settings();
        let hosts: Vec<OllamaHostProfile> = self
            .config
            .list_hosts()
            .into_iter()
            .map(|mut h| {
                h.headers = sanitize_headers(h.headers);
                h
            })
            .collect();
        let mcp_servers: Vec<McpServerConfig> = self
            .mcp
            .list_servers()
            .into_iter()
            .map(|mut s| {
                s.has_secret_token = false;
                s.headers = sanitize_headers(s.headers);
                s.env = sanitize_env(s.env);
                s
            })
            .collect();
        let skills = self.skills.list_skills();
        let custom_harnesses: Vec<HarnessDefinition> = self
            .harnesses
            .list_harnesses()
            .into_iter()
            .filter(|h| !h.built_in)
            .collect();
        let daemon_config = self.daemon.get_state().config;
        let proxy_config = self.proxy.get_status().config;

        let bundle = StudioProfileBundle {
            schema_version: PROFILE_SCHEMA_VERSION,
            exported_at: Utc::now().to_rfc3339(),
            app_version: app_version.to_string(),
            secrets_excluded: true,
            settings: Some(settings),
            hosts,
            mcp_servers,
            skills,
            custom_harnesses,
            daemon_config: Some(daemon_config),
            proxy_config: Some(proxy_config),
        };
        Ok(serde_json::to_string_pretty(&bundle)?)
    }

    pub async fn import_profile_json(&self, raw_json: &str) -> Result<ProfileImportSummary> {
        let bundle: StudioProfileBundle = serde_json::from_str(raw_json)
            .map_err(|e| anyhow!("Invalid Ollama Studio profile JSON: {e}"))?;
        if bundle.schema_version == 0 || bundle.schema_version > PROFILE_SCHEMA_VERSION {
            return Err(anyhow!(
                "Unsupported profile schemaVersion {} (supported: 1..={PROFILE_SCHEMA_VERSION})",
                bundle.schema_version
            ));
        }

        let mut warnings = Vec::new();
        let mut settings_restored = false;
        if let Some(settings) = bundle.settings {
            let val = serde_json::to_value(settings)?;
            self.settings.save_settings(val)?;
            settings_restored = true;
        }

        let mut hosts_imported = 0;
        for host in bundle.hosts {
            if host.name.trim().is_empty() || host.url.trim().is_empty() {
                continue;
            }
            match self.config.save_host(SaveHostInput {
                id: Some(host.id),
                name: host.name,
                url: host.url,
                is_local: host.is_local,
                is_default: host.is_default,
                headers: sanitize_headers(host.headers),
            }) {
                Ok(_) => hosts_imported += 1,
                Err(e) => warnings.push(format!("Skipped host: {e}")),
            }
        }

        let mut mcp_servers_imported = 0;
        for srv in bundle.mcp_servers {
            match self.mcp.save_server(SaveMcpServerInput {
                id: Some(srv.id),
                name: srv.name,
                description: Some(srv.description),
                enabled: srv.enabled,
                transport: srv.transport,
                command: srv.command,
                args: srv.args,
                env: sanitize_env(srv.env),
                url: srv.url,
                headers: sanitize_headers(srv.headers),
                secret_token: None,
                clear_secret_token: None,
                require_approval: Some(srv.require_approval),
                allowed_root_dir: srv.allowed_root_dir,
            }) {
                Ok(_) => mcp_servers_imported += 1,
                Err(e) => warnings.push(format!("Skipped MCP server: {e}")),
            }
        }

        let mut skills_imported = 0;
        for skill in bundle.skills {
            match self.skills.save_skill(SaveAgentSkillInput {
                id: Some(skill.id),
                name: skill.name,
                description: Some(skill.description),
                category: Some(skill.category),
                enabled: skill.enabled,
                instructions: skill.instructions,
                recommended_servers: skill.recommended_servers,
                source_path: skill.source_path,
            }) {
                Ok(_) => skills_imported += 1,
                Err(e) => warnings.push(format!("Skipped skill: {e}")),
            }
        }

        let mut custom_harnesses_imported = 0;
        for harness in bundle.custom_harnesses {
            if harness.built_in {
                continue;
            }
            match self.harnesses.save_custom_harness(SaveCustomHarnessInput {
                id: Some(harness.id),
                name: harness.name,
                description: Some(harness.description),
                binary: harness.binary,
                detect_args: Some(harness.detect_args),
                install_hint: Some(harness.install_hint),
                args_template: Some(harness.args_template),
                env_template: Some(harness.env_template),
            }) {
                Ok(_) => custom_harnesses_imported += 1,
                Err(e) => warnings.push(format!("Skipped custom harness: {e}")),
            }
        }

        let mut daemon_restored = false;
        if let Some(daemon_cfg) = bundle.daemon_config {
            let val = serde_json::to_value(daemon_cfg)?;
            self.daemon.save_config(val)?;
            daemon_restored = true;
        }

        let mut proxy_restored = false;
        if let Some(proxy_cfg) = bundle.proxy_config {
            let val = serde_json::to_value(proxy_cfg)?;
            self.proxy.update_config(val).await?;
            proxy_restored = true;
        }

        Ok(ProfileImportSummary {
            schema_version: bundle.schema_version,
            settings_restored,
            hosts_imported,
            mcp_servers_imported,
            skills_imported,
            custom_harnesses_imported,
            daemon_restored,
            proxy_restored,
            warnings,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::ActivityLogger;
    use crate::config::ConfigStore;
    use crate::db::ChatStore;
    use crate::harnesses::{HarnessRegistry, ProjectStore, PtySessionManager};
    use crate::mcp::McpManager;
    use crate::ollama::{OllamaDaemonManager, OllamaRuntimeManager, PullQueueManager};
    use crate::providers::ProviderRegistry;
    use crate::proxy::InspectingProxyServer;
    use crate::secrets::SecretStore;
    use crate::settings::SettingsStore;
    use crate::skills::SkillStore;
    use crate::telemetry::HardwareTelemetryMonitor;
    use crate::chat::ChatStreamManager;
    use std::sync::Arc;
    use tempfile::tempdir;

    fn test_core(dir: &std::path::Path) -> StudioCore {
        let client = reqwest::Client::new();
        let secrets = Arc::new(SecretStore::new(Some(dir.to_path_buf())));
        let config = Arc::new(ConfigStore::new(Arc::clone(&secrets), Some(dir.to_path_buf())));
        let settings = Arc::new(SettingsStore::new(Some(dir.to_path_buf())));
        let providers = Arc::new(ProviderRegistry::new(Arc::clone(&config)));
        let pull_queue = Arc::new(PullQueueManager::new());
        let chat_store = Arc::new(ChatStore::new(Some(dir.join("chat.db"))).unwrap());
        let activity = Arc::new(ActivityLogger::new());
        let mcp = Arc::new(McpManager::new(
            Arc::clone(&secrets),
            Arc::clone(&activity),
            Some(dir.to_path_buf()),
        ));
        let skills = Arc::new(SkillStore::new(Some(dir.to_path_buf())));
        let chat_stream = Arc::new(ChatStreamManager::new(
            Arc::clone(&chat_store),
            Arc::clone(&config),
            Arc::clone(&activity),
            Arc::clone(&mcp),
            Arc::clone(&skills),
        ));
        let projects = Arc::new(ProjectStore::new(Some(dir.to_path_buf())));
        let harnesses = Arc::new(HarnessRegistry::new(Some(dir.to_path_buf())));
        let pty = Arc::new(PtySessionManager::new());
        let proxy = Arc::new(InspectingProxyServer::new(
            client.clone(),
            Arc::clone(&activity),
            Some(dir.to_path_buf()),
            false,
        ));
        let daemon = Arc::new(OllamaDaemonManager::new(
            Arc::clone(&activity),
            Some(dir.to_path_buf()),
        ));
        let runtimes = Arc::new(OllamaRuntimeManager::new(
            Some(dir.join("runtimes")),
            Some(dir.to_path_buf()),
        ));
        let telemetry = Arc::new(HardwareTelemetryMonitor::new());
        StudioCore {
            client,
            secrets,
            config,
            settings,
            providers,
            pull_queue,
            chat_store,
            activity,
            mcp,
            skills,
            chat_stream,
            projects,
            harnesses,
            pty,
            proxy,
            daemon,
            runtimes,
            telemetry,
            bundle_root: tempdir().unwrap(),
        }
    }

    #[tokio::test]
    async fn exports_and_imports_profile_without_leaking_secrets() {
        let src_dir = tempdir().unwrap();
        let src = test_core(src_dir.path());

        src.settings
            .save_settings(serde_json::json!({
                "appearance": { "activeThemeId": "tokyo-night" },
                "desktop": { "minimizeToTrayOnClose": true, "gameModeAutoUnloadEnabled": true }
            }))
            .unwrap();
        src.config
            .save_host(SaveHostInput {
                id: Some("homelab".into()),
                name: "Homelab GPU".into(),
                url: "http://192.168.1.50:11434".into(),
                is_local: false,
                is_default: Some(false),
                headers: Some(HashMap::from([
                    ("Authorization".into(), "Bearer SUPER_SECRET_TOKEN".into()),
                    ("X-Team".into(), "gpu-lab".into()),
                ])),
            })
            .unwrap();
        src.mcp
            .save_server(SaveMcpServerInput {
                id: Some("custom-mcp".into()),
                name: "Custom Docs".into(),
                description: Some("Docs".into()),
                enabled: true,
                transport: "http".into(),
                command: None,
                args: None,
                env: None,
                url: Some("https://docs.example.com/mcp".into()),
                headers: Some(HashMap::from([
                    ("Authorization".into(), "Bearer MCP_SECRET_XYZ".into()),
                    ("X-Mode".into(), "readonly".into()),
                ])),
                secret_token: Some("KEYRING_TOP_SECRET".into()),
                clear_secret_token: None,
                require_approval: Some("mutating".into()),
                allowed_root_dir: None,
            })
            .unwrap();
        src.skills
            .save_skill(SaveAgentSkillInput {
                id: Some("qa-skill".into()),
                name: "QA Skill".into(),
                description: Some("Test".into()),
                category: Some("coding".into()),
                enabled: true,
                instructions: "Always verify tests.".into(),
                recommended_servers: None,
                source_path: None,
            })
            .unwrap();
        src.harnesses
            .save_custom_harness(SaveCustomHarnessInput {
                id: Some("my-cli".into()),
                name: "My CLI".into(),
                description: Some("Custom".into()),
                binary: "mycli".into(),
                detect_args: None,
                install_hint: None,
                args_template: None,
                env_template: None,
            })
            .unwrap();

        let exported = src.export_profile_json("1.0.0").unwrap();
        assert!(!exported.contains("SUPER_SECRET_TOKEN"));
        assert!(!exported.contains("MCP_SECRET_XYZ"));
        assert!(!exported.contains("KEYRING_TOP_SECRET"));
        assert!(exported.contains("tokyo-night"));
        assert!(exported.contains("Homelab GPU"));
        assert!(exported.contains("X-Team"));

        let dst_dir = tempdir().unwrap();
        let dst = test_core(dst_dir.path());
        let summary = dst.import_profile_json(&exported).await.unwrap();
        assert!(summary.settings_restored);
        assert!(summary.hosts_imported >= 2);
        assert!(summary.mcp_servers_imported >= 4);
        assert!(summary.skills_imported >= 5);
        assert_eq!(summary.custom_harnesses_imported, 1);
        assert!(summary.daemon_restored);
        assert!(summary.proxy_restored);
        assert_eq!(dst.settings.get_settings().appearance.active_theme_id, "tokyo-night");
        assert!(dst.settings.get_settings().desktop.game_mode_auto_unload_enabled);
        assert!(dst.config.list_hosts().iter().any(|h| h.id == "homelab"));
        assert!(dst.harnesses.list_harnesses().iter().any(|h| h.id == "my-cli"));
    }
}
