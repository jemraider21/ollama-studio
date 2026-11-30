use crate::activity::ActivityLogger;
use crate::config::{normalize_host_url, ConfigStore, DEFAULT_OLLAMA_HOST};
use crate::db::{derive_session_title, ChatStore};
use crate::ollama::resolve_effective_ollama_context_length;
use crate::types::{
    ChatAttachment, ChatInferenceParams, ChatMessage, ChatMessageMetrics, ChatStreamEvent,
    ProviderConfig, SendChatMessageInput, SendChatMessageResponse,
};
use anyhow::{anyhow, Result};
use futures_util::TryStreamExt;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, BufReader};
use tokio_util::io::StreamReader;
use tokio::sync::{broadcast, oneshot};
use uuid::Uuid;

const OPEN_TAG: &str = "<think>";
const CLOSE_TAG: &str = "</think>";

#[derive(Default)]
pub struct ThinkTagSplitter {
    in_think: bool,
    buffer: String,
}

impl ThinkTagSplitter {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&mut self, chunk: &str) -> (String, String) {
        if chunk.is_empty() {
            return (String::new(), String::new());
        }
        self.buffer.push_str(chunk);
        let mut content = String::new();
        let mut thinking = String::new();

        while !self.buffer.is_empty() {
            let target = if self.in_think { CLOSE_TAG } else { OPEN_TAG };
            if let Some(idx) = self.buffer.find(target) {
                let before = self.buffer[..idx].to_string();
                if self.in_think {
                    thinking.push_str(&before);
                } else {
                    content.push_str(&before);
                }
                self.buffer.drain(..idx + target.len());
                self.in_think = !self.in_think;
                continue;
            }

            let keep_len = find_partial_tag_suffix_len(&self.buffer, target);
            let split_at = self.buffer.len() - keep_len;
            let safe = self.buffer[..split_at].to_string();
            self.buffer.drain(..split_at);
            if self.in_think {
                thinking.push_str(&safe);
            } else {
                content.push_str(&safe);
            }
            break;
        }

        (content, thinking)
    }

    pub fn flush(&mut self) -> (String, String) {
        if self.buffer.is_empty() {
            return (String::new(), String::new());
        }
        let rem = std::mem::take(&mut self.buffer);
        if self.in_think {
            (String::new(), rem)
        } else {
            (rem, String::new())
        }
    }
}

fn find_partial_tag_suffix_len(text: &str, tag: &str) -> usize {
    let max_check = text.len().min(tag.len().saturating_sub(1));
    for len in (1..=max_check).rev() {
        if text.is_char_boundary(text.len() - len) && text.ends_with(&tag[..len]) {
            return len;
        }
    }
    0
}

struct NormalizedTurn {
    role: String,
    text: String,
    images: Vec<(String, String)>, // (mimeType, base64)
}

fn build_text_with_attachments(content: &str, attachments: &[ChatAttachment]) -> String {
    let blocks: Vec<String> = attachments
        .iter()
        .filter(|a| a.kind == "text")
        .filter_map(|a| {
            a.text_content
                .as_ref()
                .map(|txt| format!("<attachment name=\"{}\">\n{}\n</attachment>", a.name, txt))
        })
        .collect();
    if blocks.is_empty() {
        return content.to_string();
    }
    let joined = blocks.join("\n\n");
    if content.trim().is_empty() {
        joined
    } else {
        format!("{content}\n\n{joined}")
    }
}

fn build_turns(system_prompt: &str, messages: &[ChatMessage]) -> Vec<NormalizedTurn> {
    let mut turns = Vec::new();
    if !system_prompt.trim().is_empty() {
        turns.push(NormalizedTurn {
            role: "system".to_string(),
            text: system_prompt.trim().to_string(),
            images: Vec::new(),
        });
    }
    for msg in messages {
        let images = msg
            .attachments
            .iter()
            .filter(|a| a.kind == "image")
            .filter_map(|a| {
                a.data_base64.as_ref().map(|b64| {
                    let mime = if a.mime_type.is_empty() {
                        "image/png".to_string()
                    } else {
                        a.mime_type.clone()
                    };
                    (mime, b64.clone())
                })
            })
            .collect();
        turns.push(NormalizedTurn {
            role: msg.role.clone(),
            text: build_text_with_attachments(&msg.content, &msg.attachments),
            images,
        });
    }
    turns
}

#[derive(Default)]
struct StreamAccum {
    first_token_ms: Option<u64>,
    content: String,
    thinking: String,
    prompt_tokens: Option<u64>,
    completion_tokens: Option<u64>,
    provider_tps: Option<f64>,
    load_duration_ms: Option<u64>,
    prompt_eval_duration_ms: Option<u64>,
    eval_duration_ms: Option<u64>,
}

pub struct ChatStreamManager {
    chat_store: Arc<ChatStore>,
    config_store: Arc<ConfigStore>,
    activity: Arc<ActivityLogger>,
    cancels: Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>,
    tx: broadcast::Sender<ChatStreamEvent>,
}

impl ChatStreamManager {
    pub fn new(
        chat_store: Arc<ChatStore>,
        config_store: Arc<ConfigStore>,
        activity: Arc<ActivityLogger>,
    ) -> Self {
        let (tx, _) = broadcast::channel(256);
        Self {
            chat_store,
            config_store,
            activity,
            cancels: Arc::new(Mutex::new(HashMap::new())),
            tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ChatStreamEvent> {
        self.tx.subscribe()
    }

    pub fn stop_stream(&self, stream_id: &str) {
        if let Some(cancel) = self.cancels.lock().unwrap().remove(stream_id) {
            let _ = cancel.send(());
        }
    }

    fn resolve_provider_name(&self, provider_id: &str, host_id: Option<&str>) -> String {
        if let Some(suffix) = provider_id.strip_prefix("ollama-host:") {
            let target_id = host_id.unwrap_or(suffix);
            return self
                .config_store
                .list_hosts()
                .into_iter()
                .find(|h| h.id == target_id)
                .map(|h| h.name)
                .unwrap_or_else(|| "Ollama".to_string());
        }
        self.config_store
            .list_providers()
            .into_iter()
            .find(|p| p.id == provider_id)
            .map(|p| p.name)
            .unwrap_or_else(|| provider_id.to_string())
    }

    pub fn send_message(
        &self,
        client: reqwest::Client,
        input: SendChatMessageInput,
    ) -> Result<SendChatMessageResponse> {
        let session = self
            .chat_store
            .get_session(&input.session_id)?
            .ok_or_else(|| anyhow!("Chat session \"{}\" not found", input.session_id))?;

        let user_message_id = if let Some(ref edit_id) = input.edit_message_id {
            self.chat_store.update_message(
                edit_id,
                Some(input.content.clone()),
                None,
                Some(input.attachments.clone().unwrap_or_default()),
                None,
            )?;
            self.chat_store
                .truncate_from_message(&session.summary.id, edit_id, false)?;
            edit_id.clone()
        } else if let Some(ref regen_id) = input.regenerate_from_message_id {
            self.chat_store
                .truncate_from_message(&session.summary.id, regen_id, false)?;
            regen_id.clone()
        } else {
            let msg = self.chat_store.add_message(
                &session.summary.id,
                "user",
                &input.content,
                None,
                input.attachments.clone().unwrap_or_default(),
                None,
            )?;
            if session.messages.is_empty() && session.summary.title == "New Chat" {
                let _ = self.chat_store.update_session(
                    &session.summary.id,
                    crate::types::UpdateChatSessionInput {
                        title: Some(derive_session_title(&input.content)),
                        ..Default::default()
                    },
                );
            }
            msg.id
        };

        let _ = self.chat_store.update_session(
            &session.summary.id,
            crate::types::UpdateChatSessionInput {
                provider_id: Some(Some(input.provider_id.clone())),
                model_id: Some(Some(input.model_id.clone())),
                ..Default::default()
            },
        );

        let refreshed = self
            .chat_store
            .get_session(&session.summary.id)?
            .ok_or_else(|| anyhow!("Session vanished"))?;
        let turns = build_turns(&refreshed.summary.system_prompt, &refreshed.messages);

        let assistant_msg =
            self.chat_store
                .add_message(&session.summary.id, "assistant", "", None, vec![], None)?;
        let assistant_message_id = assistant_msg.id.clone();

        let stream_id = Uuid::new_v4().to_string();
        let (cancel_tx, mut cancel_rx) = oneshot::channel();
        self.cancels
            .lock()
            .unwrap()
            .insert(stream_id.clone(), cancel_tx);

        let _ = self.tx.send(ChatStreamEvent {
            stream_id: stream_id.clone(),
            session_id: session.summary.id.clone(),
            message_id: assistant_message_id.clone(),
            event_type: "start".to_string(),
            delta: None,
            thinking_delta: None,
            metrics: None,
            error: None,
            saved_message: None,
        });

        let provider_label =
            self.resolve_provider_name(&input.provider_id, input.host_id.as_deref());
        let chat_store = Arc::clone(&self.chat_store);
        let config_store = Arc::clone(&self.config_store);
        let activity = Arc::clone(&self.activity);
        let cancels = Arc::clone(&self.cancels);
        let tx = self.tx.clone();
        let sid = stream_id.clone();
        let sess_id = session.summary.id.clone();
        let aid = assistant_message_id.clone();
        let base_params = refreshed.summary.params.clone();

        tokio::spawn(async move {
            let started = Instant::now();
            let mut accum = StreamAccum::default();

            let stream_res = run_provider_stream(
                &client,
                &config_store,
                &activity,
                &tx,
                &sid,
                &sess_id,
                &aid,
                &input,
                &turns,
                base_params,
                started,
                &mut accum,
                &mut cancel_rx,
            )
            .await;

            cancels.lock().unwrap().remove(&sid);

            match stream_res {
                Ok(true) => {
                    // Aborted
                    let saved = chat_store
                        .update_message(
                            &aid,
                            Some(accum.content.clone()),
                            Some(if accum.thinking.is_empty() {
                                None
                            } else {
                                Some(accum.thinking.clone())
                            }),
                            None,
                            None,
                        )
                        .ok();
                    let _ = tx.send(ChatStreamEvent {
                        stream_id: sid,
                        session_id: sess_id,
                        message_id: aid,
                        event_type: "aborted".to_string(),
                        delta: None,
                        thinking_delta: None,
                        metrics: None,
                        error: None,
                        saved_message: saved,
                    });
                }
                Ok(false) => {
                    let total_ms = started.elapsed().as_millis() as u64;
                    let est_tokens = accum.completion_tokens.unwrap_or_else(|| {
                        (((accum.content.len() + accum.thinking.len()) as f64) / 4.0)
                            .round()
                            .max(1.0) as u64
                    });
                    let gen_sec =
                        ((total_ms.saturating_sub(accum.first_token_ms.unwrap_or(0))) as f64
                            / 1000.0)
                            .max(0.05);
                    let tps = accum.provider_tps.unwrap_or(est_tokens as f64 / gen_sec);
                    let tps_rounded = (tps * 10.0).round() / 10.0;

                    let metrics = ChatMessageMetrics {
                        ttft_ms: accum.first_token_ms,
                        total_duration_ms: Some(total_ms),
                        prompt_tokens: accum.prompt_tokens,
                        completion_tokens: Some(accum.completion_tokens.unwrap_or(est_tokens)),
                        tokens_per_sec: Some(tps_rounded),
                        model_id: Some(input.model_id.clone()),
                        provider_name: Some(provider_label.clone()),
                    };

                    let saved = chat_store
                        .update_message(
                            &aid,
                            Some(accum.content.clone()),
                            Some(if accum.thinking.is_empty() {
                                None
                            } else {
                                Some(accum.thinking.clone())
                            }),
                            None,
                            Some(metrics.clone()),
                        )
                        .ok();

                    let mut bits = Vec::new();
                    if let Some(ld) = accum.load_duration_ms {
                        bits.push(format!("load {ld}ms"));
                    }
                    bits.push(format!("TTFT {}ms", metrics.ttft_ms.unwrap_or(0)));
                    if let Some(pt) = metrics.prompt_tokens {
                        bits.push(format!("prompt {pt} tok"));
                    }
                    bits.push(format!(
                        "gen {} tok ({tps_rounded} tok/s)",
                        metrics.completion_tokens.unwrap_or(0)
                    ));
                    bits.push(format!("total {total_ms}ms"));

                    let log_payload = json!({
                        "model": input.model_id,
                        "provider": provider_label,
                        "metrics": metrics,
                        "loadDurationMs": accum.load_duration_ms,
                        "promptEvalDurationMs": accum.prompt_eval_duration_ms,
                        "evalDurationMs": accum.eval_duration_ms
                    });
                    activity.log(
                        "response",
                        "success",
                        Some(&input.model_id),
                        format!("← Chat response ({}): {}", input.model_id, bits.join(" | ")),
                        None,
                        Some("Response & Timing"),
                        Some(&log_payload),
                    );

                    let _ = tx.send(ChatStreamEvent {
                        stream_id: sid,
                        session_id: sess_id,
                        message_id: aid,
                        event_type: "done".to_string(),
                        delta: None,
                        thinking_delta: None,
                        metrics: Some(metrics),
                        error: None,
                        saved_message: saved,
                    });
                }
                Err(err) => {
                    let msg = err.to_string();
                    activity.log(
                        "response",
                        "error",
                        Some(&input.model_id),
                        format!("Chat stream failed ({}): {msg}", input.model_id),
                        None,
                        None,
                        None,
                    );
                    let saved = chat_store
                        .update_message(
                            &aid,
                            Some(if accum.content.is_empty() {
                                format!("_Error: {msg}_")
                            } else {
                                accum.content.clone()
                            }),
                            Some(if accum.thinking.is_empty() {
                                None
                            } else {
                                Some(accum.thinking.clone())
                            }),
                            None,
                            None,
                        )
                        .ok();
                    let _ = tx.send(ChatStreamEvent {
                        stream_id: sid,
                        session_id: sess_id,
                        message_id: aid,
                        event_type: "error".to_string(),
                        delta: None,
                        thinking_delta: None,
                        metrics: None,
                        error: Some(msg),
                        saved_message: saved,
                    });
                }
            }
        });

        Ok(SendChatMessageResponse {
            stream_id,
            user_message_id,
            assistant_message_id,
        })
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_provider_stream(
    client: &reqwest::Client,
    config_store: &ConfigStore,
    activity: &ActivityLogger,
    tx: &broadcast::Sender<ChatStreamEvent>,
    stream_id: &str,
    session_id: &str,
    message_id: &str,
    input: &SendChatMessageInput,
    turns: &[NormalizedTurn],
    mut params: ChatInferenceParams,
    started: Instant,
    accum: &mut StreamAccum,
    cancel_rx: &mut oneshot::Receiver<()>,
) -> Result<bool> {
    if let Some(suffix) = input.provider_id.strip_prefix("ollama-host:") {
        let host_id = input.host_id.as_deref().unwrap_or(suffix);
        let host = config_store.list_hosts().into_iter().find(|h| h.id == host_id);
        let host_url = host
            .as_ref()
            .map(|h| h.url.clone())
            .unwrap_or_else(|| DEFAULT_OLLAMA_HOST.to_string());
        let headers = host.as_ref().and_then(|h| h.headers.clone());

        if params.num_ctx == ChatInferenceParams::default().num_ctx {
            if let Some(server_ctx) = resolve_effective_ollama_context_length(
                client,
                &input.model_id,
                Some(&host_url),
                headers.as_ref(),
            )
            .await
            {
                if server_ctx > params.num_ctx {
                    params.num_ctx = server_ctx;
                }
            }
        }

        let mut opts = json!({
            "temperature": params.temperature,
            "top_p": params.top_p,
            "top_k": params.top_k,
            "num_ctx": params.num_ctx,
            "repeat_penalty": params.repeat_penalty,
        });
        if let Some(mt) = params.max_tokens.filter(|&v| v > 0) {
            opts["num_predict"] = json!(mt);
        }
        if let Some(seed) = params.seed {
            opts["seed"] = json!(seed);
        }

        let messages_json: Vec<Value> = turns
            .iter()
            .map(|t| {
                let mut m = json!({ "role": t.role, "content": t.text });
                if !t.images.is_empty() {
                    m["images"] = json!(t.images.iter().map(|(_, b)| b).collect::<Vec<_>>());
                }
                m
            })
            .collect();

        let mut body = json!({
            "model": input.model_id,
            "stream": true,
            "keep_alive": if params.keep_alive.trim().is_empty() { "5m" } else { params.keep_alive.trim() },
            "options": opts,
            "messages": messages_json,
        });
        if params.json_mode {
            body["format"] = json!("json");
        }

        let endpoint = format!("{}/api/chat", normalize_host_url(Some(&host_url)));
        activity.log(
            "request",
            "debug",
            Some(&input.model_id),
            format!(
                "POST {endpoint} (model={}, turns={})",
                input.model_id,
                turns.len()
            ),
            None,
            Some("Request JSON"),
            Some(&body),
        );

        let mut req = client.post(&endpoint).json(&body);
        if let Some(map) = headers {
            for (k, v) in map {
                req = req.header(k, v);
            }
        }

        let resp = tokio::select! {
            _ = &mut *cancel_rx => return Ok(true),
            r = req.send() => r?,
        };
        if !resp.status().is_success() {
            let status = resp.status();
            let err_text = resp.text().await.unwrap_or_default();
            return Err(anyhow!("Ollama chat error (HTTP {status}): {err_text}"));
        }

        let mut splitter = ThinkTagSplitter::new();
        let mut lines = response_lines(resp);
        loop {
            let line = tokio::select! {
                _ = &mut *cancel_rx => return Ok(true),
                line = lines.next_line() => line?,
            };
            let Some(line) = line else {
                return Err(anyhow!("Ollama chat stream ended before completion"));
            };
            if line.trim().is_empty() {
                continue;
            }
            let parsed: Value = serde_json::from_str(&line)?;
            if let Some(err) = parsed.get("error").and_then(|v| v.as_str()) {
                return Err(anyhow!("{err}"));
            }
            if let Some(msg) = parsed.get("message") {
                if let Some(th) = msg.get("thinking").and_then(|v| v.as_str()) {
                    if !th.is_empty() {
                        emit_thinking(tx, stream_id, session_id, message_id, started, accum, th);
                    }
                }
                if let Some(c) = msg.get("content").and_then(|v| v.as_str()) {
                    let (cd, td) = splitter.push(c);
                    if !td.is_empty() {
                        emit_thinking(tx, stream_id, session_id, message_id, started, accum, &td);
                    }
                    if !cd.is_empty() {
                        emit_delta(tx, stream_id, session_id, message_id, started, accum, &cd);
                    }
                }
            }
            if parsed.get("done").and_then(|v| v.as_bool()) == Some(true) {
                let (cd, td) = splitter.flush();
                if !td.is_empty() {
                    emit_thinking(tx, stream_id, session_id, message_id, started, accum, &td);
                }
                if !cd.is_empty() {
                    emit_delta(tx, stream_id, session_id, message_id, started, accum, &cd);
                }
                accum.prompt_tokens = parsed.get("prompt_eval_count").and_then(|v| v.as_u64());
                accum.completion_tokens = parsed.get("eval_count").and_then(|v| v.as_u64());
                if let Some(ns) = parsed.get("load_duration").and_then(|v| v.as_u64()) {
                    accum.load_duration_ms = Some(ns / 1_000_000);
                }
                if let Some(ns) = parsed.get("prompt_eval_duration").and_then(|v| v.as_u64()) {
                    accum.prompt_eval_duration_ms = Some(ns / 1_000_000);
                }
                if let Some(ns) = parsed.get("eval_duration").and_then(|v| v.as_u64()) {
                    accum.eval_duration_ms = Some(ns / 1_000_000);
                    if ns > 0 {
                        if let Some(ct) = accum.completion_tokens {
                            accum.provider_tps = Some(ct as f64 / (ns as f64 / 1e9));
                        }
                    }
                }
                return Ok(false);
            }
        }
    }

    // Cloud / OpenAI-compatible provider
    let provider: ProviderConfig = config_store
        .list_providers()
        .into_iter()
        .find(|p| p.id == input.provider_id)
        .ok_or_else(|| anyhow!("Provider \"{}\" not found", input.provider_id))?;
    let api_key = config_store.get_provider_api_key(&provider.id);

    match provider.provider_type.as_str() {
        "anthropic" => {
            let key = api_key.ok_or_else(|| anyhow!("Anthropic API key is not configured"))?;
            let base = provider
                .base_url
                .as_deref()
                .unwrap_or("https://api.anthropic.com/v1")
                .trim_end_matches('/');
            let sys = turns.iter().find(|t| t.role == "system");
            let msgs: Vec<Value> = turns
                .iter()
                .filter(|t| t.role != "system")
                .map(|t| {
                    if t.images.is_empty() {
                        json!({ "role": t.role, "content": t.text })
                    } else {
                        let mut parts: Vec<Value> = t
                            .images
                            .iter()
                            .map(|(mime, b64)| {
                                json!({
                                    "type": "image",
                                    "source": { "type": "base64", "media_type": mime, "data": b64 }
                                })
                            })
                            .collect();
                        if !t.text.is_empty() {
                            parts.push(json!({ "type": "text", "text": t.text }));
                        }
                        json!({ "role": t.role, "content": parts })
                    }
                })
                .collect();
            let mut body = json!({
                "model": input.model_id,
                "stream": true,
                "max_tokens": params.max_tokens.filter(|&v| v > 0).unwrap_or(4096),
                "temperature": params.temperature,
                "top_p": params.top_p,
                "top_k": params.top_k,
                "messages": msgs
            });
            if let Some(s) = sys {
                body["system"] = json!(s.text);
            }
            let endpoint = format!("{base}/messages");
            let resp = tokio::select! {
                _ = &mut *cancel_rx => return Ok(true),
                r = client.post(&endpoint)
                    .header("x-api-key", key)
                    .header("anthropic-version", "2023-06-01")
                    .json(&body)
                    .send() => r?,
            };
            if !resp.status().is_success() {
                let status = resp.status();
                let err_text = resp.text().await.unwrap_or_default();
                return Err(anyhow!("Anthropic error (HTTP {status}): {err_text}"));
            }
            stream_sse(resp, cancel_rx, |parsed| {
                match parsed.get("type").and_then(|v| v.as_str()) {
                    Some("message_start") => {
                        if let Some(it) = parsed
                            .pointer("/message/usage/input_tokens")
                            .and_then(|v| v.as_u64())
                        {
                            accum.prompt_tokens = Some(it);
                        }
                    }
                    Some("content_block_delta") => {
                        let dt = parsed.pointer("/delta/type").and_then(|v| v.as_str());
                        if dt == Some("thinking_delta") {
                            if let Some(th) =
                                parsed.pointer("/delta/thinking").and_then(|v| v.as_str())
                            {
                                emit_thinking(
                                    tx, stream_id, session_id, message_id, started, accum, th,
                                );
                            }
                        } else if dt == Some("text_delta") {
                            if let Some(txt) =
                                parsed.pointer("/delta/text").and_then(|v| v.as_str())
                            {
                                emit_delta(
                                    tx, stream_id, session_id, message_id, started, accum, txt,
                                );
                            }
                        }
                    }
                    Some("message_delta") => {
                        if let Some(ot) = parsed
                            .pointer("/usage/output_tokens")
                            .and_then(|v| v.as_u64())
                        {
                            accum.completion_tokens = Some(ot);
                        }
                    }
                    _ => {}
                }
            })
            .await
        }
        "google-gemini" => {
            let key = api_key.ok_or_else(|| anyhow!("Google Gemini API key is not configured"))?;
            let base = provider
                .base_url
                .as_deref()
                .unwrap_or("https://generativelanguage.googleapis.com/v1beta")
                .trim_end_matches('/');
            let sys = turns.iter().find(|t| t.role == "system");
            let mut gen_cfg = json!({
                "temperature": params.temperature,
                "topP": params.top_p,
                "topK": params.top_k,
            });
            if let Some(mt) = params.max_tokens.filter(|&v| v > 0) {
                gen_cfg["maxOutputTokens"] = json!(mt);
            }
            if params.json_mode {
                gen_cfg["responseMimeType"] = json!("application/json");
            }
            let contents: Vec<Value> = turns
                .iter()
                .filter(|t| t.role != "system")
                .map(|t| {
                    let mut parts: Vec<Value> = t
                        .images
                        .iter()
                        .map(|(mime, b64)| {
                            json!({ "inlineData": { "mimeType": mime, "data": b64 } })
                        })
                        .collect();
                    if !t.text.is_empty() {
                        parts.push(json!({ "text": t.text }));
                    }
                    json!({
                        "role": if t.role == "assistant" { "model" } else { "user" },
                        "parts": parts
                    })
                })
                .collect();
            let mut body = json!({
                "generationConfig": gen_cfg,
                "contents": contents
            });
            if let Some(s) = sys {
                body["systemInstruction"] = json!({ "parts": [{ "text": s.text }] });
            }
            let url = format!(
                "{base}/models/{}:streamGenerateContent?alt=sse&key={}",
                urlencoding::encode(&input.model_id),
                urlencoding::encode(&key)
            );
            let resp = tokio::select! {
                _ = &mut *cancel_rx => return Ok(true),
                r = client.post(&url).json(&body).send() => r?,
            };
            if !resp.status().is_success() {
                let status = resp.status();
                let err_text = resp.text().await.unwrap_or_default();
                return Err(anyhow!("Gemini error (HTTP {status}): {err_text}"));
            }
            stream_sse(resp, cancel_rx, |parsed| {
                if let Some(parts) = parsed
                    .pointer("/candidates/0/content/parts")
                    .and_then(|v| v.as_array())
                {
                    for p in parts {
                        if let Some(txt) = p.get("text").and_then(|v| v.as_str()) {
                            if p.get("thought").and_then(|v| v.as_bool()) == Some(true) {
                                emit_thinking(
                                    tx, stream_id, session_id, message_id, started, accum, txt,
                                );
                            } else {
                                emit_delta(
                                    tx, stream_id, session_id, message_id, started, accum, txt,
                                );
                            }
                        }
                    }
                }
                if let Some(pt) = parsed
                    .pointer("/usageMetadata/promptTokenCount")
                    .and_then(|v| v.as_u64())
                {
                    accum.prompt_tokens = Some(pt);
                }
                if let Some(ct) = parsed
                    .pointer("/usageMetadata/candidatesTokenCount")
                    .and_then(|v| v.as_u64())
                {
                    accum.completion_tokens = Some(ct);
                }
            })
            .await
        }
        _ => {
            // OpenAI / OpenRouter / OpenAI-compatible
            let base = provider
                .base_url
                .as_deref()
                .unwrap_or("")
                .trim_end_matches('/');
            if base.is_empty() {
                return Err(anyhow!(
                    "Provider \"{}\" has no base URL configured",
                    provider.name
                ));
            }
            let msgs: Vec<Value> = turns
                .iter()
                .map(|t| {
                    if t.images.is_empty() {
                        json!({ "role": t.role, "content": t.text })
                    } else {
                        let mut parts = Vec::new();
                        if !t.text.is_empty() {
                            parts.push(json!({ "type": "text", "text": t.text }));
                        }
                        for (mime, b64) in &t.images {
                            parts.push(json!({
                                "type": "image_url",
                                "image_url": { "url": format!("data:{mime};base64,{b64}") }
                            }));
                        }
                        json!({ "role": t.role, "content": parts })
                    }
                })
                .collect();
            let mut body = json!({
                "model": input.model_id,
                "stream": true,
                "stream_options": { "include_usage": true },
                "temperature": params.temperature,
                "top_p": params.top_p,
                "messages": msgs
            });
            if let Some(mt) = params.max_tokens.filter(|&v| v > 0) {
                body["max_tokens"] = json!(mt);
            }
            if let Some(seed) = params.seed {
                body["seed"] = json!(seed);
            }
            if params.json_mode {
                body["response_format"] = json!({ "type": "json_object" });
            }
            let endpoint = format!("{base}/chat/completions");
            let mut req = client.post(&endpoint).json(&body);
            if let Some(key) = api_key {
                req = req.header("Authorization", format!("Bearer {key}"));
            }
            let resp = tokio::select! {
                _ = &mut *cancel_rx => return Ok(true),
                r = req.send() => r?,
            };
            if !resp.status().is_success() {
                let status = resp.status();
                let err_text = resp.text().await.unwrap_or_default();
                return Err(anyhow!(
                    "{} error (HTTP {status}): {err_text}",
                    provider.name
                ));
            }
            let mut splitter = ThinkTagSplitter::new();
            let aborted = stream_sse(resp, cancel_rx, |parsed| {
                if let Some(delta) = parsed.pointer("/choices/0/delta") {
                    let reasoning = delta
                        .get("reasoning_content")
                        .or_else(|| delta.get("reasoning"))
                        .and_then(|v| v.as_str());
                    if let Some(r) = reasoning {
                        if !r.is_empty() {
                            emit_thinking(
                                tx, stream_id, session_id, message_id, started, accum, r,
                            );
                        }
                    }
                    if let Some(c) = delta.get("content").and_then(|v| v.as_str()) {
                        let (cd, td) = splitter.push(c);
                        if !td.is_empty() {
                            emit_thinking(
                                tx, stream_id, session_id, message_id, started, accum, &td,
                            );
                        }
                        if !cd.is_empty() {
                            emit_delta(
                                tx, stream_id, session_id, message_id, started, accum, &cd,
                            );
                        }
                    }
                }
                if let Some(pt) = parsed
                    .pointer("/usage/prompt_tokens")
                    .and_then(|v| v.as_u64())
                {
                    accum.prompt_tokens = Some(pt);
                }
                if let Some(ct) = parsed
                    .pointer("/usage/completion_tokens")
                    .and_then(|v| v.as_u64())
                {
                    accum.completion_tokens = Some(ct);
                }
            })
            .await?;
            if !aborted {
                let (cd, td) = splitter.flush();
                if !td.is_empty() {
                    emit_thinking(tx, stream_id, session_id, message_id, started, accum, &td);
                }
                if !cd.is_empty() {
                    emit_delta(tx, stream_id, session_id, message_id, started, accum, &cd);
                }
            }
            Ok(aborted)
        }
    }
}

fn response_lines(resp: reqwest::Response) -> tokio::io::Lines<impl AsyncBufRead> {
    let stream = resp.bytes_stream().map_err(std::io::Error::other);
    BufReader::new(StreamReader::new(stream)).lines()
}

async fn stream_sse<F>(
    resp: reqwest::Response,
    cancel_rx: &mut oneshot::Receiver<()>,
    mut on_data: F,
) -> Result<bool>
where
    F: FnMut(&Value),
{
    let mut lines = response_lines(resp);
    loop {
        let line = tokio::select! {
            _ = &mut *cancel_rx => return Ok(true),
            line = lines.next_line() => line?,
        };
        let Some(line) = line else { break };
        if let Some(rest) = line.trim().strip_prefix("data:") {
            let data = rest.trim();
            if data == "[DONE]" {
                break;
            }
            if !data.is_empty() {
                let frame: Value = serde_json::from_str(data)?;
                if let Some(error) = frame.get("error").filter(|e| !e.is_null()) {
                    if let Some(message) = error.get("message").and_then(Value::as_str).or(error.as_str()) {
                        return Err(anyhow!("{message}"));
                    }
                    return Err(anyhow!("{error}"));
                }
                on_data(&frame);
            }
        }
    }
    Ok(false)
}

fn emit_delta(
    tx: &broadcast::Sender<ChatStreamEvent>,
    stream_id: &str,
    session_id: &str,
    message_id: &str,
    started: Instant,
    accum: &mut StreamAccum,
    delta: &str,
) {
    if accum.first_token_ms.is_none() {
        accum.first_token_ms = Some(started.elapsed().as_millis() as u64);
    }
    accum.content.push_str(delta);
    let _ = tx.send(ChatStreamEvent {
        stream_id: stream_id.to_string(),
        session_id: session_id.to_string(),
        message_id: message_id.to_string(),
        event_type: "delta".to_string(),
        delta: Some(delta.to_string()),
        thinking_delta: None,
        metrics: None,
        error: None,
        saved_message: None,
    });
}

fn emit_thinking(
    tx: &broadcast::Sender<ChatStreamEvent>,
    stream_id: &str,
    session_id: &str,
    message_id: &str,
    started: Instant,
    accum: &mut StreamAccum,
    delta: &str,
) {
    if accum.first_token_ms.is_none() {
        accum.first_token_ms = Some(started.elapsed().as_millis() as u64);
    }
    accum.thinking.push_str(delta);
    let _ = tx.send(ChatStreamEvent {
        stream_id: stream_id.to_string(),
        session_id: session_id.to_string(),
        message_id: message_id.to_string(),
        event_type: "thinking".to_string(),
        delta: None,
        thinking_delta: Some(delta.to_string()),
        metrics: None,
        error: None,
        saved_message: None,
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunked_response(chunks: Vec<Vec<u8>>) -> reqwest::Response {
        let stream = futures_util::stream::iter(chunks.into_iter().map(Ok::<_, std::io::Error>));
        http::Response::new(reqwest::Body::wrap_stream(stream)).into()
    }

    #[tokio::test]
    async fn sse_preserves_split_unicode_and_stops_at_done() {
        let wire = ": heartbeat\r\ndata: {\"text\":\"café 😀\"}\r\n\r\ndata: [DONE]\n\ndata: invalid\n";
        // One byte per chunk splits every multibyte character and line delimiter.
        let response = chunked_response(wire.bytes().map(|byte| vec![byte]).collect());
        let (_cancel, mut rx) = oneshot::channel();
        let mut frames = Vec::new();
        let cancelled = stream_sse(response, &mut rx, |frame| frames.push(frame.clone()))
            .await
            .unwrap();
        assert!(!cancelled);
        assert_eq!(frames, vec![json!({"text": "café 😀"})]);
    }

    #[tokio::test]
    async fn sse_propagates_provider_error_after_partial_reply() {
        let response = chunked_response(vec![
            b"data: {\"text\":\"partial\"}\n\n".to_vec(),
            br#"data: {"error":{"message":"quota reached"}}"#.to_vec(),
        ]);
        let (_cancel, mut rx) = oneshot::channel();
        let mut frames = Vec::new();
        let error = stream_sse(response, &mut rx, |frame| frames.push(frame.clone()))
            .await
            .unwrap_err();
        assert_eq!(error.to_string(), "quota reached");
        assert_eq!(frames, vec![json!({"text": "partial"})]);
    }

    #[test]
    fn splits_chunked_think_tags_cleanly() {
        let mut s = ThinkTagSplitter::new();
        let mut content = String::new();
        let mut think = String::new();
        for piece in ["<thi", "nk>step 1 ", "step 2</th", "ink>Final answer!"] {
            let (c, t) = s.push(piece);
            content.push_str(&c);
            think.push_str(&t);
        }
        let (c, t) = s.flush();
        content.push_str(&c);
        think.push_str(&t);
        assert_eq!(think, "step 1 step 2");
        assert_eq!(content, "Final answer!");
    }
}
