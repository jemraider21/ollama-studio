use crate::env::resolve_xdg_paths;
use crate::types::{
    ChatAttachment, ChatInferenceParams, ChatMessage, ChatMessageMetrics, ChatSession,
    ChatSessionSummary, ChatToolCallRecord, CreateChatSessionInput, UpdateChatSessionInput,
};
use anyhow::{anyhow, Result};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use uuid::Uuid;

pub fn derive_session_title(first_user_message: &str) -> String {
    let cleaned = first_user_message
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if cleaned.is_empty() {
        return "New Chat".to_string();
    }
    let chars: Vec<char> = cleaned.chars().collect();
    if chars.len() > 52 {
        let prefix: String = chars[..52].iter().collect();
        format!("{}…", prefix.trim_end())
    } else {
        cleaned
    }
}

fn merge_chat_params(base: &ChatInferenceParams, patch: Option<&serde_json::Value>) -> ChatInferenceParams {
    let Some(patch_val) = patch else {
        return base.clone();
    };
    let Ok(mut base_val) = serde_json::to_value(base) else {
        return base.clone();
    };
    if let (Some(base_obj), Some(patch_obj)) = (base_val.as_object_mut(), patch_val.as_object()) {
        for (k, v) in patch_obj {
            base_obj.insert(k.clone(), v.clone());
        }
    }
    serde_json::from_value(base_val).unwrap_or_else(|_| base.clone())
}

pub struct ChatStore {
    conn: Mutex<Connection>,
}

impl ChatStore {
    pub fn new(db_path: Option<PathBuf>) -> Result<Self> {
        let conn = match db_path {
            Some(ref p) if p.to_string_lossy() == ":memory:" => Connection::open_in_memory()?,
            Some(p) => {
                if let Some(parent) = p.parent() {
                    fs::create_dir_all(parent)?;
                }
                Connection::open(p)?
            }
            None => {
                let target = PathBuf::from(resolve_xdg_paths().data_dir).join("chat.db");
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent)?;
                }
                Connection::open(target)?
            }
        };

        let store = Self {
            conn: Mutex::new(conn),
        };
        store.init_schema()?;
        Ok(store)
    }

    fn init_schema(&self) -> Result<()> {
        let conn = self.conn.lock().map_err(|_| anyhow!("DB lock poisoned"))?;
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS chat_sessions (
              id TEXT PRIMARY KEY,
              title TEXT NOT NULL,
              pinned INTEGER NOT NULL DEFAULT 0,
              system_prompt TEXT NOT NULL DEFAULT '',
              provider_id TEXT,
              model_id TEXT,
              parent_session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL,
              branch_from_message_id TEXT,
              params_json TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS chat_messages (
              id TEXT PRIMARY KEY,
              session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
              role TEXT NOT NULL,
              content TEXT NOT NULL,
              thinking TEXT,
              attachments_json TEXT NOT NULL DEFAULT '[]',
              tool_calls_json TEXT,
              metrics_json TEXT,
              seq INTEGER NOT NULL,
              created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_chat_messages_session_seq
              ON chat_messages(session_id, seq);
            "#,
        )?;

        let mut stmt = conn.prepare("PRAGMA table_info(chat_sessions)")?;
        let col_names: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();
        drop(stmt);

        if !col_names.iter().any(|c| c == "parent_session_id") {
            conn.execute(
                "ALTER TABLE chat_sessions ADD COLUMN parent_session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL",
                [],
            )?;
        }
        if !col_names.iter().any(|c| c == "branch_from_message_id") {
            conn.execute(
                "ALTER TABLE chat_sessions ADD COLUMN branch_from_message_id TEXT",
                [],
            )?;
        }

        let mut msg_stmt = conn.prepare("PRAGMA table_info(chat_messages)")?;
        let msg_cols: Vec<String> = msg_stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();
        drop(msg_stmt);

        if !msg_cols.iter().any(|c| c == "tool_calls_json") {
            conn.execute(
                "ALTER TABLE chat_messages ADD COLUMN tool_calls_json TEXT",
                [],
            )?;
        }
        Ok(())
    }

    fn map_session_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ChatSessionSummary> {
        let params_raw: String = row.get("params_json")?;
        let params: ChatInferenceParams = serde_json::from_str(&params_raw).unwrap_or_default();
        let pinned_int: i64 = row.get("pinned")?;
        let msg_count: i64 = row.get("message_count").unwrap_or(0);
        Ok(ChatSessionSummary {
            id: row.get("id")?,
            title: row.get("title")?,
            pinned: pinned_int != 0,
            system_prompt: row.get("system_prompt")?,
            provider_id: row.get("provider_id")?,
            model_id: row.get("model_id")?,
            parent_session_id: row.get("parent_session_id")?,
            parent_session_title: row.get("parent_session_title")?,
            branch_from_message_id: row.get("branch_from_message_id")?,
            params,
            message_count: msg_count.max(0) as usize,
            created_at: row.get("created_at")?,
            updated_at: row.get("updated_at")?,
        })
    }

    fn map_message_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ChatMessage> {
        let att_raw: String = row.get("attachments_json")?;
        let met_raw: Option<String> = row.get("metrics_json")?;
        let tc_raw: Option<String> = row.get("tool_calls_json").unwrap_or(None);
        let attachments: Vec<ChatAttachment> = serde_json::from_str(&att_raw).unwrap_or_default();
        let tool_calls: Option<Vec<ChatToolCallRecord>> = tc_raw
            .and_then(|s| serde_json::from_str::<Vec<ChatToolCallRecord>>(&s).ok())
            .filter(|v| !v.is_empty());
        let metrics: Option<ChatMessageMetrics> =
            met_raw.and_then(|s| serde_json::from_str(&s).ok());
        Ok(ChatMessage {
            id: row.get("id")?,
            session_id: row.get("session_id")?,
            role: row.get("role")?,
            content: row.get("content")?,
            thinking: row.get("thinking")?,
            attachments,
            tool_calls,
            metrics,
            created_at: row.get("created_at")?,
        })
    }

    pub fn list_sessions(&self, search: Option<&str>) -> Result<Vec<ChatSessionSummary>> {
        let conn = self.conn.lock().map_err(|_| anyhow!("DB lock poisoned"))?;
        if let Some(term) = search.map(str::trim).filter(|s| !s.is_empty()) {
            let like = format!("%{term}%");
            let mut stmt = conn.prepare(
                r#"
                SELECT s.*, p.title AS parent_session_title, COUNT(m.id) AS message_count
                FROM chat_sessions s
                LEFT JOIN chat_sessions p ON p.id = s.parent_session_id
                LEFT JOIN chat_messages m ON m.session_id = s.id
                WHERE s.title LIKE ?1
                   OR EXISTS (
                     SELECT 1 FROM chat_messages cm
                     WHERE cm.session_id = s.id AND cm.content LIKE ?2
                   )
                GROUP BY s.id
                ORDER BY s.pinned DESC, s.updated_at DESC
                "#,
            )?;
            let rows = stmt
                .query_map(params![like, like], Self::map_session_row)?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            return Ok(rows);
        }

        let mut stmt = conn.prepare(
            r#"
            SELECT s.*, p.title AS parent_session_title, COUNT(m.id) AS message_count
            FROM chat_sessions s
            LEFT JOIN chat_sessions p ON p.id = s.parent_session_id
            LEFT JOIN chat_messages m ON m.session_id = s.id
            GROUP BY s.id
            ORDER BY s.pinned DESC, s.updated_at DESC
            "#,
        )?;
        let rows = stmt
            .query_map([], Self::map_session_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn create_session(&self, input: CreateChatSessionInput) -> Result<ChatSession> {
        let conn = self.conn.lock().map_err(|_| anyhow!("DB lock poisoned"))?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let params = merge_chat_params(&ChatInferenceParams::default(), input.params.as_ref());
        let title = input
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("New Chat")
            .to_string();
        let system_prompt = input.system_prompt.unwrap_or_default();

        conn.execute(
            r#"
            INSERT INTO chat_sessions (
              id, title, pinned, system_prompt, provider_id, model_id,
              parent_session_id, branch_from_message_id, params_json, created_at, updated_at
            ) VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            "#,
            params![
                id,
                title,
                system_prompt,
                input.provider_id,
                input.model_id,
                input.parent_session_id,
                input.branch_from_message_id,
                serde_json::to_string(&params)?,
                now,
                now
            ],
        )?;

        let parent_session_title = if let Some(ref parent_id) = input.parent_session_id {
            conn.query_row(
                "SELECT title FROM chat_sessions WHERE id = ?1",
                params![parent_id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
        } else {
            None
        };

        Ok(ChatSession {
            summary: ChatSessionSummary {
                id,
                title,
                pinned: false,
                system_prompt,
                provider_id: input.provider_id,
                model_id: input.model_id,
                parent_session_id: input.parent_session_id,
                parent_session_title,
                branch_from_message_id: input.branch_from_message_id,
                params,
                message_count: 0,
                created_at: now.clone(),
                updated_at: now,
            },
            messages: Vec::new(),
        })
    }

    pub fn get_session(&self, session_id: &str) -> Result<Option<ChatSession>> {
        let conn = self.conn.lock().map_err(|_| anyhow!("DB lock poisoned"))?;
        let summary = conn
            .query_row(
                r#"
                SELECT s.*, p.title AS parent_session_title, COUNT(m.id) AS message_count
                FROM chat_sessions s
                LEFT JOIN chat_sessions p ON p.id = s.parent_session_id
                LEFT JOIN chat_messages m ON m.session_id = s.id
                WHERE s.id = ?1
                GROUP BY s.id
                "#,
                params![session_id],
                Self::map_session_row,
            )
            .optional()?;

        let Some(summary) = summary else {
            return Ok(None);
        };

        let mut stmt = conn.prepare(
            "SELECT * FROM chat_messages WHERE session_id = ?1 ORDER BY seq ASC",
        )?;
        let messages = stmt
            .query_map(params![session_id], Self::map_message_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        Ok(Some(ChatSession { summary, messages }))
    }

    pub fn update_session(
        &self,
        session_id: &str,
        patch: UpdateChatSessionInput,
    ) -> Result<ChatSessionSummary> {
        let existing = self
            .get_session(session_id)?
            .ok_or_else(|| anyhow!("Chat session \"{session_id}\" not found"))?;
        let next_title = match patch.title {
            Some(t) => {
                let trimmed = t.trim();
                if trimmed.is_empty() {
                    "Untitled Chat".to_string()
                } else {
                    trimmed.to_string()
                }
            }
            None => existing.summary.title.clone(),
        };
        let next_pinned = patch.pinned.unwrap_or(existing.summary.pinned);
        let next_sys = patch
            .system_prompt
            .unwrap_or_else(|| existing.summary.system_prompt.clone());
        let next_provider = match patch.provider_id {
            Some(v) => v,
            None => existing.summary.provider_id.clone(),
        };
        let next_model = match patch.model_id {
            Some(v) => v,
            None => existing.summary.model_id.clone(),
        };
        let next_params = merge_chat_params(&existing.summary.params, patch.params.as_ref());
        let now = Utc::now().to_rfc3339();

        let conn = self.conn.lock().map_err(|_| anyhow!("DB lock poisoned"))?;
        conn.execute(
            r#"
            UPDATE chat_sessions
            SET title = ?1, pinned = ?2, system_prompt = ?3, provider_id = ?4, model_id = ?5, params_json = ?6, updated_at = ?7
            WHERE id = ?8
            "#,
            params![
                next_title,
                if next_pinned { 1 } else { 0 },
                next_sys,
                next_provider,
                next_model,
                serde_json::to_string(&next_params)?,
                now,
                session_id
            ],
        )?;

        Ok(ChatSessionSummary {
            id: session_id.to_string(),
            title: next_title,
            pinned: next_pinned,
            system_prompt: next_sys,
            provider_id: next_provider,
            model_id: next_model,
            parent_session_id: existing.summary.parent_session_id,
            parent_session_title: existing.summary.parent_session_title,
            branch_from_message_id: existing.summary.branch_from_message_id,
            params: next_params,
            message_count: existing.summary.message_count,
            created_at: existing.summary.created_at,
            updated_at: now,
        })
    }

    pub fn delete_session(&self, session_id: &str) -> Result<()> {
        let conn = self.conn.lock().map_err(|_| anyhow!("DB lock poisoned"))?;
        conn.execute("DELETE FROM chat_sessions WHERE id = ?1", params![session_id])?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn add_message(
        &self,
        session_id: &str,
        role: &str,
        content: &str,
        thinking: Option<&str>,
        attachments: Vec<ChatAttachment>,
        metrics: Option<ChatMessageMetrics>,
        tool_calls: Option<Vec<ChatToolCallRecord>>,
    ) -> Result<ChatMessage> {
        let conn = self.conn.lock().map_err(|_| anyhow!("DB lock poisoned"))?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let max_seq: i64 = conn.query_row(
            "SELECT COALESCE(MAX(seq), 0) FROM chat_messages WHERE session_id = ?1",
            params![session_id],
            |r| r.get(0),
        )?;
        let next_seq = max_seq + 1;
        let normalized_tc = tool_calls.filter(|v| !v.is_empty());

        conn.execute(
            r#"
            INSERT INTO chat_messages (
              id, session_id, role, content, thinking, attachments_json, tool_calls_json, metrics_json, seq, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            "#,
            params![
                id,
                session_id,
                role,
                content,
                thinking,
                serde_json::to_string(&attachments)?,
                normalized_tc.as_ref().map(serde_json::to_string).transpose()?,
                metrics.as_ref().map(serde_json::to_string).transpose()?,
                next_seq,
                now
            ],
        )?;
        conn.execute(
            "UPDATE chat_sessions SET updated_at = ?1 WHERE id = ?2",
            params![now, session_id],
        )?;

        Ok(ChatMessage {
            id,
            session_id: session_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            thinking: thinking.map(ToString::to_string),
            attachments,
            tool_calls: normalized_tc,
            metrics,
            created_at: now,
        })
    }

    pub fn update_message(
        &self,
        message_id: &str,
        content: Option<String>,
        thinking: Option<Option<String>>,
        attachments: Option<Vec<ChatAttachment>>,
        metrics: Option<ChatMessageMetrics>,
        tool_calls: Option<Vec<ChatToolCallRecord>>,
    ) -> Result<ChatMessage> {
        let conn = self.conn.lock().map_err(|_| anyhow!("DB lock poisoned"))?;
        let existing: ChatMessage = conn
            .query_row(
                "SELECT * FROM chat_messages WHERE id = ?1",
                params![message_id],
                Self::map_message_row,
            )
            .optional()?
            .ok_or_else(|| anyhow!("Chat message \"{message_id}\" not found"))?;

        let next_content = content.unwrap_or(existing.content);
        let next_thinking = thinking.unwrap_or(existing.thinking);
        let next_attachments = attachments.unwrap_or(existing.attachments);
        let next_tool_calls = match tool_calls {
            Some(v) if !v.is_empty() => Some(v),
            Some(_) => None,
            None => existing.tool_calls,
        };
        let next_metrics = metrics.or(existing.metrics);
        let now = Utc::now().to_rfc3339();

        conn.execute(
            r#"
            UPDATE chat_messages
            SET content = ?1, thinking = ?2, attachments_json = ?3, tool_calls_json = ?4, metrics_json = ?5
            WHERE id = ?6
            "#,
            params![
                next_content,
                next_thinking,
                serde_json::to_string(&next_attachments)?,
                next_tool_calls.as_ref().map(serde_json::to_string).transpose()?,
                next_metrics.as_ref().map(serde_json::to_string).transpose()?,
                message_id
            ],
        )?;
        conn.execute(
            "UPDATE chat_sessions SET updated_at = ?1 WHERE id = ?2",
            params![now, existing.session_id],
        )?;

        Ok(ChatMessage {
            id: existing.id,
            session_id: existing.session_id,
            role: existing.role,
            content: next_content,
            thinking: next_thinking,
            attachments: next_attachments,
            tool_calls: next_tool_calls,
            metrics: next_metrics,
            created_at: existing.created_at,
        })
    }

    pub fn truncate_from_message(
        &self,
        session_id: &str,
        message_id: &str,
        inclusive: bool,
    ) -> Result<()> {
        let conn = self.conn.lock().map_err(|_| anyhow!("DB lock poisoned"))?;
        let seq: Option<i64> = conn
            .query_row(
                "SELECT seq FROM chat_messages WHERE id = ?1 AND session_id = ?2",
                params![message_id, session_id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(seq) = seq else {
            return Ok(());
        };
        let sql = if inclusive {
            "DELETE FROM chat_messages WHERE session_id = ?1 AND seq >= ?2"
        } else {
            "DELETE FROM chat_messages WHERE session_id = ?1 AND seq > ?2"
        };
        conn.execute(sql, params![session_id, seq])?;
        conn.execute(
            "UPDATE chat_sessions SET updated_at = ?1 WHERE id = ?2",
            params![Utc::now().to_rfc3339(), session_id],
        )?;
        Ok(())
    }

    pub fn branch_session(&self, session_id: &str, up_to_message_id: &str) -> Result<ChatSession> {
        let source = self
            .get_session(session_id)?
            .ok_or_else(|| anyhow!("Chat session \"{session_id}\" not found"))?;
        let cutoff = source
            .messages
            .iter()
            .position(|m| m.id == up_to_message_id)
            .map(|i| i + 1)
            .unwrap_or(source.messages.len());

        let branched = self.create_session(CreateChatSessionInput {
            title: Some(format!("{} (Branch)", source.summary.title)),
            system_prompt: Some(source.summary.system_prompt.clone()),
            provider_id: source.summary.provider_id.clone(),
            model_id: source.summary.model_id.clone(),
            parent_session_id: Some(source.summary.id.clone()),
            branch_from_message_id: Some(up_to_message_id.to_string()),
            params: serde_json::to_value(&source.summary.params).ok(),
        })?;

        for msg in &source.messages[..cutoff] {
            self.add_message(
                &branched.summary.id,
                &msg.role,
                &msg.content,
                msg.thinking.as_deref(),
                msg.attachments.clone(),
                msg.metrics.clone(),
                msg.tool_calls.clone(),
            )?;
        }

        self.get_session(&branched.summary.id)?
            .ok_or_else(|| anyhow!("Failed to reload branched session"))
    }

    pub fn export_session(&self, session_id: &str, format: &str) -> Result<String> {
        let session = self
            .get_session(session_id)?
            .ok_or_else(|| anyhow!("Chat session \"{session_id}\" not found"))?;
        if format == "json" {
            return Ok(serde_json::to_string_pretty(&session)?);
        }

        let mut lines = vec![
            format!("# {}", session.summary.title),
            String::new(),
            format!("- **Exported:** {}", Utc::now().to_rfc3339()),
        ];
        if let Some(ref model_id) = session.summary.model_id {
            lines.push(format!("- **Model:** `{model_id}`"));
        }
        if !session.summary.system_prompt.is_empty() {
            lines.push(format!(
                "\n## System Prompt\n\n{}",
                session.summary.system_prompt
            ));
        }
        lines.push("\n---\n".to_string());

        for msg in &session.messages {
            let role_header = match msg.role.as_str() {
                "user" => "### User",
                "assistant" => "### Assistant",
                _ => "### System",
            };
            lines.push(role_header.to_string());
            lines.push(String::new());
            if let Some(ref thinking) = msg.thinking {
                lines.push("<details><summary>Thinking</summary>".to_string());
                lines.push(String::new());
                lines.push(thinking.clone());
                lines.push(String::new());
                lines.push("</details>".to_string());
                lines.push(String::new());
            }
            if !msg.attachments.is_empty() {
                let names = msg
                    .attachments
                    .iter()
                    .map(|a| a.name.as_str())
                    .collect::<Vec<_>>()
                    .join(", ");
                lines.push(format!("_Attachments: {names}_"));
                lines.push(String::new());
            }
            if let Some(ref tool_calls) = msg.tool_calls {
                for tc in tool_calls {
                    lines.push(format!(
                        "<details><summary>Tool: {} ({}) — {}</summary>",
                        tc.tool_name, tc.server_name, tc.status
                    ));
                    lines.push(String::new());
                    lines.push(format!("```json\n{}\n```", tc.arguments_json));
                    if let Some(ref res) = tc.result_text {
                        lines.push(String::new());
                        lines.push(res.clone());
                    }
                    if let Some(ref err) = tc.error {
                        lines.push(String::new());
                        lines.push(format!("Error: {err}"));
                    }
                    lines.push("</details>".to_string());
                    lines.push(String::new());
                }
            }
            lines.push(msg.content.clone());
            lines.push(String::new());
            if let Some(ref metrics) = msg.metrics {
                if let Some(tps) = metrics.tokens_per_sec {
                    lines.push(format!(
                        "> {} · {:.1} tok/s · {} tokens",
                        metrics.model_id.as_deref().unwrap_or(""),
                        tps,
                        metrics.completion_tokens.unwrap_or(0)
                    ));
                    lines.push(String::new());
                }
            }
        }
        Ok(lines.join("\n"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_branches_and_exports_chat_sessions() {
        let store = ChatStore::new(Some(PathBuf::from(":memory:"))).unwrap();
        let s = store
            .create_session(CreateChatSessionInput {
                title: Some("Rust Port".into()),
                ..Default::default()
            })
            .unwrap();
        let m1 = store
            .add_message(&s.summary.id, "user", "Hello Rust", None, vec![], None, None)
            .unwrap();
        store
            .add_message(&s.summary.id, "assistant", "Hi!", Some("ponder"), vec![], None, None)
            .unwrap();

        let branched = store.branch_session(&s.summary.id, &m1.id).unwrap();
        assert_eq!(branched.messages.len(), 1);
        assert_eq!(
            branched.summary.parent_session_id.as_deref(),
            Some(s.summary.id.as_str())
        );

        let md = store.export_session(&s.summary.id, "markdown").unwrap();
        assert!(md.contains("# Rust Port"));
        assert!(md.contains("ponder"));
    }
}
