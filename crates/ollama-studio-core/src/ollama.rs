use crate::activity::{infer_ollama_log_level, ActivityLogger};
use crate::config::{normalize_host_url, DEFAULT_OLLAMA_HOST};
use crate::env::{build_host_spawn_command, is_running_in_flatpak, resolve_xdg_paths};
use crate::hardware::estimate_memory_fit;
use crate::types::{
    CreateTunedModelInput, HardwareInfo, InstalledOllamaModel, InstalledOllamaRuntime,
    LoadTunedModelInput, LocalOllamaStatus, OllamaDaemonConfig, OllamaDaemonState,
    OllamaEngineSettings, OllamaModelDetails, OllamaModelShowInfo, OllamaModelTuningParams,
    OllamaPingResult, PullJob, RemoteOllamaReleaseAsset, RunningOllamaModel,
    RuntimeDownloadProgress, StartPullInput, SystemdControlResult, SystemdOllamaStatus,
};
use anyhow::{anyhow, Result};
use chrono::Utc;
use futures_util::StreamExt;
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Child;
use tokio::sync::{broadcast, oneshot};
use uuid::Uuid;

// ─── Pure Helpers ───────────────────────────────────────────────────────────

pub fn infer_model_source(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with("hf.co/") || lower.starts_with("huggingface.co/") {
        return "huggingface";
    }
    if let Some(idx) = lower.find('/') {
        let first = &lower[..idx];
        if first.contains('.') || first.contains(':') {
            return "custom";
        }
    }
    "ollama-library"
}

pub fn parse_numeric_parameter(parameters: Option<&str>, key: &str) -> Option<f64> {
    let params = parameters?;
    let pattern = format!(r"(?im)^\s*{}\s+(-?\d+(?:\.\d+)?)", regex::escape(key));
    let re = Regex::new(&pattern).ok()?;
    let cap = re.captures(params)?;
    let val = cap.get(1)?.as_str().parse::<f64>().ok()?;
    if val.is_finite() {
        Some(val)
    } else {
        None
    }
}

pub fn parse_num_ctx_from_parameters(parameters: Option<&str>) -> Option<u64> {
    let v = parse_numeric_parameter(parameters, "num_ctx")?;
    if v > 0.0 {
        Some(v.round() as u64)
    } else {
        None
    }
}

pub fn parse_show_model_response(model_name: &str, payload: &Value) -> OllamaModelShowInfo {
    let details: OllamaModelDetails = payload
        .get("details")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();

    let capabilities: Vec<String> = payload
        .get("capabilities")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(ToString::to_string))
                .collect()
        })
        .unwrap_or_default();

    let mut context_length = None;
    let mut parameter_count = None;
    let mut architecture = None;

    if let Some(info_obj) = payload.get("model_info").and_then(|v| v.as_object()) {
        for (k, v) in info_obj {
            if k == "general.architecture" {
                if let Some(s) = v.as_str() {
                    architecture = Some(s.to_string());
                }
            } else if k == "general.parameter_count" {
                if let Some(n) = v.as_u64() {
                    parameter_count = Some(n);
                }
            } else if k.ends_with(".context_length") {
                if let Some(n) = v.as_u64() {
                    context_length = Some(n);
                }
            }
        }
    }

    let parameters_str = payload
        .get("parameters")
        .and_then(|v| v.as_str())
        .map(ToString::to_string);

    OllamaModelShowInfo {
        name: model_name.to_string(),
        license: payload
            .get("license")
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
        modelfile: payload
            .get("modelfile")
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
        tuned_num_ctx: parse_num_ctx_from_parameters(parameters_str.as_deref()),
        tuned_temperature: parse_numeric_parameter(parameters_str.as_deref(), "temperature"),
        tuned_num_gpu: parse_numeric_parameter(parameters_str.as_deref(), "num_gpu")
            .map(|v| v.round() as i64),
        parameters: parameters_str,
        template: payload
            .get("template")
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
        system: payload
            .get("system")
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
        details,
        capabilities,
        context_length,
        parameter_count,
        architecture,
    }
}

pub fn build_ollama_tuning_options(tuning: &OllamaModelTuningParams) -> Map<String, Value> {
    let mut opts = Map::new();
    if tuning.num_ctx > 0 {
        opts.insert("num_ctx".to_string(), json!(tuning.num_ctx));
    }
    if let Some(t) = tuning.temperature {
        opts.insert("temperature".to_string(), json!(t));
    }
    if let Some(tp) = tuning.top_p {
        opts.insert("top_p".to_string(), json!(tp));
    }
    if let Some(rp) = tuning.repeat_penalty {
        opts.insert("repeat_penalty".to_string(), json!(rp));
    }
    if let Some(ng) = tuning.num_gpu {
        opts.insert("num_gpu".to_string(), json!(ng));
    }
    opts
}

pub fn build_ollama_daemon_env(
    config: &OllamaDaemonConfig,
    engine: Option<&OllamaEngineSettings>,
    lib_dir: Option<&str>,
) -> HashMap<String, String> {
    let mut env = HashMap::new();
    let host_bind = if config.host_bind.trim().is_empty() {
        "127.0.0.1:11434"
    } else {
        config.host_bind.trim()
    };
    env.insert("OLLAMA_HOST".to_string(), host_bind.to_string());
    env.insert(
        "OLLAMA_CONTEXT_LENGTH".to_string(),
        config.context_length.max(2048).to_string(),
    );
    env.insert(
        "OLLAMA_FLASH_ATTENTION".to_string(),
        if config.flash_attention { "1" } else { "0" }.to_string(),
    );
    env.insert(
        "OLLAMA_KV_CACHE_TYPE".to_string(),
        if config.kv_cache_type.trim().is_empty() {
            "f16".to_string()
        } else {
            config.kv_cache_type.clone()
        },
    );
    env.insert(
        "OLLAMA_MAX_LOADED_MODELS".to_string(),
        config.max_loaded_models.max(1).to_string(),
    );
    env.insert(
        "OLLAMA_NUM_PARALLEL".to_string(),
        config.num_parallel.max(1).to_string(),
    );
    env.insert(
        "OLLAMA_MAX_QUEUE".to_string(),
        config.max_queue.max(1).to_string(),
    );
    env.insert(
        "OLLAMA_LOAD_TIMEOUT".to_string(),
        if config.load_timeout.trim().is_empty() {
            "5m".to_string()
        } else {
            config.load_timeout.trim().to_string()
        },
    );
    env.insert(
        "OLLAMA_KEEP_ALIVE".to_string(),
        if config.keep_alive.trim().is_empty() {
            "5m".to_string()
        } else {
            config.keep_alive.trim().to_string()
        },
    );

    if config.allow_cors {
        env.insert("OLLAMA_ORIGINS".to_string(), "*".to_string());
    }
    if config.gpu_overhead_mb > 0 {
        env.insert(
            "OLLAMA_GPU_OVERHEAD".to_string(),
            (config.gpu_overhead_mb * 1024 * 1024).to_string(),
        );
    }
    if config.sched_spread {
        env.insert("OLLAMA_SCHED_SPREAD".to_string(), "1".to_string());
    }
    if config.no_history {
        env.insert("OLLAMA_NOHISTORY".to_string(), "1".to_string());
    }

    if let Some(eng) = engine {
        if !eng.custom_models_dir.trim().is_empty() {
            env.insert(
                "OLLAMA_MODELS".to_string(),
                eng.custom_models_dir.trim().to_string(),
            );
        }
        if !eng.keep_alive_default.trim().is_empty()
            && config.keep_alive == "5m"
            && eng.keep_alive_default.trim() != "5m"
        {
            env.insert(
                "OLLAMA_KEEP_ALIVE".to_string(),
                eng.keep_alive_default.trim().to_string(),
            );
        }
        if eng.enable_debug_logs {
            env.insert("OLLAMA_DEBUG".to_string(), "1".to_string());
        }
        match eng.gpu_backend_override.as_str() {
            "vulkan" => {
                env.insert("OLLAMA_VULKAN".to_string(), "1".to_string());
            }
            "cpu" => {
                env.insert("CUDA_VISIBLE_DEVICES".to_string(), String::new());
                env.insert("ROCR_VISIBLE_DEVICES".to_string(), String::new());
                env.insert("OLLAMA_LLM_LIBRARY".to_string(), "cpu".to_string());
            }
            "cuda" => {
                env.insert("OLLAMA_LLM_LIBRARY".to_string(), "cuda_v12".to_string());
            }
            "rocm" => {
                env.insert("OLLAMA_LLM_LIBRARY".to_string(), "rocm".to_string());
            }
            _ => {}
        }
        for (k, v) in &eng.custom_env_vars {
            if !k.trim().is_empty() {
                env.insert(k.trim().to_string(), v.clone());
            }
        }
    }

    if let Some(lib) = lib_dir {
        let merged = match std::env::var("LD_LIBRARY_PATH") {
            Ok(existing) if !existing.is_empty() => format!("{lib}:{existing}"),
            _ => lib.to_string(),
        };
        env.insert("LD_LIBRARY_PATH".to_string(), merged);
    }

    env
}

// ─── HTTP Client Functions ──────────────────────────────────────────────────

fn apply_headers(
    mut req: reqwest::RequestBuilder,
    headers: Option<&HashMap<String, String>>,
) -> reqwest::RequestBuilder {
    if let Some(map) = headers {
        for (k, v) in map {
            req = req.header(k, v);
        }
    }
    req
}

pub async fn ping_ollama_host(
    client: &reqwest::Client,
    host_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> OllamaPingResult {
    let target = normalize_host_url(host_url);
    let started = Instant::now();
    let req = apply_headers(
        client
            .get(format!("{target}/api/version"))
            .timeout(Duration::from_millis(2500)),
        headers,
    );
    match req.send().await {
        Ok(resp) => {
            let latency_ms = started.elapsed().as_millis() as u64;
            if !resp.status().is_success() {
                return OllamaPingResult {
                    host_url: target,
                    connected: false,
                    version: None,
                    latency_ms: Some(latency_ms),
                    error: Some(format!("HTTP {}", resp.status())),
                };
            }
            let version = resp
                .json::<Value>()
                .await
                .ok()
                .and_then(|v| v.get("version").and_then(|s| s.as_str()).map(ToString::to_string))
                .unwrap_or_else(|| "unknown".to_string());
            OllamaPingResult {
                host_url: target,
                connected: true,
                version: Some(version),
                latency_ms: Some(latency_ms),
                error: None,
            }
        }
        Err(err) => OllamaPingResult {
            host_url: target,
            connected: false,
            version: None,
            latency_ms: None,
            error: Some(err.to_string()),
        },
    }
}

#[derive(Deserialize)]
struct RawTagModel {
    name: String,
    model: Option<String>,
    modified_at: Option<String>,
    size: Option<u64>,
    digest: Option<String>,
    details: Option<OllamaModelDetails>,
}

#[derive(Deserialize)]
struct RawTagsResponse {
    models: Option<Vec<RawTagModel>>,
}

pub async fn list_ollama_models(
    client: &reqwest::Client,
    hardware: &HardwareInfo,
    host_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Result<Vec<InstalledOllamaModel>> {
    let target = normalize_host_url(host_url);
    let resp = apply_headers(
        client
            .get(format!("{target}/api/tags"))
            .timeout(Duration::from_secs(5)),
        headers,
    )
    .send()
    .await?;
    if !resp.status().is_success() {
        return Err(anyhow!("Failed to list models: HTTP {}", resp.status()));
    }
    let data: RawTagsResponse = resp.json().await?;
    Ok(data
        .models
        .unwrap_or_default()
        .into_iter()
        .map(|item| {
            let size = item.size.unwrap_or(0);
            let source = infer_model_source(&item.name).to_string();
            let fit = estimate_memory_fit(Some(size), hardware);
            InstalledOllamaModel {
                model: item.model.unwrap_or_else(|| item.name.clone()),
                name: item.name,
                modified_at: item.modified_at.unwrap_or_default(),
                size,
                digest: item.digest.unwrap_or_default(),
                details: item.details.unwrap_or_default(),
                source,
                fit,
            }
        })
        .collect())
}

pub async fn show_ollama_model(
    client: &reqwest::Client,
    model_name: &str,
    host_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Result<OllamaModelShowInfo> {
    let target = normalize_host_url(host_url);
    let resp = apply_headers(
        client
            .post(format!("{target}/api/show"))
            .json(&json!({ "name": model_name }))
            .timeout(Duration::from_secs(5)),
        headers,
    )
    .send()
    .await?;
    if !resp.status().is_success() {
        return Err(anyhow!(
            "Failed to inspect model \"{model_name}\": HTTP {}",
            resp.status()
        ));
    }
    let payload: Value = resp.json().await?;
    Ok(parse_show_model_response(model_name, &payload))
}

#[derive(Deserialize)]
struct RawPsResponse {
    models: Option<Vec<RunningOllamaModel>>,
}

pub async fn list_running_ollama_models(
    client: &reqwest::Client,
    host_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Result<Vec<RunningOllamaModel>> {
    let target = normalize_host_url(host_url);
    let resp = apply_headers(
        client
            .get(format!("{target}/api/ps"))
            .timeout(Duration::from_secs(5)),
        headers,
    )
    .send()
    .await?;
    if !resp.status().is_success() {
        return Err(anyhow!(
            "Failed to query running models: HTTP {}",
            resp.status()
        ));
    }
    let data: RawPsResponse = resp.json().await?;
    Ok(data.models.unwrap_or_default())
}

pub async fn resolve_effective_ollama_context_length(
    client: &reqwest::Client,
    model_name: &str,
    host_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Option<u64> {
    let clean = model_name.trim();
    if clean.is_empty() {
        return None;
    }
    if let Ok(running) = list_running_ollama_models(client, host_url, headers).await {
        if let Some(m) = running.iter().find(|r| r.name == clean || r.model == clean) {
            if let Some(ctx) = m.context_length.filter(|&v| v > 0) {
                return Some(ctx);
            }
        }
    }
    if let Ok(info) = show_ollama_model(client, clean, host_url, headers).await {
        if let Some(ctx) = info.tuned_num_ctx.filter(|&v| v > 0) {
            return Some(ctx);
        }
    }
    None
}

pub async fn load_ollama_model_default(
    client: &reqwest::Client,
    model_name: &str,
    host_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Result<()> {
    let target = normalize_host_url(host_url);
    let resp = apply_headers(
        client
            .post(format!("{target}/api/generate"))
            .json(&json!({ "model": model_name, "prompt": "", "stream": false }))
            .timeout(Duration::from_secs(60)),
        headers,
    )
    .send()
    .await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!("Failed to load \"{model_name}\" (HTTP {status}): {body}"));
    }
    Ok(())
}

pub async fn unload_ollama_model(
    client: &reqwest::Client,
    model_name: &str,
    host_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Result<()> {
    let target = normalize_host_url(host_url);
    let resp = apply_headers(
        client
            .post(format!("{target}/api/generate"))
            .json(&json!({ "model": model_name, "prompt": "", "keep_alive": 0, "stream": false }))
            .timeout(Duration::from_secs(10)),
        headers,
    )
    .send()
    .await?;
    if !resp.status().is_success() {
        return Err(anyhow!(
            "Failed to unload \"{model_name}\": HTTP {}",
            resp.status()
        ));
    }
    Ok(())
}

pub async fn load_ollama_model_with_tuning(
    client: &reqwest::Client,
    input: &LoadTunedModelInput,
    headers: Option<&HashMap<String, String>>,
) -> Result<()> {
    let target = normalize_host_url(input.host_url.as_deref());
    let options = build_ollama_tuning_options(&input.tuning);
    let keep_alive = if input.tuning.keep_alive.trim().is_empty() {
        "15m"
    } else {
        input.tuning.keep_alive.trim()
    };
    let resp = apply_headers(
        client
            .post(format!("{target}/api/generate"))
            .json(&json!({
                "model": input.model_name,
                "prompt": "",
                "stream": false,
                "keep_alive": keep_alive,
                "options": options
            }))
            .timeout(Duration::from_secs(60)),
        headers,
    )
    .send()
    .await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!(
            "Failed to reload \"{}\" (HTTP {status}): {body}",
            input.model_name
        ));
    }
    Ok(())
}

pub async fn create_tuned_ollama_model(
    client: &reqwest::Client,
    input: &CreateTunedModelInput,
    headers: Option<&HashMap<String, String>>,
) -> Result<String> {
    let target = normalize_host_url(input.host_url.as_deref());
    let new_name = input.new_model_name.trim();
    if new_name.is_empty() {
        return Err(anyhow!("New tuned model name is required"));
    }
    let parameters = build_ollama_tuning_options(&input.tuning);
    let resp = apply_headers(
        client
            .post(format!("{target}/api/create"))
            .json(&json!({
                "model": new_name,
                "from": input.base_model,
                "parameters": parameters,
                "stream": false
            }))
            .timeout(Duration::from_secs(30)),
        headers,
    )
    .send()
    .await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!(
            "Failed to create tuned model \"{new_name}\" (HTTP {status}): {body}"
        ));
    }
    Ok(new_name.to_string())
}

pub async fn delete_ollama_model(
    client: &reqwest::Client,
    model_name: &str,
    host_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Result<()> {
    let target = normalize_host_url(host_url);
    let resp = apply_headers(
        client
            .delete(format!("{target}/api/delete"))
            .json(&json!({ "name": model_name }))
            .timeout(Duration::from_secs(10)),
        headers,
    )
    .send()
    .await?;
    if !resp.status().is_success() {
        return Err(anyhow!(
            "Failed to delete \"{model_name}\": HTTP {}",
            resp.status()
        ));
    }
    Ok(())
}

pub async fn copy_ollama_model(
    client: &reqwest::Client,
    source: &str,
    destination: &str,
    host_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Result<()> {
    let target = normalize_host_url(host_url);
    let resp = apply_headers(
        client
            .post(format!("{target}/api/copy"))
            .json(&json!({ "source": source, "destination": destination }))
            .timeout(Duration::from_secs(10)),
        headers,
    )
    .send()
    .await?;
    if !resp.status().is_success() {
        return Err(anyhow!(
            "Failed to copy \"{source}\" to \"{destination}\": HTTP {}",
            resp.status()
        ));
    }
    Ok(())
}

// ─── Local Discovery & Systemd Controls ─────────────────────────────────────

async fn run_host_cmd(cmd: &str, args: &[&str], timeout_secs: u64) -> (i32, String, String, bool) {
    let args_vec: Vec<String> = args.iter().map(|s| s.to_string()).collect();
    let spec = build_host_spawn_command(cmd, &args_vec, None, None);
    let fut = tokio::process::Command::new(&spec.command)
        .args(&spec.args)
        .output();
    match tokio::time::timeout(Duration::from_secs(timeout_secs), fut).await {
        Ok(Ok(out)) => (
            out.status.code().unwrap_or(1),
            String::from_utf8_lossy(&out.stdout).to_string(),
            String::from_utf8_lossy(&out.stderr).to_string(),
            false,
        ),
        Ok(Err(e)) => (
            1,
            String::new(),
            e.to_string(),
            e.kind() == std::io::ErrorKind::NotFound,
        ),
        Err(_) => (124, String::new(), "Command timed out".to_string(), false),
    }
}

fn count_files_recursive(dir: &Path, depth: usize) -> usize {
    if depth == 0 || !dir.exists() {
        return 0;
    }
    let mut count = 0;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                count += count_files_recursive(&path, depth - 1);
            } else if path.is_file() {
                count += 1;
            }
        }
    }
    count
}

pub async fn detect_local_ollama() -> LocalOllamaStatus {
    let (which_code, which_out, _, _) = run_host_cmd("which", &["ollama"], 3).await;
    let binary_path = if which_code == 0 {
        which_out
            .lines()
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    } else {
        None
    };

    let (_, sys_out, _, _) = run_host_cmd("systemctl", &["is-active", "ollama"], 3).await;
    let systemd_state = {
        let s = sys_out.trim();
        if s.is_empty() {
            None
        } else {
            Some(s.to_string())
        }
    };

    let mut candidates = Vec::new();
    if let Ok(env_dir) = std::env::var("OLLAMA_MODELS") {
        if !env_dir.trim().is_empty() {
            candidates.push(PathBuf::from(env_dir.trim()));
        }
    }
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".ollama").join("models"));
    }
    candidates.push(PathBuf::from("/usr/share/ollama/.ollama/models"));
    candidates.push(PathBuf::from("/var/lib/ollama/.ollama/models"));

    let mut models_dir = None;
    let mut manifests = 0;
    for dir in candidates {
        if dir.exists() {
            manifests = count_files_recursive(&dir.join("manifests"), 5);
            models_dir = Some(dir.to_string_lossy().to_string());
            break;
        }
    }

    LocalOllamaStatus {
        binary_found: binary_path.is_some(),
        binary_path,
        models_dir,
        existing_model_manifests: manifests,
        systemd_state,
    }
}

pub async fn start_local_ollama(client: &reqwest::Client) -> (bool, String) {
    let already = ping_ollama_host(client, Some(DEFAULT_OLLAMA_HOST), None).await;
    if already.connected {
        return (
            true,
            format!(
                "Ollama is already running (v{}).",
                already.version.unwrap_or_default()
            ),
        );
    }

    let status = detect_local_ollama().await;
    if !status.binary_found {
        return (
            false,
            "Could not find the `ollama` binary on your system PATH.".to_string(),
        );
    }

    let args = vec!["serve".to_string()];
    let spec = build_host_spawn_command("ollama", &args, None, None);
    let spawned = std::process::Command::new(&spec.command)
        .args(&spec.args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();

    if let Err(err) = spawned {
        return (false, err.to_string());
    }

    for _ in 0..10 {
        tokio::time::sleep(Duration::from_millis(400)).await;
        let ping = ping_ollama_host(client, Some(DEFAULT_OLLAMA_HOST), None).await;
        if ping.connected {
            return (
                true,
                format!(
                    "Started local Ollama server (v{}).",
                    ping.version.unwrap_or_default()
                ),
            );
        }
    }

    (
        false,
        "Launched `ollama serve`, but it did not respond within 4 seconds. Check Ollama logs or start via `systemctl start ollama`.".to_string(),
    )
}

pub async fn get_systemd_ollama_status() -> SystemdOllamaStatus {
    if std::env::consts::OS != "linux" {
        return SystemdOllamaStatus {
            available: false,
            unit_found: false,
            active_state: "unavailable".to_string(),
            enabled_state: "unavailable".to_string(),
            is_active: false,
            start_on_boot: false,
        };
    }

    let ((_, act_out, act_err, act_nf), (_, en_out, en_err, en_nf)) = tokio::join!(
        run_host_cmd("systemctl", &["is-active", "ollama.service"], 5),
        run_host_cmd("systemctl", &["is-enabled", "ollama.service"], 5)
    );

    let combined_err = format!("{act_err}\n{en_err}").to_ascii_lowercase();
    if act_nf
        || en_nf
        || combined_err.contains("not been booted with systemd")
        || combined_err.contains("failed to connect to bus")
    {
        return SystemdOllamaStatus {
            available: false,
            unit_found: false,
            active_state: "unavailable".to_string(),
            enabled_state: "unavailable".to_string(),
            is_active: false,
            start_on_boot: false,
        };
    }

    let active_state = if act_out.trim().is_empty() {
        "inactive".to_string()
    } else {
        act_out.trim().to_string()
    };
    let enabled_state = if en_out.trim().is_empty() {
        "not-found".to_string()
    } else {
        en_out.trim().to_string()
    };
    let unit_found = enabled_state != "not-found"
        && !combined_err.contains("no such file")
        && !combined_err.contains("could not be found");

    SystemdOllamaStatus {
        available: true,
        unit_found,
        is_active: active_state == "active",
        start_on_boot: enabled_state == "enabled" || enabled_state == "enabled-runtime",
        active_state,
        enabled_state,
    }
}

pub async fn control_systemd_ollama(action: &str) -> SystemdControlResult {
    let valid = matches!(action, "enable" | "disable" | "start" | "stop" | "restart");
    if !valid {
        let status = get_systemd_ollama_status().await;
        return SystemdControlResult {
            ok: false,
            message: format!("Unsupported systemd action: {action}"),
            status,
        };
    }

    let (code, _, stderr, not_found) =
        run_host_cmd("pkexec", &["systemctl", action, "ollama.service"], 60).await;
    let status = get_systemd_ollama_status().await;

    if code == 0 {
        let msg = match action {
            "enable" => {
                "Enabled ollama.service — Ollama will now start automatically on system boot."
            }
            "disable" => {
                "Disabled ollama.service — Ollama will stay off when your system boots."
            }
            "start" => "Started system ollama.service.",
            "stop" => "Stopped system ollama.service.",
            _ => "Restarted system ollama.service.",
        };
        return SystemdControlResult {
            ok: true,
            message: msg.to_string(),
            status,
        };
    }

    if not_found {
        return SystemdControlResult {
            ok: false,
            message: format!(
                "PolicyKit (pkexec) was not found. Run `sudo systemctl {action} ollama` in a terminal instead."
            ),
            status,
        };
    }

    if code == 126 || code == 127 {
        return SystemdControlResult {
            ok: false,
            message: "Authentication prompt was dismissed or cancelled.".to_string(),
            status,
        };
    }

    SystemdControlResult {
        ok: false,
        message: if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else {
            format!("systemctl {action} ollama.service failed (exit code {code}).")
        },
        status,
    }
}

// ─── Pull Queue Manager ─────────────────────────────────────────────────────

#[derive(Deserialize)]
struct PullProgressChunk {
    status: String,
    digest: Option<String>,
    total: Option<u64>,
    completed: Option<u64>,
    error: Option<String>,
}

pub struct PullQueueManager {
    jobs: Arc<Mutex<HashMap<String, PullJob>>>,
    cancels: Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>,
    tx: broadcast::Sender<Vec<PullJob>>,
}

impl PullQueueManager {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(64);
        Self {
            jobs: Arc::new(Mutex::new(HashMap::new())),
            cancels: Arc::new(Mutex::new(HashMap::new())),
            tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Vec<PullJob>> {
        self.tx.subscribe()
    }

    pub fn list_jobs(&self) -> Vec<PullJob> {
        let mut list: Vec<PullJob> = self.jobs.lock().unwrap().values().cloned().collect();
        list.sort_by(|a, b| b.started_at.cmp(&a.started_at));
        list
    }

    fn emit(&self) {
        let _ = self.tx.send(self.list_jobs());
    }

    pub fn clear_finished_jobs(&self) {
        self.jobs.lock().unwrap().retain(|_, j| {
            !matches!(j.status.as_str(), "completed" | "cancelled" | "error")
        });
        self.emit();
    }

    pub fn cancel_pull(&self, job_id: &str) {
        if let Some(cancel) = self.cancels.lock().unwrap().remove(job_id) {
            let _ = cancel.send(());
        }
    }

    pub fn start_pull(
        &self,
        client: reqwest::Client,
        input: StartPullInput,
        headers: Option<HashMap<String, String>>,
    ) -> PullJob {
        {
            let guard = self.jobs.lock().unwrap();
            for existing in guard.values() {
                if existing.model_ref == input.model_ref
                    && existing.host_url == input.host_url
                    && matches!(existing.status.as_str(), "queued" | "pulling" | "verifying")
                {
                    return existing.clone();
                }
            }
        }

        let id = Uuid::new_v4().to_string();
        let job = PullJob {
            id: id.clone(),
            host_id: input.host_id,
            host_url: input.host_url.clone(),
            model_ref: input.model_ref.clone(),
            provider_id: input.provider_id,
            status: "pulling".to_string(),
            status_text: "Starting pull...".to_string(),
            digest: None,
            completed_bytes: 0,
            total_bytes: 0,
            percent: 0,
            bytes_per_sec: 0,
            started_at: Utc::now().to_rfc3339(),
            finished_at: None,
            error: None,
        };

        let (cancel_tx, mut cancel_rx) = oneshot::channel();
        self.jobs.lock().unwrap().insert(id.clone(), job.clone());
        self.cancels.lock().unwrap().insert(id.clone(), cancel_tx);
        self.emit();

        let jobs = Arc::clone(&self.jobs);
        let cancels = Arc::clone(&self.cancels);
        let tx = self.tx.clone();
        let job_id = id.clone();

        tokio::spawn(async move {
            let target = normalize_host_url(Some(&input.host_url));
            let req = apply_headers(
                client
                    .post(format!("{target}/api/pull"))
                    .json(&json!({ "name": input.model_ref, "stream": true })),
                headers.as_ref(),
            );

            let send_res = tokio::select! {
                _ = &mut cancel_rx => {
                    mark_pull_cancelled(&jobs, &tx, &job_id);
                    cancels.lock().unwrap().remove(&job_id);
                    return;
                }
                res = req.send() => res,
            };

            let resp = match send_res {
                Ok(r) if r.status().is_success() => r,
                Ok(r) => {
                    let status = r.status();
                    let body = r.text().await.unwrap_or_default();
                    mark_pull_error(&jobs, &tx, &job_id, format!("Pull failed (HTTP {status}): {body}"));
                    cancels.lock().unwrap().remove(&job_id);
                    return;
                }
                Err(e) => {
                    mark_pull_error(&jobs, &tx, &job_id, e.to_string());
                    cancels.lock().unwrap().remove(&job_id);
                    return;
                }
            };

            let mut stream = resp.bytes_stream();
            let mut buffer = String::new();
            let mut last_bytes: u64 = 0;
            let mut last_ts = Instant::now();
            let mut last_emit = Instant::now();

            loop {
                let next_chunk = tokio::select! {
                    _ = &mut cancel_rx => {
                        mark_pull_cancelled(&jobs, &tx, &job_id);
                        cancels.lock().unwrap().remove(&job_id);
                        return;
                    }
                    item = stream.next() => item,
                };

                let Some(chunk_res) = next_chunk else {
                    break;
                };
                let bytes = match chunk_res {
                    Ok(b) => b,
                    Err(e) => {
                        mark_pull_error(&jobs, &tx, &job_id, e.to_string());
                        cancels.lock().unwrap().remove(&job_id);
                        return;
                    }
                };

                buffer.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(nl) = buffer.find('\n') {
                    let line = buffer[..nl].trim().to_string();
                    buffer.drain(..=nl);
                    if line.is_empty() {
                        continue;
                    }
                    let Ok(parsed) = serde_json::from_str::<PullProgressChunk>(&line) else {
                        continue;
                    };
                    if let Some(err_msg) = parsed.error {
                        mark_pull_error(&jobs, &tx, &job_id, err_msg);
                        cancels.lock().unwrap().remove(&job_id);
                        return;
                    }

                    let mut should_emit = false;
                    {
                        let mut guard = jobs.lock().unwrap();
                        if let Some(cur) = guard.get_mut(&job_id) {
                            let completed = parsed.completed.unwrap_or(cur.completed_bytes);
                            let total = parsed.total.unwrap_or(cur.total_bytes);
                            let dt = last_ts.elapsed().as_secs_f64();
                            if dt >= 0.4 && completed >= last_bytes {
                                cur.bytes_per_sec = ((completed - last_bytes) as f64 / dt).round() as u64;
                                last_bytes = completed;
                                last_ts = Instant::now();
                            }
                            let pct = if total > 0 {
                                ((completed as f64 / total as f64) * 100.0).round().min(100.0) as u64
                            } else {
                                cur.percent
                            };
                            let lower = parsed.status.to_ascii_lowercase();
                            let status = if lower.contains("verifying") {
                                "verifying"
                            } else if lower == "success" {
                                "completed"
                            } else {
                                "pulling"
                            };
                            cur.status = status.to_string();
                            cur.status_text = parsed.status;
                            if parsed.digest.is_some() {
                                cur.digest = parsed.digest;
                            }
                            cur.completed_bytes = completed;
                            cur.total_bytes = total;
                            cur.percent = if status == "completed" { 100 } else { pct };
                            if status == "completed" {
                                cur.bytes_per_sec = 0;
                                cur.finished_at = Some(Utc::now().to_rfc3339());
                                should_emit = true;
                            } else if last_emit.elapsed() >= Duration::from_millis(120) {
                                last_emit = Instant::now();
                                should_emit = true;
                            }
                        }
                    }
                    if should_emit {
                        emit_jobs(&jobs, &tx);
                    }
                }
            }

            {
                let mut guard = jobs.lock().unwrap();
                if let Some(cur) = guard.get_mut(&job_id) {
                    if cur.status != "cancelled" && cur.status != "error" {
                        cur.status = "completed".to_string();
                        cur.status_text = "Pull completed".to_string();
                        cur.percent = 100;
                        cur.bytes_per_sec = 0;
                        cur.finished_at = Some(Utc::now().to_rfc3339());
                    }
                }
            }
            emit_jobs(&jobs, &tx);
            cancels.lock().unwrap().remove(&job_id);
        });

        job
    }
}

fn emit_jobs(jobs: &Arc<Mutex<HashMap<String, PullJob>>>, tx: &broadcast::Sender<Vec<PullJob>>) {
    let mut list: Vec<PullJob> = jobs.lock().unwrap().values().cloned().collect();
    list.sort_by(|a, b| b.started_at.cmp(&a.started_at));
    let _ = tx.send(list);
}

fn mark_pull_cancelled(
    jobs: &Arc<Mutex<HashMap<String, PullJob>>>,
    tx: &broadcast::Sender<Vec<PullJob>>,
    job_id: &str,
) {
    if let Some(cur) = jobs.lock().unwrap().get_mut(job_id) {
        cur.status = "cancelled".to_string();
        cur.status_text = "Cancelled".to_string();
        cur.bytes_per_sec = 0;
        cur.finished_at = Some(Utc::now().to_rfc3339());
    }
    emit_jobs(jobs, tx);
}

fn mark_pull_error(
    jobs: &Arc<Mutex<HashMap<String, PullJob>>>,
    tx: &broadcast::Sender<Vec<PullJob>>,
    job_id: &str,
    msg: String,
) {
    if let Some(cur) = jobs.lock().unwrap().get_mut(job_id) {
        cur.status = "error".to_string();
        cur.status_text = "Pull failed".to_string();
        cur.bytes_per_sec = 0;
        cur.error = Some(msg);
        cur.finished_at = Some(Utc::now().to_rfc3339());
    }
    emit_jobs(jobs, tx);
}

// ─── Managed Ollama Daemon Manager ──────────────────────────────────────────

const MAX_DAEMON_LOG_LINES: usize = 120;

struct DaemonInner {
    config: OllamaDaemonConfig,
    child: Option<Child>,
    managed_pid: Option<u32>,
    recent_logs: Vec<String>,
}

pub struct OllamaDaemonManager {
    config_dir: PathBuf,
    config_path: PathBuf,
    inner: Arc<Mutex<DaemonInner>>,
    activity: Arc<ActivityLogger>,
}

impl OllamaDaemonManager {
    pub fn new(activity: Arc<ActivityLogger>, config_dir: Option<PathBuf>) -> Self {
        let dir = config_dir.unwrap_or_else(|| PathBuf::from(resolve_xdg_paths().config_dir));
        let path = dir.join("daemon.json");
        let config = fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<OllamaDaemonConfig>(&raw).ok())
            .unwrap_or_default();

        Self {
            config_dir: dir,
            config_path: path,
            inner: Arc::new(Mutex::new(DaemonInner {
                config,
                child: None,
                managed_pid: None,
                recent_logs: Vec::new(),
            })),
            activity,
        }
    }

    pub fn get_state(&self) -> OllamaDaemonState {
        let mut guard = self.inner.lock().unwrap();
        let running = match guard.child.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
        };
        if !running {
            guard.child = None;
            guard.managed_pid = None;
        }
        OllamaDaemonState {
            managed_by_studio: running,
            managed_pid: guard.managed_pid,
            config: guard.config.clone(),
            recent_logs: guard.recent_logs.clone(),
        }
    }

    pub fn save_config(&self, patch: Value) -> Result<OllamaDaemonState> {
        let mut guard = self.inner.lock().unwrap();
        let mut cur_val = serde_json::to_value(&guard.config)?;
        if let (Some(base), Some(p)) = (cur_val.as_object_mut(), patch.as_object()) {
            for (k, v) in p {
                base.insert(k.clone(), v.clone());
            }
        }
        let next: OllamaDaemonConfig = serde_json::from_value(cur_val)?;
        guard.config = next;
        fs::create_dir_all(&self.config_dir)?;
        fs::write(&self.config_path, serde_json::to_string_pretty(&guard.config)?)?;
        drop(guard);
        Ok(self.get_state())
    }

    fn push_log_inner(inner: &Arc<Mutex<DaemonInner>>, activity: &Arc<ActivityLogger>, line: &str) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return;
        }
        {
            let mut guard = inner.lock().unwrap();
            guard.recent_logs.push(trimmed.to_string());
            if guard.recent_logs.len() > MAX_DAEMON_LOG_LINES {
                let excess = guard.recent_logs.len() - MAX_DAEMON_LOG_LINES;
                guard.recent_logs.drain(0..excess);
            }
        }
        activity.log(
            "ollama",
            infer_ollama_log_level(trimmed),
            None,
            trimmed,
            None,
            None,
            None,
        );
    }

    pub async fn start_managed(
        &self,
        client: &reqwest::Client,
        binary_path: &str,
        lib_dir: Option<&str>,
        engine: &OllamaEngineSettings,
    ) -> (bool, String, OllamaDaemonState) {
        let config = self.get_state().config;
        let host_port = config.host_bind.replacen("0.0.0.0", "127.0.0.1", 1);
        let probe_url = if host_port.starts_with("http") {
            host_port
        } else {
            format!("http://{host_port}")
        };

        let already = ping_ollama_host(client, Some(&probe_url), None).await;
        if already.connected && !self.get_state().managed_by_studio {
            return (
                true,
                format!(
                    "An Ollama daemon is already listening on {probe_url} (v{}). Stop the external service first (e.g. `systemctl stop ollama`) if you want Ollama Studio to launch it with your selected runtime & custom environment variables.",
                    already.version.unwrap_or_default()
                ),
                self.get_state(),
            );
        }

        if self.get_state().managed_by_studio {
            let _ = self.stop_managed().await;
        }

        let binary = if binary_path.trim().is_empty() {
            "ollama"
        } else {
            binary_path.trim()
        };
        let env_vars = build_ollama_daemon_env(&config, Some(engine), lib_dir);
        let args = vec!["serve".to_string()];
        let host_cmd = build_host_spawn_command(binary, &args, None, Some(&env_vars));

        {
            self.inner.lock().unwrap().recent_logs.clear();
        }
        Self::push_log_inner(
            &self.inner,
            &self.activity,
            &format!(
                "[Ollama Studio] Launching {binary} serve (OLLAMA_CONTEXT_LENGTH={}, FLASH_ATTENTION={}, KV_CACHE={})",
                env_vars.get("OLLAMA_CONTEXT_LENGTH").map(String::as_str).unwrap_or("32768"),
                env_vars.get("OLLAMA_FLASH_ATTENTION").map(String::as_str).unwrap_or("1"),
                env_vars.get("OLLAMA_KV_CACHE_TYPE").map(String::as_str).unwrap_or("f16"),
            ),
        );

        let mut cmd = tokio::process::Command::new(&host_cmd.command);
        cmd.args(&host_cmd.args)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        if !is_running_in_flatpak() {
            cmd.envs(&env_vars);
        }
        if config.stop_on_studio_quit {
            cmd.kill_on_drop(true);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                return (
                    false,
                    format!("Failed to launch {binary} serve: {e}"),
                    self.get_state(),
                );
            }
        };

        let pid = child.id();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        {
            let mut guard = self.inner.lock().unwrap();
            guard.managed_pid = pid;
            guard.child = Some(child);
        }

        if let Some(out) = stdout {
            let inner = Arc::clone(&self.inner);
            let act = Arc::clone(&self.activity);
            tokio::spawn(async move {
                let mut lines = BufReader::new(out).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    Self::push_log_inner(&inner, &act, &line);
                }
            });
        }
        if let Some(err) = stderr {
            let inner = Arc::clone(&self.inner);
            let act = Arc::clone(&self.activity);
            tokio::spawn(async move {
                let mut lines = BufReader::new(err).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    Self::push_log_inner(&inner, &act, &line);
                }
            });
        }

        for _ in 0..12 {
            tokio::time::sleep(Duration::from_millis(350)).await;
            let ping = ping_ollama_host(client, Some(&probe_url), None).await;
            if ping.connected {
                return (
                    true,
                    format!(
                        "Managed Ollama daemon started on {probe_url} (v{}).",
                        ping.version.unwrap_or_default()
                    ),
                    self.get_state(),
                );
            }
        }

        (
            false,
            "Launched managed `ollama serve`, but it did not respond within 4 seconds. Check daemon logs below.".to_string(),
            self.get_state(),
        )
    }

    pub async fn stop_managed(&self) -> (bool, String, OllamaDaemonState) {
        let child = {
            let mut guard = self.inner.lock().unwrap();
            guard.managed_pid = None;
            guard.child.take()
        };
        let Some(mut c) = child else {
            return (
                true,
                "No Studio-managed Ollama daemon is currently running.".to_string(),
                self.get_state(),
            );
        };
        let _ = c.start_kill();
        let _ = tokio::time::timeout(Duration::from_secs(2), c.wait()).await;
        (
            true,
            "Stopped Studio-managed Ollama daemon.".to_string(),
            self.get_state(),
        )
    }
}

// ─── Ollama Runtime Manager ─────────────────────────────────────────────────

pub fn normalize_linux_arch() -> &'static str {
    if std::env::consts::ARCH == "aarch64" {
        "arm64"
    } else {
        "amd64"
    }
}

#[derive(Deserialize)]
struct GhAsset {
    name: Option<String>,
    size: Option<u64>,
    browser_download_url: Option<String>,
}

#[derive(Deserialize)]
struct GhRelease {
    tag_name: Option<String>,
    name: Option<String>,
    published_at: Option<String>,
    prerelease: Option<bool>,
    draft: Option<bool>,
    assets: Option<Vec<GhAsset>>,
}

fn classify_linux_asset(name: &str) -> Option<(&'static str, &'static str, &'static str, u8)> {
    let lower = name.to_ascii_lowercase();
    if !lower.starts_with("ollama-linux-") {
        return None;
    }
    let is_zst = lower.ends_with(".tar.zst");
    let is_tgz = lower.ends_with(".tgz") || lower.ends_with(".tar.gz");
    if !is_zst && !is_tgz {
        return None;
    }
    let prio = if is_zst { 2 } else { 1 };
    if lower.starts_with("ollama-linux-amd64-rocm.") {
        Some(("amd64", "rocm", "AMD ROCm (x86_64)", prio))
    } else if lower.starts_with("ollama-linux-amd64.") {
        Some((
            "amd64",
            "standard",
            "Standard CPU / CUDA / Vulkan (x86_64)",
            prio,
        ))
    } else if lower.starts_with("ollama-linux-arm64-jetpack") {
        Some(("arm64", "jetpack", "NVIDIA Jetson JetPack (ARM64)", prio))
    } else if lower.starts_with("ollama-linux-arm64.") {
        Some(("arm64", "arm64", "Standard Linux (ARM64)", prio))
    } else {
        None
    }
}

fn directory_size_bytes(dir: &Path) -> u64 {
    let mut total = 0;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                total += directory_size_bytes(&path);
            } else if let Ok(meta) = fs::metadata(&path) {
                total += meta.len();
            }
        }
    }
    total
}

pub struct OllamaRuntimeManager {
    runtimes_dir: PathBuf,
    cache_dir: PathBuf,
    cancels: Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>,
    tx: broadcast::Sender<RuntimeDownloadProgress>,
}

impl OllamaRuntimeManager {
    pub fn new(data_dir: Option<PathBuf>, cache_dir: Option<PathBuf>) -> Self {
        let xdg = resolve_xdg_paths();
        let (tx, _) = broadcast::channel(64);
        Self {
            runtimes_dir: data_dir
                .unwrap_or_else(|| PathBuf::from(xdg.data_dir))
                .join("runtimes"),
            cache_dir: cache_dir
                .unwrap_or_else(|| PathBuf::from(xdg.cache_dir))
                .join("runtime-downloads"),
            cancels: Arc::new(Mutex::new(HashMap::new())),
            tx,
        }
    }

    pub fn subscribe_progress(&self) -> broadcast::Receiver<RuntimeDownloadProgress> {
        self.tx.subscribe()
    }

    async fn detect_system_runtime(&self) -> InstalledOllamaRuntime {
        let (code, which_out, _, _) = run_host_cmd("which", &["ollama"], 3).await;
        let binary_path = if code == 0 {
            which_out
                .lines()
                .next()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("ollama")
                .to_string()
        } else {
            "ollama".to_string()
        };

        let (_, ver_out, ver_err, _) = run_host_cmd(&binary_path, &["--version"], 3).await;
        let combined = format!("{ver_out} {ver_err}");
        let re = Regex::new(r"(\d+\.\d+\.\d+[^\s]*)").unwrap();
        let version = re
            .captures(&combined)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_string())
            .unwrap_or_else(|| {
                let t = combined.trim();
                if t.is_empty() {
                    "Not detected".to_string()
                } else {
                    t.chars().take(48).collect()
                }
            });

        InstalledOllamaRuntime {
            id: "system".to_string(),
            name: "System Ollama (Host PATH)".to_string(),
            version,
            flavor: "system".to_string(),
            arch: normalize_linux_arch().to_string(),
            binary_path,
            lib_dir: None,
            size_bytes: None,
            installed_at: None,
            is_system: true,
        }
    }

    pub async fn list_installed_runtimes(&self) -> Vec<InstalledOllamaRuntime> {
        let mut list = vec![self.detect_system_runtime().await];
        if let Ok(entries) = fs::read_dir(&self.runtimes_dir) {
            for entry in entries.flatten() {
                if !entry.path().is_dir() {
                    continue;
                }
                let meta_path = entry.path().join("meta.json");
                if let Ok(raw) = fs::read_to_string(&meta_path) {
                    if let Ok(mut rt) = serde_json::from_str::<InstalledOllamaRuntime>(&raw) {
                        if Path::new(&rt.binary_path).exists() {
                            rt.is_system = false;
                            list.push(rt);
                        }
                    }
                }
            }
        }
        list
    }

    pub async fn resolve_runtime_binary(&self, runtime_id: &str) -> (String, Option<String>) {
        if runtime_id.is_empty() || runtime_id == "system" {
            return ("ollama".to_string(), None);
        }
        for rt in self.list_installed_runtimes().await {
            if rt.id == runtime_id && !rt.is_system && Path::new(&rt.binary_path).exists() {
                return (rt.binary_path, rt.lib_dir);
            }
        }
        ("ollama".to_string(), None)
    }

    pub async fn list_remote_releases(
        &self,
        client: &reqwest::Client,
        include_prereleases: bool,
    ) -> Result<Vec<RemoteOllamaReleaseAsset>> {
        let resp = client
            .get("https://api.github.com/repos/ollama/ollama/releases?per_page=15")
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "Ollama-Studio/1.0")
            .timeout(Duration::from_secs(12))
            .send()
            .await?;
        if !resp.status().is_success() {
            return Err(anyhow!(
                "GitHub Releases API returned HTTP {}",
                resp.status()
            ));
        }
        let releases: Vec<GhRelease> = resp.json().await?;
        let host_arch = normalize_linux_arch();
        let mut results = Vec::new();

        for rel in releases {
            if rel.draft == Some(true) {
                continue;
            }
            let is_pre = rel.prerelease == Some(true);
            if is_pre && !include_prereleases {
                continue;
            }
            let Some(tag) = rel.tag_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };

            let mut best_by_flavor: HashMap<&'static str, (u8, RemoteOllamaReleaseAsset)> =
                HashMap::new();
            for asset in rel.assets.unwrap_or_default() {
                let (Some(name), Some(url)) = (
                    asset.name.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                    asset
                        .browser_download_url
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty()),
                ) else {
                    continue;
                };
                let Some((arch, flavor, flavor_label, prio)) = classify_linux_asset(name) else {
                    continue;
                };
                if arch != host_arch {
                    continue;
                }
                let id: String = format!("{tag}-{flavor}")
                    .chars()
                    .map(|c| {
                        if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                            c
                        } else {
                            '-'
                        }
                    })
                    .collect();
                let should_replace = best_by_flavor
                    .get(flavor)
                    .map(|(p, _)| prio > *p)
                    .unwrap_or(true);
                if should_replace {
                    best_by_flavor.insert(
                        flavor,
                        (
                            prio,
                            RemoteOllamaReleaseAsset {
                                id,
                                version: tag.trim_start_matches(['v', 'V']).to_string(),
                                tag_name: tag.to_string(),
                                release_name: rel
                                    .name
                                    .as_deref()
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                    .map(ToString::to_string)
                                    .unwrap_or_else(|| format!("Ollama {tag}")),
                                published_at: rel.published_at.clone().unwrap_or_default(),
                                prerelease: is_pre,
                                flavor: flavor.to_string(),
                                flavor_label: flavor_label.to_string(),
                                arch: arch.to_string(),
                                asset_name: name.to_string(),
                                download_url: url.to_string(),
                                size_bytes: asset.size.unwrap_or(0),
                            },
                        ),
                    );
                }
            }

            for (_, (_, item)) in best_by_flavor {
                results.push(item);
            }
        }

        Ok(results)
    }

    pub fn cancel_download(&self, id: &str) {
        if let Some(tx) = self.cancels.lock().unwrap().remove(id) {
            let _ = tx.send(());
        }
    }

    pub async fn download_and_install_runtime(
        &self,
        client: &reqwest::Client,
        asset: RemoteOllamaReleaseAsset,
    ) -> Result<InstalledOllamaRuntime> {
        {
            if self.cancels.lock().unwrap().contains_key(&asset.id) {
                return Err(anyhow!("Runtime \"{}\" is already downloading.", asset.id));
            }
        }
        fs::create_dir_all(&self.runtimes_dir)?;
        fs::create_dir_all(&self.cache_dir)?;

        let archive_path = self.cache_dir.join(&asset.asset_name);
        let target_dir = self.runtimes_dir.join(&asset.id);
        let (cancel_tx, mut cancel_rx) = oneshot::channel();
        self.cancels
            .lock()
            .unwrap()
            .insert(asset.id.clone(), cancel_tx);

        let emit = |status: &str, text: String, dl: u64, total: u64, pct: u64, err: Option<String>| {
            let _ = self.tx.send(RuntimeDownloadProgress {
                id: asset.id.clone(),
                version: asset.version.clone(),
                flavor_label: asset.flavor_label.clone(),
                status: status.to_string(),
                status_text: text,
                downloaded_bytes: dl,
                total_bytes: total,
                percent: pct,
                error: err,
            });
        };

        emit(
            "downloading",
            format!("Downloading {}...", asset.asset_name),
            0,
            asset.size_bytes,
            0,
            None,
        );

        let resp_res = tokio::select! {
            _ = &mut cancel_rx => {
                self.cancels.lock().unwrap().remove(&asset.id);
                emit("cancelled", "Download cancelled".to_string(), 0, asset.size_bytes, 0, None);
                return Err(anyhow!("Runtime download cancelled"));
            }
            r = client.get(&asset.download_url).header("User-Agent", "Ollama-Studio/1.0").send() => r,
        };

        let resp = match resp_res {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                let msg = format!("Download failed with HTTP {}", r.status());
                self.cancels.lock().unwrap().remove(&asset.id);
                emit("error", msg.clone(), 0, asset.size_bytes, 0, Some(msg.clone()));
                return Err(anyhow!(msg));
            }
            Err(e) => {
                let msg = e.to_string();
                self.cancels.lock().unwrap().remove(&asset.id);
                emit("error", msg.clone(), 0, asset.size_bytes, 0, Some(msg.clone()));
                return Err(anyhow!(msg));
            }
        };

        let total_bytes = resp.content_length().unwrap_or(asset.size_bytes);
        let mut downloaded: u64 = 0;
        let mut last_emit = Instant::now();
        let mut file = tokio::fs::File::create(&archive_path).await?;
        let mut stream = resp.bytes_stream();

        loop {
            let next = tokio::select! {
                _ = &mut cancel_rx => {
                    drop(file);
                    let _ = fs::remove_file(&archive_path);
                    self.cancels.lock().unwrap().remove(&asset.id);
                    emit("cancelled", "Download cancelled".to_string(), downloaded, total_bytes, 0, None);
                    return Err(anyhow!("Runtime download cancelled"));
                }
                item = stream.next() => item,
            };
            let Some(chunk_res) = next else {
                break;
            };
            let bytes = chunk_res?;
            file.write_all(&bytes).await?;
            downloaded += bytes.len() as u64;
            if last_emit.elapsed() >= Duration::from_millis(180) {
                last_emit = Instant::now();
                let pct = if total_bytes > 0 {
                    ((downloaded as f64 / total_bytes as f64) * 90.0).round().min(90.0) as u64
                } else {
                    0
                };
                emit(
                    "downloading",
                    format!("Downloading {}...", asset.asset_name),
                    downloaded,
                    total_bytes,
                    pct,
                    None,
                );
            }
        }
        file.flush().await?;
        drop(file);

        emit(
            "extracting",
            format!("Extracting {}...", asset.asset_name),
            downloaded,
            total_bytes,
            93,
            None,
        );

        if target_dir.exists() {
            fs::remove_dir_all(&target_dir)?;
        }
        fs::create_dir_all(&target_dir)?;

        let is_zst = asset.asset_name.to_ascii_lowercase().ends_with(".tar.zst");
        let mut tar_cmd = tokio::process::Command::new("tar");
        if is_zst {
            tar_cmd.arg("--zstd").arg("-xf");
        } else {
            tar_cmd.arg("-xzf");
        }
        tar_cmd.arg(&archive_path).arg("-C").arg(&target_dir);
        let tar_out = tokio::time::timeout(Duration::from_secs(180), tar_cmd.output()).await??;
        let _ = fs::remove_file(&archive_path);
        self.cancels.lock().unwrap().remove(&asset.id);

        if !tar_out.status.success() {
            let msg = format!(
                "Failed to extract archive: {}",
                String::from_utf8_lossy(&tar_out.stderr)
            );
            emit("error", msg.clone(), downloaded, total_bytes, 0, Some(msg.clone()));
            return Err(anyhow!(msg));
        }

        let bin1 = target_dir.join("bin").join("ollama");
        let bin2 = target_dir.join("ollama");
        let binary_path = if bin1.exists() {
            bin1
        } else if bin2.exists() {
            bin2
        } else {
            let msg = "Extracted archive did not contain an `ollama` executable.".to_string();
            emit("error", msg.clone(), downloaded, total_bytes, 0, Some(msg.clone()));
            return Err(anyhow!(msg));
        };

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&binary_path, fs::Permissions::from_mode(0o755));
        }

        let lib_candidate = target_dir.join("lib").join("ollama");
        let lib_dir = if lib_candidate.exists() {
            Some(lib_candidate.to_string_lossy().to_string())
        } else {
            None
        };

        let installed = InstalledOllamaRuntime {
            id: asset.id.clone(),
            name: format!("Ollama v{} ({})", asset.version, asset.flavor_label),
            version: asset.version.clone(),
            flavor: asset.flavor.clone(),
            arch: asset.arch.clone(),
            binary_path: binary_path.to_string_lossy().to_string(),
            lib_dir,
            size_bytes: Some(directory_size_bytes(&target_dir)),
            installed_at: Some(Utc::now().to_rfc3339()),
            is_system: false,
        };

        fs::write(
            target_dir.join("meta.json"),
            serde_json::to_string_pretty(&installed)?,
        )?;

        emit(
            "completed",
            format!("Installed Ollama v{}", asset.version),
            total_bytes,
            total_bytes,
            100,
            None,
        );

        Ok(installed)
    }

    pub fn uninstall_runtime(&self, runtime_id: &str) -> Result<()> {
        if runtime_id.is_empty() || runtime_id == "system" {
            return Err(anyhow!("Cannot uninstall the host system Ollama binary."));
        }
        if runtime_id.contains('/') || runtime_id.contains("..") {
            return Err(anyhow!("Invalid runtime identifier."));
        }
        let target = self.runtimes_dir.join(runtime_id);
        if target.exists() {
            fs::remove_dir_all(target)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_power_user_daemon_env() {
        let cfg = OllamaDaemonConfig {
            gpu_overhead_mb: 512,
            sched_spread: true,
            no_history: true,
            max_queue: 256,
            load_timeout: "15m".to_string(),
            ..Default::default()
        };
        let env = build_ollama_daemon_env(&cfg, None, None);
        assert_eq!(
            env.get("OLLAMA_GPU_OVERHEAD").map(String::as_str),
            Some("536870912")
        );
        assert_eq!(env.get("OLLAMA_SCHED_SPREAD").map(String::as_str), Some("1"));
        assert_eq!(env.get("OLLAMA_NOHISTORY").map(String::as_str), Some("1"));
        assert_eq!(env.get("OLLAMA_MAX_QUEUE").map(String::as_str), Some("256"));
        assert_eq!(
            env.get("OLLAMA_LOAD_TIMEOUT").map(String::as_str),
            Some("15m")
        );
    }

    #[test]
    fn parses_show_model_parameters() {
        let payload = json!({
            "parameters": "num_ctx 32768\ntemperature 0.6\nnum_gpu 99\n",
            "capabilities": ["completion", "tools"],
            "model_info": {
                "general.architecture": "qwen2",
                "general.parameter_count": 14000000000u64,
                "qwen2.context_length": 131072u64
            }
        });
        let info = parse_show_model_response("qwen2.5:14b", &payload);
        assert_eq!(info.tuned_num_ctx, Some(32768));
        assert_eq!(info.tuned_temperature, Some(0.6));
        assert_eq!(info.tuned_num_gpu, Some(99));
        assert_eq!(info.context_length, Some(131072));
        assert_eq!(info.architecture.as_deref(), Some("qwen2"));
    }
}
