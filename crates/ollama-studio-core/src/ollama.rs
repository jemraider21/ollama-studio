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
use futures_util::{StreamExt, TryStreamExt};
use tokio_util::io::StreamReader;
use tokio_util::sync::CancellationToken;
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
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

static SHOW_METADATA_CACHE: OnceLock<Mutex<HashMap<String, OllamaModelShowInfo>>> =
    OnceLock::new();

fn show_cache() -> &'static Mutex<HashMap<String, OllamaModelShowInfo>> {
    SHOW_METADATA_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn classify_model_metadata(
    name: &str,
    details: &OllamaModelDetails,
    show: Option<&OllamaModelShowInfo>,
) -> (Vec<String>, String, bool, Option<u64>, Option<String>) {
    let lower_name = name.to_ascii_lowercase();
    let base_name = lower_name.split(':').next().unwrap_or(&lower_name);
    let family_lower = details
        .family
        .as_deref()
        .unwrap_or("")
        .to_ascii_lowercase();
    let families_lower: Vec<String> = details
        .families
        .as_ref()
        .map(|list| list.iter().map(|f| f.to_ascii_lowercase()).collect())
        .unwrap_or_default();
    let arch_lower = show
        .and_then(|s| s.architecture.as_deref())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut caps: BTreeSet<String> = BTreeSet::new();
    if let Some(s) = show {
        for c in &s.capabilities {
            let trimmed = c.trim().to_ascii_lowercase();
            if !trimmed.is_empty() {
                caps.insert(trimmed);
            }
        }
    }

    let infer_capabilities = caps.is_empty();

    // Detect embedding models
    let is_embedding_name = base_name.contains("embed")
        || base_name.contains("bge-m3")
        || base_name.contains("bge-large")
        || base_name.contains("bge-small")
        || base_name.contains("bge-base")
        || base_name.contains("all-minilm")
        || base_name.contains("nomic-embed")
        || base_name.contains("mxbai-embed")
        || base_name.contains("snowflake-arctic-embed")
        || base_name.contains("paraphrase-multilingual");
    let is_embedding_arch = matches!(
        arch_lower.as_str(),
        "bert" | "nomic-bert" | "xlm-roberta" | "jina-bert-v2"
    ) || matches!(family_lower.as_str(), "bert" | "nomic-bert");
    if infer_capabilities && (is_embedding_name || is_embedding_arch) {
        caps.insert("embedding".to_string());
    }

    // Detect reranker / decision / safety-classifier models
    let is_reranker = base_name.contains("rerank")
        || base_name.contains("cross-encoder")
        || base_name.contains("decision")
        || base_name.contains("shieldgemma")
        || base_name.contains("llama-guard")
        || base_name.contains("granite-guardian");
    if is_reranker {
        caps.insert("reranker".to_string());
    }

    // Detect speculative drafter models
    let is_drafter = base_name.contains("draft")
        || base_name.contains("speculative")
        || base_name.contains("-eagle")
        || base_name.contains("-medusa");
    if is_drafter {
        caps.insert("drafter".to_string());
    }

    // Detect vision / multimodal capability
    let has_vision_family = families_lower.iter().any(|f| {
        matches!(
            f.as_str(),
            "clip"
                | "mllama"
                | "llava"
                | "qwen2vl"
                | "qwen25vl"
                | "qwen3vl"
                | "minicpmv"
                | "mistral3"
                | "gemma3"
                | "gemma4"
        ) || f.contains("vision")
            || f.contains("vl")
    });
    let has_vision_name = base_name.contains("llava")
        || base_name.contains("-vl")
        || base_name.contains("vision")
        || base_name.contains("minicpm-v")
        || base_name.contains("moondream")
        || base_name.contains("bakllava")
        || base_name.contains("pixtral");
    if infer_capabilities && (has_vision_family || has_vision_name) {
        caps.insert("vision".to_string());
    }

    // Detect thinking / reasoning capability
    let has_reasoning_name = base_name.contains("deepseek-r1")
        || base_name.contains("qwq")
        || base_name.contains("reasoning")
        || base_name.contains("thinking")
        || base_name.contains("cogito")
        || base_name.contains("magistral")
        || base_name.contains("gpt-oss")
        || base_name.contains("openthinker")
        || base_name.contains("marco-o1");
    if caps.contains("thinking") || has_reasoning_name {
        caps.insert("reasoning".to_string());
        if infer_capabilities && has_reasoning_name {
            caps.insert("thinking".to_string());
        }
    }

    // Detect coding / FIM capability
    let has_code_name = base_name.contains("coder")
        || base_name.contains("codellama")
        || base_name.contains("starcoder")
        || base_name.contains("codestral")
        || base_name.contains("devstral")
        || base_name.contains("codegemma")
        || base_name.contains("codeqwen")
        || base_name.contains("qwen3-coder");
    if caps.contains("insert") || has_code_name {
        caps.insert("code".to_string());
    }

    // Detect tuned variant (baked custom parameters or derived parent model)
    let has_parent = details
        .parent_model
        .as_deref()
        .map(str::trim)
        .is_some_and(|p| !p.is_empty() && p != name);
    let has_baked_tuning = show.is_some_and(|s| {
        s.tuned_num_ctx.is_some() || s.tuned_num_gpu.is_some()
    });
    let is_tuned_name = lower_name.contains("-tuned")
        || lower_name.ends_with("-32k")
        || lower_name.ends_with("-64k")
        || lower_name.ends_with("-128k")
        || lower_name.ends_with("-256k");
    let is_tuned = has_parent || has_baked_tuning || is_tuned_name;
    if is_tuned {
        caps.insert("tuned".to_string());
    }

    // Determine primary LM Studio–style role
    let role = if caps.contains("reranker") {
        "reranker"
    } else if caps.contains("drafter") {
        "drafter"
    } else if caps.contains("embedding") && !caps.contains("completion") && !caps.contains("tools") {
        "embedding"
    } else if caps.contains("vision") {
        "vision"
    } else if caps.contains("thinking") || caps.contains("reasoning") {
        "reasoning"
    } else {
        "llm"
    };

    let context_length = show.and_then(|s| s.tuned_num_ctx.or(s.context_length));
    let architecture = show.and_then(|s| s.architecture.clone());

    (
        caps.into_iter().collect(),
        role.to_string(),
        is_tuned,
        context_length,
        architecture,
    )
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
    let raw_items = data.models.unwrap_or_default();

    // Enrich installed models concurrently with digest-cached /api/show metadata
    let enriched: Vec<(RawTagModel, Option<OllamaModelShowInfo>)> =
        futures_util::stream::iter(raw_items.into_iter().map(|item| {
            let client = client.clone();
            let target = target.clone();
            let headers = headers.cloned();
            async move {
                let cache_key = item.digest.as_deref()
                    .filter(|digest| !digest.trim().is_empty())
                    .map(|digest| format!("{target}|{}|{digest}", item.name));
                if let (Some(key), Ok(guard)) = (&cache_key, show_cache().lock()) {
                    if let Some(cached) = guard.get(key) {
                        return (item, Some(cached.clone()));
                    }
                }
                let fetched = tokio::time::timeout(
                    Duration::from_secs(3),
                    show_ollama_model(&client, &item.name, Some(&target), headers.as_ref()),
                )
                .await
                .ok()
                .and_then(Result::ok);
                if let (Some(cache_key), Some(info)) = (cache_key, &fetched) {
                    if let Ok(mut guard) = show_cache().lock() {
                        if guard.len() > 512 {
                            guard.clear();
                        }
                        guard.insert(cache_key, info.clone());
                    }
                }
                (item, fetched)
            }
        }))
        .buffered(8)
        .collect()
        .await;

    Ok(enriched
        .into_iter()
        .map(|(item, show)| {
            let size = item.size.unwrap_or(0);
            let source = infer_model_source(&item.name).to_string();
            let fit = estimate_memory_fit(Some(size), hardware);
            let details = item.details.unwrap_or_default();
            let (capabilities, role, is_tuned, context_length, architecture) =
                classify_model_metadata(&item.name, &details, show.as_ref());
            InstalledOllamaModel {
                model: item.model.unwrap_or_else(|| item.name.clone()),
                name: item.name,
                modified_at: item.modified_at.unwrap_or_default(),
                size,
                digest: item.digest.unwrap_or_default(),
                details,
                source,
                fit,
                capabilities,
                role: Some(role),
                is_tuned_variant: Some(is_tuned),
                context_length,
                architecture,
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

async fn finish_model_request(response: reqwest::Response) -> Result<()> {
    let result: Value = response.json().await?;
    if let Some(message) = result["error"].as_str() {
        return Err(anyhow!("{message}"));
    }
    Ok(())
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
    finish_model_request(resp).await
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
    finish_model_request(resp).await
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
    finish_model_request(resp).await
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
    finish_model_request(resp).await?;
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
    #[serde(default)]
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
        let mut jobs_guard = self.jobs.lock().unwrap();
        for existing in jobs_guard.values() {
            if existing.model_ref == input.model_ref
                && existing.host_url == input.host_url
                && matches!(existing.status.as_str(), "queued" | "pulling" | "verifying")
            {
                return existing.clone();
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
        jobs_guard.insert(id.clone(), job.clone());
        self.cancels.lock().unwrap().insert(id.clone(), cancel_tx);
        drop(jobs_guard);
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

            let stream = resp.bytes_stream().map_err(std::io::Error::other);
            let mut lines = BufReader::new(StreamReader::new(stream)).lines();
            let mut layers: HashMap<String, (u64, u64)> = HashMap::new();
            let mut last_bytes = 0;
            let mut last_ts = Instant::now();
            let mut last_emit = Instant::now();

            let result: Result<()> = async {
                loop {
                    let line = tokio::select! {
                        _ = &mut cancel_rx => {
                            mark_pull_cancelled(&jobs, &tx, &job_id);
                            return Ok(());
                        }
                        line = lines.next_line() => line?,
                    };
                    let line = line.ok_or_else(|| anyhow!("Pull stream ended before Ollama reported success"))?;
                    if line.trim().is_empty() {
                        continue;
                    }
                    let chunk: PullProgressChunk = serde_json::from_str(&line)?;
                    if let Some(message) = chunk.error {
                        return Err(anyhow!(message));
                    }
                    let success = chunk.status.eq_ignore_ascii_case("success");
                    {
                        let mut guard = jobs.lock().unwrap();
                        let Some(job) = guard.get_mut(&job_id) else {
                            return Ok(());
                        };
                        if let Some(digest) = chunk.digest {
                            let layer = layers.entry(digest.clone()).or_default();
                            if let Some(completed) = chunk.completed {
                                layer.0 = completed;
                            }
                            if let Some(total) = chunk.total {
                                layer.1 = total;
                            }
                            job.digest = Some(digest);
                            job.completed_bytes = layers.values().map(|l| l.0).sum();
                            job.total_bytes = layers.values().map(|l| l.1).sum();
                        }
                        let dt = last_ts.elapsed().as_secs_f64();
                        if dt >= 0.4 {
                            job.bytes_per_sec = (job.completed_bytes.saturating_sub(last_bytes) as f64 / dt).round() as u64;
                            last_bytes = job.completed_bytes;
                            last_ts = Instant::now();
                        }
                        job.status_text = chunk.status;
                        if success {
                            job.status = "completed".into();
                            job.finished_at = Some(Utc::now().to_rfc3339());
                            job.bytes_per_sec = 0;
                            job.percent = 100;
                        } else {
                            job.status = if job.status_text.contains("verifying") {
                                "verifying"
                            } else {
                                "pulling"
                            }.into();
                            if job.total_bytes > 0 {
                                job.percent = (100.0 * job.completed_bytes as f64 / job.total_bytes as f64).round().min(100.0) as u64;
                            }
                        }
                    }
                    if success || last_emit.elapsed() >= Duration::from_millis(120) {
                        emit_jobs(&jobs, &tx);
                        last_emit = Instant::now();
                    }
                    if success {
                        return Ok(());
                    }
                }
            }.await;
            if let Err(error) = result {
                mark_pull_error(&jobs, &tx, &job_id, error.to_string());
            }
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
    cancels: Arc<Mutex<HashMap<String, CancellationToken>>>,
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
                                base_archive: None,
                                asset_name: name.to_string(),
                                download_url: url.to_string(),
                                size_bytes: asset.size.unwrap_or(0),
                            },
                        ),
                    );
                }
            }

            if let Some((_, standard)) = best_by_flavor.get("standard") {
                let base = crate::types::RuntimeArchive {
                    asset_name: standard.asset_name.clone(),
                    download_url: standard.download_url.clone(),
                    size_bytes: standard.size_bytes,
                };
                if let Some((_, rocm)) = best_by_flavor.get_mut("rocm") {
                    rocm.base_archive = Some(base);
                }
            }
            for (_, (_, item)) in best_by_flavor {
                results.push(item);
            }
        }

        Ok(results)
    }

    pub fn cancel_download(&self, id: &str) {
        if let Some(cancel) = self.cancels.lock().unwrap().get(id) {
            cancel.cancel();
        }
    }

    pub async fn download_and_install_runtime(
        &self,
        client: &reqwest::Client,
        asset: RemoteOllamaReleaseAsset,
    ) -> Result<InstalledOllamaRuntime> {
        let cancel = CancellationToken::new();
        {
            let mut active = self.cancels.lock().unwrap();
            if active.contains_key(&asset.id) {
                return Err(anyhow!("Runtime \"{}\" is already downloading.", asset.id));
            }
            active.insert(asset.id.clone(), cancel.clone());
        }
        let result = self.install_runtime(client, &asset, &cancel).await;
        if let Err(error) = &result {
            let message = error.to_string();
            let _ = self.tx.send(RuntimeDownloadProgress {
                id: asset.id.clone(),
                version: asset.version.clone(),
                flavor_label: asset.flavor_label.clone(),
                status: if cancel.is_cancelled() { "cancelled" } else { "error" }.into(),
                status_text: message.clone(),
                downloaded_bytes: 0,
                total_bytes: asset.size_bytes,
                percent: 0,
                error: if cancel.is_cancelled() { None } else { Some(message) },
            });
        }
        self.cancels.lock().unwrap().remove(&asset.id);
        result
    }

    async fn install_runtime(
        &self,
        client: &reqwest::Client,
        asset: &RemoteOllamaReleaseAsset,
        cancel: &CancellationToken,
    ) -> Result<InstalledOllamaRuntime> {
        fs::create_dir_all(&self.runtimes_dir)?;
        fs::create_dir_all(&self.cache_dir)?;
        let target_dir = self.runtimes_dir.join(&asset.id);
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

        // Validate the complete replacement before touching an installed runtime.
        let staging = tempfile::tempdir_in(&self.runtimes_dir)?;
        let extracted = staging.path().join("extracted");
        fs::create_dir(&extracted)?;

        let mut archives = Vec::new();
        if let Some(base) = &asset.base_archive {
            archives.push((&base.asset_name, &base.download_url, base.size_bytes));
        }
        archives.push((&asset.asset_name, &asset.download_url, asset.size_bytes));
        let mut total_bytes = archives.iter().map(|(_, _, size)| size).sum::<u64>();
        let download_percent = |bytes: u64, total: u64| {
            bytes.saturating_mul(90).checked_div(total).unwrap_or(0).min(90)
        };
        let mut downloaded = 0u64;
        for (name, url, listed_size) in archives {
            let archive = tempfile::NamedTempFile::new_in(&self.cache_dir)?;
            let archive_path = archive.path();
            emit(
                "downloading",
                format!("Downloading {}...", name),
                downloaded,
                total_bytes,
                download_percent(downloaded, total_bytes),
                None,
            );

            let resp = tokio::select! {
                _ = cancel.cancelled() => return Err(anyhow!("Runtime download cancelled")),
                response = client.get(url).header("User-Agent", "Ollama-Studio/1.0").send() => response?.error_for_status()?,
            };

            if let Some(size) = resp.content_length() {
                total_bytes = total_bytes.saturating_sub(listed_size).saturating_add(size);
            }
            let mut last_emit = Instant::now();
            let mut file = tokio::fs::File::create(archive_path).await?;
            let mut stream = resp.bytes_stream();

            loop {
                let next = tokio::select! {
                    _ = cancel.cancelled() => return Err(anyhow!("Runtime download cancelled")),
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
                    emit(
                        "downloading",
                        format!("Downloading {}...", name),
                        downloaded,
                        total_bytes,
                        download_percent(downloaded, total_bytes),
                        None,
                    );
                }
            }
            file.flush().await?;
            drop(file);

            emit(
                "extracting",
                format!("Extracting {}...", name),
                downloaded,
                total_bytes,
                if name == &asset.asset_name { 93 } else { download_percent(downloaded, total_bytes) },
                None,
            );

            let is_zst = name.to_ascii_lowercase().ends_with(".tar.zst");
            let mut tar_cmd = tokio::process::Command::new("tar");
            if is_zst {
                tar_cmd.arg("--zstd").arg("-xf");
            } else {
                tar_cmd.arg("-xzf");
            }
            tar_cmd.arg(archive_path).arg("-C").arg(&extracted).kill_on_drop(true);
            let tar_out = tokio::select! {
                _ = cancel.cancelled() => return Err(anyhow!("Runtime download cancelled")),
                result = tokio::time::timeout(Duration::from_secs(180), tar_cmd.output()) => result??,
            };

            if !tar_out.status.success() {
                let msg = format!(
                    "Failed to extract archive: {}",
                    String::from_utf8_lossy(&tar_out.stderr)
                );
                return Err(anyhow!(msg));
            }

        }

        let binary_name = if extracted.join("bin/ollama").is_file() {
            "bin/ollama"
        } else if extracted.join("ollama").is_file() {
            "ollama"
        } else {
            let msg = "Extracted archive did not contain an `ollama` executable.".to_string();
            return Err(anyhow!(msg));
        };

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(extracted.join(binary_name), fs::Permissions::from_mode(0o755))?;
        }

        let lib_candidate = target_dir.join("lib").join("ollama");
        let lib_dir = if extracted.join("lib/ollama").is_dir() {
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
            binary_path: target_dir.join(binary_name).to_string_lossy().to_string(),
            lib_dir,
            size_bytes: Some(directory_size_bytes(&extracted)),
            installed_at: Some(Utc::now().to_rfc3339()),
            is_system: false,
        };

        fs::write(
            extracted.join("meta.json"),
            serde_json::to_string_pretty(&installed)?,
        )?;

        let backup = staging.path().join("previous");
        if target_dir.exists() {
            fs::rename(&target_dir, &backup)?;
        }
        if let Err(error) = fs::rename(&extracted, &target_dir) {
            if backup.exists() {
                // Keep the previous install available even if rollback itself fails.
                let recovery = staging.keep().join("previous");
                fs::rename(&recovery, &target_dir)?;
            }
            return Err(error.into());
        }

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

    #[tokio::test]
    async fn pull_queue_requires_success_and_tracks_every_layer() {
        use axum::{routing::post, Json, Router};
        let app = Router::new().route("/api/pull", post(|Json(input): Json<Value>| async move {
            match input["name"].as_str().unwrap() {
                "missing" => r#"{"error":"manifest not found"}"#,
                "incomplete" => r#"{"status":"pulling manifest"}"#,
                _ => concat!(
                    r#"{"status":"pulling","digest":"a","completed":10,"total":20}"#, "\n",
                    r#"{"status":"pulling","digest":"a","completed":20,"total":20}"#, "\n",
                    r#"{"status":"pulling","digest":"b","completed":5,"total":5}"#, "\n",
                    r#"{"status":"success"}"#,
                ),
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host_url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let queue = PullQueueManager::new();
        let mut events = queue.subscribe();
        for name in ["missing", "incomplete", "complete"] {
            let input = StartPullInput {
                model_ref: name.into(),
                host_id: "local".into(),
                host_url: host_url.clone(),
                provider_id: "library".into(),
            };
            let job = queue.start_pull(reqwest::Client::new(), input, None);
            let finished = tokio::time::timeout(Duration::from_secs(3), async {
                loop {
                    let jobs = events.recv().await.unwrap();
                    if let Some(job) = jobs.into_iter().find(|j| j.id == job.id && j.finished_at.is_some()) {
                        break job;
                    }
                }
            }).await.unwrap();
            match name {
                "missing" => assert_eq!(finished.error.as_deref(), Some("manifest not found")),
                "incomplete" => assert_eq!(finished.status, "error"),
                _ => {
                    assert_eq!(finished.status, "completed");
                    assert_eq!((finished.completed_bytes, finished.total_bytes), (25, 25));
                }
            }
        }
        server.abort();
    }

    #[tokio::test]
    async fn failed_runtime_replacement_preserves_install_and_allows_retry() {
        use axum::{routing::get, Router};

        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().to_path_buf();
        let manager = OllamaRuntimeManager::new(Some(root.clone()), Some(root.clone()));
        let old_binary = root.join("runtimes/test-runtime/bin/ollama");
        fs::create_dir_all(old_binary.parent().unwrap()).unwrap();
        fs::write(&old_binary, b"old runtime").unwrap();

        fs::write(root.join("ollama"), b"replacement runtime").unwrap();
        let archive = std::process::Command::new("tar")
            .current_dir(&root)
            .args(["-czf", "-", "ollama"])
            .output()
            .unwrap();
        assert!(archive.status.success());
        let app = Router::new()
            .route("/invalid", get(|| async { "broken archive" }))
            .route("/valid", get(|| async move { archive.stdout }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut asset = RemoteOllamaReleaseAsset {
            id: "test-runtime".into(),
            version: "1".into(),
            tag_name: "v1".into(),
            release_name: "Test runtime".into(),
            published_at: String::new(),
            prerelease: false,
            flavor: "standard".into(),
            flavor_label: "Standard".into(),
            arch: "amd64".into(),
            base_archive: None,
            asset_name: "runtime.tgz".into(),
            download_url: format!("{url}/invalid"),
            size_bytes: 0,
        };
        let client = reqwest::Client::new();
        let mut events = manager.subscribe_progress();
        let error = manager.download_and_install_runtime(&client, asset.clone()).await.unwrap_err();
        assert!(error.to_string().contains("Failed to extract archive"));
        assert_eq!(fs::read(&old_binary).unwrap(), b"old runtime");
        let mut statuses = Vec::new();
        while let Ok(event) = events.try_recv() {
            statuses.push(event.status);
        }
        assert_eq!(statuses.last().map(String::as_str), Some("error"));

        asset.download_url = format!("{url}/valid");
        let installed = manager.download_and_install_runtime(&client, asset).await.unwrap();
        assert_eq!(fs::read(installed.binary_path).unwrap(), b"replacement runtime");
        assert_eq!(fs::read_dir(root.join("runtime-downloads")).unwrap().count(), 0);
        server.abort();
    }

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

    #[tokio::test]
    async fn caches_show_only_for_tags_with_a_digest() {
        use axum::{routing::{get, post}, Json, Router};
        use std::sync::atomic::{AtomicUsize, Ordering};

        let requests = Arc::new(AtomicUsize::new(0));
        let received = requests.clone();
        let revisions = Arc::new(AtomicUsize::new(1));
        let current_revision = revisions.clone();
        let app = Router::new()
            .route("/api/tags", get(move || {
                let digest = current_revision.load(Ordering::SeqCst).to_string();
                async move {
                    Json(json!({"models": [{"name": "stable", "digest": digest}, {"name": "changing"}]}))
                }
            }))
            .route("/api/show", post(move || {
                received.fetch_add(1, Ordering::SeqCst);
                async { Json(json!({"capabilities": ["completion"]})) }
            }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let hardware = HardwareInfo {
            ram_total_bytes: 0, ram_free_bytes: 0, total_vram_bytes: 0,
            gpus: vec![], detected_at: String::new(),
        };
        let client = reqwest::Client::new();
        for (revision, expected_requests) in [(1, 2), (1, 3), (2, 5)] {
            revisions.store(revision, Ordering::SeqCst);
            let models = list_ollama_models(&client, &hardware, Some(&url), None).await.unwrap();
            assert_eq!(models.len(), 2);
            assert!(models.iter().all(|model| model.capabilities == ["completion"]));
            assert_eq!(requests.load(Ordering::SeqCst), expected_requests);
        }
        server.abort();
    }

    #[test]
    fn explicit_capabilities_override_family_and_baked_context_marks_a_variant() {
        let details = OllamaModelDetails {
            families: Some(vec!["gemma3".into()]),
            ..Default::default()
        };
        let show = parse_show_model_response("custom:latest", &json!({
            "capabilities": ["completion"], "parameters": "num_ctx 8192"
        }));
        let (caps, role, tuned, ctx, _) =
            classify_model_metadata("custom:latest", &details, Some(&show));
        assert_eq!(role, "llm");
        assert!(!caps.contains(&"vision".into()));
        assert!(tuned);
        assert_eq!(ctx, Some(8192));
    }

    #[test]
    fn classifies_model_roles_and_capabilities() {
        let empty_details = OllamaModelDetails::default();

        // 1. Embedding model
        let emb_show = parse_show_model_response(
            "nomic-embed-text:latest",
            &json!({
                "capabilities": ["embedding"],
                "model_info": { "general.architecture": "nomic-bert" }
            }),
        );
        let (caps, role, tuned, _, _) =
            classify_model_metadata("nomic-embed-text:latest", &empty_details, Some(&emb_show));
        assert_eq!(role, "embedding");
        assert!(caps.contains(&"embedding".to_string()));
        assert!(!tuned);

        // 2. Multimodal Vision + Tools + Thinking + Tuned variant
        let vision_show = parse_show_model_response(
            "gemma4:26b-64k",
            &json!({
                "parameters": "num_ctx 65536\n",
                "capabilities": ["completion", "vision", "tools", "thinking"],
                "model_info": { "general.architecture": "gemma4", "gemma4.context_length": 131072u64 }
            }),
        );
        let (caps, role, tuned, ctx, _) =
            classify_model_metadata("gemma4:26b-64k", &empty_details, Some(&vision_show));
        assert_eq!(role, "vision");
        assert!(caps.contains(&"vision".to_string()));
        assert!(caps.contains(&"tools".to_string()));
        assert!(caps.contains(&"thinking".to_string()));
        assert!(caps.contains(&"reasoning".to_string()));
        assert!(caps.contains(&"tuned".to_string()));
        assert!(tuned);
        assert_eq!(ctx, Some(65536));

        // 3. Reasoning model
        let (_, role, _, _, _) =
            classify_model_metadata("deepseek-r1:14b", &empty_details, None);
        assert_eq!(role, "reasoning");

        // 4. Reranker / Decision model
        let (_, role, _, _, _) =
            classify_model_metadata("bge-reranker-v2-m3:latest", &empty_details, None);
        assert_eq!(role, "reranker");

        // 5. Speculative drafter model
        let (_, role, _, _, _) =
            classify_model_metadata("qwen2.5-draft:0.5b", &empty_details, None);
        assert_eq!(role, "drafter");

        // 6. Standard coding LLM
        let (caps, role, _, _, _) =
            classify_model_metadata("qwen2.5-coder:7b", &empty_details, None);
        assert_eq!(role, "llm");
        assert!(caps.contains(&"code".to_string()));
    }
}
