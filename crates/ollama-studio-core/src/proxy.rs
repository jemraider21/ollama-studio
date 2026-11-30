use crate::activity::ActivityLogger;
use crate::config::{normalize_host_url, DEFAULT_OLLAMA_HOST};
use crate::env::resolve_xdg_paths;
use crate::types::{ProxyConfig, ProxyStatus, TrafficLogEntry};
use anyhow::Result;
use axum::{
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode},
    response::Response,
    Router,
};
use bytes::Bytes;
use chrono::Utc;
use futures_util::StreamExt;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::net::TcpListener;
use tokio::sync::{broadcast, mpsc, oneshot};
use tokio_stream::wrappers::ReceiverStream;
use uuid::Uuid;

const MAX_TRAFFIC_ENTRIES: usize = 200;
const MAX_BODY_CAPTURE_CHARS: usize = 32_000;

fn classify_endpoint(path: &str) -> &'static str {
    if path.starts_with("/api/") {
        "ollama"
    } else if path.starts_with("/v1/") {
        "openai"
    } else {
        "other"
    }
}

fn redact_headers(headers: &HeaderMap) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for (k, v) in headers {
        let key = k.as_str().to_string();
        let lower = key.to_ascii_lowercase();
        let val = if lower == "authorization" || lower == "x-api-key" || lower == "cookie" {
            "••••••••".to_string()
        } else {
            v.to_str().unwrap_or("").to_string()
        };
        out.insert(key, val);
    }
    out
}

fn extract_tokens(text: &str) -> (Option<u64>, Option<u64>) {
    let mut prompt = None;
    let mut completion = None;
    for raw_line in text.lines().rev() {
        let line = raw_line
            .trim()
            .strip_prefix("data:")
            .map(str::trim)
            .unwrap_or(raw_line.trim());
        if line.is_empty() || line == "[DONE]" || !line.starts_with('{') {
            continue;
        }
        if let Ok(v) = serde_json::from_str::<Value>(line) {
            if let Some(p) = v.get("prompt_eval_count").and_then(|n| n.as_u64()) {
                prompt = Some(p);
            }
            if let Some(c) = v.get("eval_count").and_then(|n| n.as_u64()) {
                completion = Some(c);
            }
            if let Some(p) = v.pointer("/usage/prompt_tokens").and_then(|n| n.as_u64()) {
                prompt = Some(p);
            }
            if let Some(c) = v
                .pointer("/usage/completion_tokens")
                .and_then(|n| n.as_u64())
            {
                completion = Some(c);
            }
            if prompt.is_some() || completion.is_some() {
                break;
            }
        }
    }
    (prompt, completion)
}

struct ProxyInner {
    config: ProxyConfig,
    target_host_url: String,
    running: bool,
    actual_port: Option<u16>,
    last_error: Option<String>,
    logs: Vec<TrafficLogEntry>,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

#[derive(Clone)]
struct ProxyRouterState {
    inner: Arc<Mutex<ProxyInner>>,
    tx: broadcast::Sender<Vec<TrafficLogEntry>>,
    client: reqwest::Client,
    activity: Arc<ActivityLogger>,
}

pub struct InspectingProxyServer {
    config_dir: Option<PathBuf>,
    config_path: Option<PathBuf>,
    inner: Arc<Mutex<ProxyInner>>,
    tx: broadcast::Sender<Vec<TrafficLogEntry>>,
    client: reqwest::Client,
    activity: Arc<ActivityLogger>,
}

impl InspectingProxyServer {
    pub fn new(
        client: reqwest::Client,
        activity: Arc<ActivityLogger>,
        config_dir: Option<PathBuf>,
        persist: bool,
    ) -> Self {
        let (dir_opt, path_opt, config) = if !persist {
            (None, None, ProxyConfig::default())
        } else {
            let dir = config_dir.unwrap_or_else(|| PathBuf::from(resolve_xdg_paths().config_dir));
            let path = dir.join("proxy.json");
            let cfg = fs::read_to_string(&path)
                .ok()
                .and_then(|raw| serde_json::from_str::<ProxyConfig>(&raw).ok())
                .unwrap_or_default();
            (Some(dir), Some(path), cfg)
        };

        let (tx, _) = broadcast::channel(64);
        Self {
            config_dir: dir_opt,
            config_path: path_opt,
            inner: Arc::new(Mutex::new(ProxyInner {
                config,
                target_host_url: DEFAULT_OLLAMA_HOST.to_string(),
                running: false,
                actual_port: None,
                last_error: None,
                logs: Vec::new(),
                shutdown_tx: None,
            })),
            tx,
            client,
            activity,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Vec<TrafficLogEntry>> {
        self.tx.subscribe()
    }

    fn persist_config(&self, config: &ProxyConfig) {
        if let (Some(ref dir), Some(ref path)) = (&self.config_dir, &self.config_path) {
            let _ = fs::create_dir_all(dir);
            if let Ok(raw) = serde_json::to_string_pretty(config) {
                let _ = fs::write(path, raw);
            }
        }
    }

    pub fn get_status(&self) -> ProxyStatus {
        let guard = self.inner.lock().unwrap();
        let port = guard.actual_port.unwrap_or(guard.config.port);
        let host_display = if guard.config.bind_address == "0.0.0.0" {
            "127.0.0.1"
        } else {
            guard.config.bind_address.as_str()
        };
        let mut cfg = guard.config.clone();
        cfg.port = port;
        ProxyStatus {
            running: guard.running,
            listen_url: format!("http://{host_display}:{port}"),
            target_host_url: guard.target_host_url.clone(),
            config: cfg,
            request_count: guard.logs.len(),
            error: guard.last_error.clone(),
        }
    }

    pub fn set_target_host_url(&self, host_url: &str) -> ProxyStatus {
        {
            let mut guard = self.inner.lock().unwrap();
            guard.target_host_url = normalize_host_url(Some(host_url));
        }
        self.get_status()
    }

    pub fn list_logs(&self) -> Vec<TrafficLogEntry> {
        self.inner.lock().unwrap().logs.clone()
    }

    pub fn clear_logs(&self) {
        self.inner.lock().unwrap().logs.clear();
        let _ = self.tx.send(Vec::new());
    }

    pub async fn update_config(&self, patch: Value) -> Result<ProxyStatus> {
        let (was_running, needs_restart, target) = {
            let mut guard = self.inner.lock().unwrap();
            let old_port = guard.config.port;
            let old_bind = guard.config.bind_address.clone();
            let mut cur = serde_json::to_value(&guard.config)?;
            if let (Some(base), Some(p)) = (cur.as_object_mut(), patch.as_object()) {
                for (k, v) in p {
                    base.insert(k.clone(), v.clone());
                }
            }
            guard.config = serde_json::from_value(cur)?;
            self.persist_config(&guard.config);
            let restart = guard.running
                && (guard.config.port != old_port || guard.config.bind_address != old_bind);
            (guard.running, restart, guard.target_host_url.clone())
        };

        if was_running && needs_restart {
            self.stop().await;
            return self.start(Some(&target)).await;
        }
        Ok(self.get_status())
    }

    pub async fn start(&self, target_host_url: Option<&str>) -> Result<ProxyStatus> {
        let (bind_addr, port) = {
            let mut guard = self.inner.lock().unwrap();
            if let Some(url) = target_host_url {
                guard.target_host_url = normalize_host_url(Some(url));
            }
            if guard.running {
                drop(guard);
                return Ok(self.get_status());
            }
            guard.last_error = None;
            (guard.config.bind_address.clone(), guard.config.port)
        };

        let listener = match TcpListener::bind((bind_addr.as_str(), port)).await {
            Ok(l) => l,
            Err(e) => {
                self.inner.lock().unwrap().last_error = Some(e.to_string());
                return Err(e.into());
            }
        };
        let actual_port = listener.local_addr()?.port();
        let (shutdown_tx, shutdown_rx) = oneshot::channel();

        {
            let mut guard = self.inner.lock().unwrap();
            guard.running = true;
            guard.actual_port = Some(actual_port);
            guard.shutdown_tx = Some(shutdown_tx);
        }

        let state = ProxyRouterState {
            inner: Arc::clone(&self.inner),
            tx: self.tx.clone(),
            client: self.client.clone(),
            activity: Arc::clone(&self.activity),
        };
        let app = Router::new().fallback(handle_proxy_request).with_state(state);
        let inner_ref = Arc::clone(&self.inner);

        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = shutdown_rx.await;
                })
                .await;
            let mut guard = inner_ref.lock().unwrap();
            guard.running = false;
            guard.actual_port = None;
            guard.shutdown_tx = None;
        });

        Ok(self.get_status())
    }

    pub async fn stop(&self) -> ProxyStatus {
        let shutdown = {
            let mut guard = self.inner.lock().unwrap();
            guard.running = false;
            guard.actual_port = None;
            guard.shutdown_tx.take()
        };
        if let Some(tx) = shutdown {
            let _ = tx.send(());
        }
        self.get_status()
    }
}

fn upsert_log(
    inner: &Arc<Mutex<ProxyInner>>,
    tx: &broadcast::Sender<Vec<TrafficLogEntry>>,
    entry: TrafficLogEntry,
) {
    let snapshot = {
        let mut guard = inner.lock().unwrap();
        if let Some(pos) = guard.logs.iter().position(|e| e.id == entry.id) {
            guard.logs[pos] = entry;
        } else {
            guard.logs.insert(0, entry);
            if guard.logs.len() > MAX_TRAFFIC_ENTRIES {
                guard.logs.truncate(MAX_TRAFFIC_ENTRIES);
            }
        }
        guard.logs.clone()
    };
    let _ = tx.send(snapshot);
}

async fn handle_proxy_request(State(state): State<ProxyRouterState>, req: Request) -> Response {
    let (config, target_host) = {
        let guard = state.inner.lock().unwrap();
        (guard.config.clone(), guard.target_host_url.clone())
    };

    if config.enable_cors && req.method() == Method::OPTIONS {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header("access-control-allow-origin", "*")
            .header(
                "access-control-allow-methods",
                "GET, POST, PUT, DELETE, OPTIONS",
            )
            .header("access-control-allow-headers", "*")
            .body(Body::empty())
            .unwrap();
    }

    let method = req.method().clone();
    let req_path = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str().to_string())
        .unwrap_or_else(|| "/".to_string());
    let target_url = format!("{target_host}{req_path}");
    let headers = req.headers().clone();
    let started = Instant::now();
    let id = Uuid::new_v4().to_string();

    let raw_bytes = axum::body::to_bytes(req.into_body(), 32 * 1024 * 1024)
        .await
        .unwrap_or_default();

    let mut model = None;
    let mut streamed = false;
    let mut forward_bytes = raw_bytes.clone();
    let mut captured_req: Option<String> = if raw_bytes.is_empty() {
        None
    } else {
        Some(
            String::from_utf8_lossy(&raw_bytes)
                .chars()
                .take(MAX_BODY_CAPTURE_CHARS)
                .collect(),
        )
    };

    let content_type = headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if !raw_bytes.is_empty() && content_type.contains("application/json") {
        if let Ok(mut parsed) = serde_json::from_slice::<Value>(&raw_bytes) {
            model = parsed
                .get("model")
                .and_then(|v| v.as_str())
                .map(ToString::to_string);
            streamed = parsed
                .get("stream")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);

            if let Some(inject_ctx) = config.inject_default_num_ctx.filter(|&v| v > 0) {
                if req_path.starts_with("/api/chat") || req_path.starts_with("/api/generate") {
                    if let Some(obj) = parsed.as_object_mut() {
                        let opts = obj
                            .entry("options")
                            .or_insert_with(|| Value::Object(serde_json::Map::new()));
                        if let Some(opts_map) = opts.as_object_mut() {
                            if !opts_map.contains_key("num_ctx") {
                                opts_map
                                    .insert("num_ctx".to_string(), Value::from(inject_ctx));
                                if let Ok(ser) = serde_json::to_string(&parsed) {
                                    captured_req =
                                        Some(ser.chars().take(MAX_BODY_CAPTURE_CHARS).collect());
                                    forward_bytes = Bytes::from(ser);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let entry = TrafficLogEntry {
        id: id.clone(),
        timestamp: Utc::now().to_rfc3339(),
        method: method.to_string(),
        path: req_path.clone(),
        target_url: target_url.clone(),
        endpoint_kind: classify_endpoint(&req_path).to_string(),
        model: model.clone(),
        status: "in-flight".to_string(),
        status_code: None,
        streamed,
        ttft_ms: None,
        latency_ms: None,
        prompt_tokens: None,
        completion_tokens: None,
        request_headers: redact_headers(&headers),
        request_body: captured_req.clone(),
        response_preview: String::new(),
        error: None,
    };
    upsert_log(&state.inner, &state.tx, entry.clone());

    let req_log_payload = serde_json::json!({
        "method": entry.method,
        "path": entry.path,
        "targetUrl": entry.target_url,
        "model": entry.model,
        "body": entry.request_body
    });
    state.activity.log(
        "request",
        "debug",
        entry.model.as_deref(),
        format!(
            "→ [Proxy] {} {}{}",
            entry.method,
            entry.path,
            entry
                .model
                .as_ref()
                .map(|m| format!(" (model={m})"))
                .unwrap_or_default()
        ),
        None,
        Some("HTTP Request"),
        Some(&req_log_payload),
    );

    let req_method = reqwest::Method::from_bytes(method.as_str().as_bytes())
        .unwrap_or(reqwest::Method::GET);
    let mut upstream_req = state.client.request(req_method, &target_url);
    for (k, v) in &headers {
        let lower = k.as_str().to_ascii_lowercase();
        if lower == "host" || lower == "content-length" || lower == "connection" {
            continue;
        }
        if let Ok(val) = v.to_str() {
            upstream_req = upstream_req.header(k.as_str(), val);
        }
    }
    if !forward_bytes.is_empty() {
        upstream_req = upstream_req.body(forward_bytes);
    }

    let upstream_resp = match upstream_req.send().await {
        Ok(r) => r,
        Err(e) => {
            let msg = e.to_string();
            let mut failed = entry;
            failed.status = "error".to_string();
            failed.status_code = Some(502);
            failed.latency_ms = Some(started.elapsed().as_millis() as u64);
            failed.error = Some(msg.clone());
            upsert_log(&state.inner, &state.tx, failed);
            return Response::builder()
                .status(StatusCode::BAD_GATEWAY)
                .header("content-type", "application/json")
                .body(Body::from(serde_json::json!({ "error": msg }).to_string()))
                .unwrap();
        }
    };

    let status_u16 = upstream_resp.status().as_u16();
    let is_ok = upstream_resp.status().is_success();
    let mut builder = Response::builder().status(status_u16);
    for (k, v) in upstream_resp.headers() {
        let lower = k.as_str().to_ascii_lowercase();
        if lower == "transfer-encoding" || lower == "content-encoding" || lower == "content-length"
        {
            continue;
        }
        if let (Ok(hn), Ok(hv)) = (
            HeaderName::from_bytes(k.as_str().as_bytes()),
            HeaderValue::from_bytes(v.as_bytes()),
        ) {
            builder = builder.header(hn, hv);
        }
    }
    if config.enable_cors {
        builder = builder.header("access-control-allow-origin", "*");
    }

    let (chunk_tx, chunk_rx) = mpsc::channel::<std::result::Result<Bytes, std::io::Error>>(32);
    let inner_ref = Arc::clone(&state.inner);
    let log_tx = state.tx.clone();
    let activity = Arc::clone(&state.activity);

    tokio::spawn(async move {
        let mut ttft_ms = None;
        let mut captured = String::new();
        let mut stream = upstream_resp.bytes_stream();
        while let Some(item) = stream.next().await {
            match item {
                Ok(chunk) => {
                    if ttft_ms.is_none() {
                        ttft_ms = Some(started.elapsed().as_millis() as u64);
                    }
                    if captured.len() < MAX_BODY_CAPTURE_CHARS {
                        captured.push_str(&String::from_utf8_lossy(&chunk));
                        if captured.len() > MAX_BODY_CAPTURE_CHARS {
                            captured = captured.chars().take(MAX_BODY_CAPTURE_CHARS).collect();
                        }
                    }
                    if chunk_tx.send(Ok(chunk)).await.is_err() {
                        break;
                    }
                }
                Err(e) => {
                    let _ = chunk_tx
                        .send(Err(std::io::Error::new(std::io::ErrorKind::Other, e)))
                        .await;
                    break;
                }
            }
        }

        let latency_ms = started.elapsed().as_millis() as u64;
        let (prompt_tokens, completion_tokens) = extract_tokens(&captured);
        let mut done_entry = entry;
        done_entry.status = if is_ok { "completed" } else { "error" }.to_string();
        done_entry.status_code = Some(status_u16);
        done_entry.ttft_ms = ttft_ms;
        done_entry.latency_ms = Some(latency_ms);
        done_entry.prompt_tokens = prompt_tokens;
        done_entry.completion_tokens = completion_tokens;
        done_entry.response_preview = captured.clone();
        done_entry.error = if is_ok {
            None
        } else {
            Some(format!("Upstream returned HTTP {status_u16}"))
        };

        let resp_payload = serde_json::json!({
            "statusCode": status_u16,
            "ttftMs": ttft_ms,
            "latencyMs": latency_ms,
            "promptTokens": prompt_tokens,
            "completionTokens": completion_tokens,
            "preview": captured
        });
        activity.log(
            "response",
            if is_ok { "success" } else { "error" },
            done_entry.model.as_deref(),
            format!(
                "← [Proxy] {} {} ({status_u16}, {latency_ms}ms)",
                done_entry.method, done_entry.path
            ),
            None,
            Some("HTTP Response"),
            Some(&resp_payload),
        );

        upsert_log(&inner_ref, &log_tx, done_entry);
    });

    builder
        .body(Body::from_stream(ReceiverStream::new(chunk_rx)))
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::post;

    #[tokio::test]
    async fn forwards_requests_injects_num_ctx_and_captures_tokens() {
        let upstream = Router::new().route(
            "/api/chat",
            post(|body: String| async move {
                let v: Value = serde_json::from_str(&body).unwrap();
                assert_eq!(v.pointer("/options/num_ctx").and_then(|n| n.as_u64()), Some(16384));
                serde_json::json!({
                    "message": { "role": "assistant", "content": "ok" },
                    "done": true,
                    "prompt_eval_count": 12,
                    "eval_count": 34
                })
                .to_string()
            }),
        );
        let up_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let up_addr = up_listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(up_listener, upstream).await;
        });

        let client = reqwest::Client::new();
        let activity = Arc::new(ActivityLogger::new());
        let proxy = InspectingProxyServer::new(client.clone(), activity, None, false);
        proxy
            .update_config(serde_json::json!({ "port": 0, "injectDefaultNumCtx": 16384 }))
            .await
            .unwrap();
        let status = proxy
            .start(Some(&format!("http://{up_addr}")))
            .await
            .unwrap();
        assert!(status.running);

        let resp = client
            .post(format!("{}/api/chat", status.listen_url))
            .json(&serde_json::json!({ "model": "qwen3:8b", "stream": false }))
            .send()
            .await
            .unwrap();
        assert!(resp.status().is_success());
        assert_eq!(
            resp.headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("*")
        );
        let _ = resp.text().await.unwrap();

        tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        let logs = proxy.list_logs();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].model.as_deref(), Some("qwen3:8b"));
        assert_eq!(logs[0].prompt_tokens, Some(12));
        assert_eq!(logs[0].completion_tokens, Some(34));

        proxy.stop().await;
    }
}
