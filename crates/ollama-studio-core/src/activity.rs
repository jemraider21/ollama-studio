use crate::env::build_host_spawn_command;
use crate::types::{ActivityLogEntry, ActivityStreamState};
use chrono::Utc;
use regex::Regex;
use serde_json::Value;
use std::sync::{Arc, Mutex, OnceLock};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Child;
use tokio::sync::broadcast;
use uuid::Uuid;

const MAX_ACTIVITY_ENTRIES: usize = 500;
const MAX_PAYLOAD_CHARS: usize = 16_000;

pub fn format_log_payload(value: &Value) -> String {
    let raw = if let Some(s) = value.as_str() {
        let trimmed = s.trim();
        if (trimmed.starts_with('{') || trimmed.starts_with('['))
            && serde_json::from_str::<Value>(trimmed).is_ok()
        {
            serde_json::from_str::<Value>(trimmed)
                .ok()
                .and_then(|v| serde_json::to_string_pretty(&v).ok())
                .unwrap_or_else(|| s.to_string())
        } else {
            s.to_string()
        }
    } else {
        serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string())
    };

    if raw.chars().count() > MAX_PAYLOAD_CHARS {
        let truncated: String = raw.chars().take(MAX_PAYLOAD_CHARS).collect();
        format!("{truncated}\n… [truncated]")
    } else {
        raw
    }
}

pub fn infer_ollama_log_level(line: &str) -> &'static str {
    static RE_5XX: OnceLock<Regex> = OnceLock::new();
    static RE_4XX: OnceLock<Regex> = OnceLock::new();
    let re_5xx = RE_5XX.get_or_init(|| Regex::new(r"\b5\d{2}\b").unwrap());
    let re_4xx = RE_4XX.get_or_init(|| Regex::new(r"\b4\d{2}\b").unwrap());

    let lower = line.to_ascii_lowercase();
    if lower.contains("level=error")
        || lower.contains(" error:")
        || lower.contains("failed")
        || lower.contains("out of memory")
        || re_5xx.is_match(line)
    {
        return "error";
    }
    if lower.contains("level=warn") || lower.contains("warn:") || re_4xx.is_match(line) {
        return "warn";
    }
    if lower.contains("level=debug") || lower.contains("debug:") {
        return "debug";
    }
    "info"
}

struct ActivityInner {
    entries: Vec<ActivityLogEntry>,
    tailing: bool,
    system_tail_error: Option<String>,
    journal_child: Option<Child>,
}

pub struct ActivityLogger {
    inner: Arc<Mutex<ActivityInner>>,
    tx: broadcast::Sender<ActivityStreamState>,
}

impl ActivityLogger {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(64);
        Self {
            inner: Arc::new(Mutex::new(ActivityInner {
                entries: Vec::new(),
                tailing: false,
                system_tail_error: None,
                journal_child: None,
            })),
            tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ActivityStreamState> {
        self.tx.subscribe()
    }

    pub fn get_state(&self) -> ActivityStreamState {
        let guard = self.inner.lock().unwrap();
        ActivityStreamState {
            entries: guard.entries.clone(),
            tailing_system_ollama: guard.tailing,
            system_tail_error: guard.system_tail_error.clone(),
        }
    }

    pub fn log(
        &self,
        category: &str,
        level: &str,
        model: Option<&str>,
        message: impl Into<String>,
        detail: Option<String>,
        payload_label: Option<&str>,
        payload: Option<&Value>,
    ) -> ActivityLogEntry {
        let entry = ActivityLogEntry {
            id: Uuid::new_v4().to_string(),
            timestamp: Utc::now().to_rfc3339(),
            category: category.to_string(),
            level: level.to_string(),
            model: model.map(ToString::to_string),
            message: message.into(),
            detail,
            payload_label: payload_label.map(ToString::to_string),
            payload: payload.map(format_log_payload),
        };

        let snapshot = {
            let mut guard = self.inner.lock().unwrap();
            guard.entries.push(entry.clone());
            if guard.entries.len() > MAX_ACTIVITY_ENTRIES {
                let excess = guard.entries.len() - MAX_ACTIVITY_ENTRIES;
                guard.entries.drain(0..excess);
            }
            ActivityStreamState {
                entries: guard.entries.clone(),
                tailing_system_ollama: guard.tailing,
                system_tail_error: guard.system_tail_error.clone(),
            }
        };
        let _ = self.tx.send(snapshot);
        entry
    }

    pub fn clear(&self) -> ActivityStreamState {
        let snapshot = {
            let mut guard = self.inner.lock().unwrap();
            guard.entries.clear();
            ActivityStreamState {
                entries: Vec::new(),
                tailing_system_ollama: guard.tailing,
                system_tail_error: guard.system_tail_error.clone(),
            }
        };
        let _ = self.tx.send(snapshot.clone());
        snapshot
    }

    pub fn start_system_ollama_tail(self: &Arc<Self>) -> ActivityStreamState {
        let args = vec![
            "-u".to_string(),
            "ollama".to_string(),
            "-f".to_string(),
            "-n".to_string(),
            "25".to_string(),
            "--no-pager".to_string(),
            "-o".to_string(),
            "cat".to_string(),
        ];
        let spec = build_host_spawn_command("journalctl", &args, None, None);

        let mut guard = self.inner.lock().unwrap();
        if guard.tailing {
            return ActivityStreamState {
                entries: guard.entries.clone(),
                tailing_system_ollama: true,
                system_tail_error: guard.system_tail_error.clone(),
            };
        }
        let spawned = tokio::process::Command::new(&spec.command)
            .args(&spec.args)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn();

        match spawned {
            Ok(mut child) => {
                let stdout = child.stdout.take();
                let stderr = child.stderr.take();
                let child_id = child.id();
                guard.system_tail_error = None;
                guard.tailing = true;
                guard.journal_child = Some(child);
                drop(guard);

                self.log(
                    "ollama",
                    "info",
                    None,
                    "Attached live tail to host ollama.service journal logs",
                    None,
                    None,
                    None,
                );

                if let Some(out) = stdout {
                    let logger = Arc::clone(self);
                    tokio::spawn(async move {
                        let mut lines = BufReader::new(out).lines();
                        while let Ok(Some(line)) = lines.next_line().await {
                            let trimmed = line.trim();
                            if !trimmed.is_empty() {
                                logger.log(
                                    "ollama",
                                    infer_ollama_log_level(trimmed),
                                    None,
                                    trimmed,
                                    None,
                                    None,
                                    None,
                                );
                            }
                        }
                        let snapshot = {
                            let mut guard = logger.inner.lock().unwrap();
                            if guard.journal_child.as_ref().and_then(|c| c.id()) != child_id {
                                return;
                            }
                            guard.tailing = false;
                            guard.journal_child = None;
                            ActivityStreamState {
                                entries: guard.entries.clone(),
                                tailing_system_ollama: false,
                                system_tail_error: guard.system_tail_error.clone(),
                            }
                        };
                        let _ = logger.tx.send(snapshot);
                    });
                }

                if let Some(err) = stderr {
                    let logger = Arc::clone(self);
                    tokio::spawn(async move {
                        let mut lines = BufReader::new(err).lines();
                        while let Ok(Some(line)) = lines.next_line().await {
                            let trimmed = line.trim();
                            if !trimmed.is_empty() {
                                {
                                    let mut guard = logger.inner.lock().unwrap();
                                    guard.system_tail_error = Some(trimmed.to_string());
                                }
                                logger.log(
                                    "ollama",
                                    "warn",
                                    None,
                                    format!("journalctl: {trimmed}"),
                                    None,
                                    None,
                                    None,
                                );
                            }
                        }
                    });
                }
            }
            Err(e) => {
                guard.tailing = false;
                guard.system_tail_error = Some(e.to_string());
                drop(guard);
            }
        }

        let state = self.get_state();
        let _ = self.tx.send(state.clone());
        state
    }

    pub fn stop_system_ollama_tail(&self) -> ActivityStreamState {
        let child = {
            let mut guard = self.inner.lock().unwrap();
            guard.tailing = false;
            guard.journal_child.take()
        };
        if let Some(mut c) = child {
            let _ = c.start_kill();
            self.log(
                "ollama",
                "info",
                None,
                "Detached live tail from host ollama.service logs",
                None,
                None,
                None,
            );
        }
        let state = self.get_state();
        let _ = self.tx.send(state.clone());
        state
    }

    pub fn dispose(&self) {
        let mut guard = self.inner.lock().unwrap();
        guard.tailing = false;
        if let Some(mut c) = guard.journal_child.take() {
            let _ = c.start_kill();
        }
    }
}

impl Default for ActivityLogger {
    fn default() -> Self {
        Self::new()
    }
}
