use crate::types::XdgPaths;
use std::collections::HashMap;
use std::path::PathBuf;

pub const FLATPAK_APP_ID: &str = "io.github.jemraider21.OllamaStudio";
pub const APP_DIR_NAME: &str = "ollama-studio";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostCommand {
    pub command: String,
    pub args: Vec<String>,
}

pub fn is_running_in_flatpak() -> bool {
    std::env::var("FLATPAK_ID")
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false)
}

pub fn get_flatpak_id() -> Option<String> {
    std::env::var("FLATPAK_ID")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub fn resolve_xdg_paths() -> XdgPaths {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/tmp"));
    let config_base = std::env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".config"));
    let data_base = std::env::var("XDG_DATA_HOME")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".local").join("share"));
    let cache_base = std::env::var("XDG_CACHE_HOME")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".cache"));

    XdgPaths {
        config_dir: config_base.join(APP_DIR_NAME).to_string_lossy().to_string(),
        data_dir: data_base.join(APP_DIR_NAME).to_string_lossy().to_string(),
        cache_dir: cache_base.join(APP_DIR_NAME).to_string_lossy().to_string(),
    }
}

pub fn build_host_spawn_command_with_flatpak(
    command: &str,
    args: &[String],
    cwd: Option<&str>,
    env: Option<&HashMap<String, String>>,
    in_flatpak: bool,
) -> HostCommand {
    if !in_flatpak {
        return HostCommand {
            command: command.to_string(),
            args: args.to_vec(),
        };
    }

    let mut spawn_args = vec!["--host".to_string()];
    if let Some(dir) = cwd {
        spawn_args.push(format!("--directory={dir}"));
    }
    if let Some(env_map) = env {
        let mut keys: Vec<&String> = env_map.keys().collect();
        keys.sort();
        for k in keys {
            if let Some(v) = env_map.get(k) {
                spawn_args.push(format!("--env={k}={v}"));
            }
        }
    }
    spawn_args.push(command.to_string());
    spawn_args.extend(args.iter().cloned());

    HostCommand {
        command: "flatpak-spawn".to_string(),
        args: spawn_args,
    }
}

pub fn build_host_spawn_command(
    command: &str,
    args: &[String],
    cwd: Option<&str>,
    env: Option<&HashMap<String, String>>,
) -> HostCommand {
    build_host_spawn_command_with_flatpak(command, args, cwd, env, is_running_in_flatpak())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_spawn_wraps_in_flatpak_and_passes_through_natively() {
        let args = vec!["--version".to_string()];
        let native = build_host_spawn_command_with_flatpak("ollama", &args, None, None, false);
        assert_eq!(native.command, "ollama");
        assert_eq!(native.args, vec!["--version"]);

        let mut env = HashMap::new();
        env.insert("OLLAMA_HOST".to_string(), "127.0.0.1:11434".to_string());
        let fp = build_host_spawn_command_with_flatpak(
            "ollama",
            &args,
            Some("/tmp/proj"),
            Some(&env),
            true,
        );
        assert_eq!(fp.command, "flatpak-spawn");
        assert_eq!(
            fp.args,
            vec![
                "--host",
                "--directory=/tmp/proj",
                "--env=OLLAMA_HOST=127.0.0.1:11434",
                "ollama",
                "--version"
            ]
        );
    }
}
