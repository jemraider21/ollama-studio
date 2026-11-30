use crate::activity::ActivityLogger;
use crate::env::{build_host_spawn_command, is_running_in_flatpak, resolve_xdg_paths};
use crate::harnesses::get_project_git_status;
use crate::secrets::SecretStore;
use crate::types::{McpServerConfig, McpServerStatus, McpToolInfo, SaveMcpServerInput};
use anyhow::{anyhow, Result};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::post,
    Json, Router,
};
use chrono::Utc;
use futures_util::TryStreamExt;
use tokio_util::io::StreamReader;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::sync::Mutex as AsyncMutex;
use uuid::Uuid;

const MAX_TOOL_OUTPUT_CHARS: usize = 14_000;

fn mcp_secret_key(server_id: &str) -> String {
    format!("mcp:{server_id}:token")
}

pub fn builtin_mcp_servers() -> Vec<McpServerConfig> {
    vec![
        McpServerConfig {
            id: "builtin-web".to_string(),
            name: "Web Search & Fetch".to_string(),
            description: "Built-in Internet access for models: search the web via DuckDuckGo (`web_search`) and read web pages or raw JSON/text URLs (`fetch_url`). No API key required.".to_string(),
            built_in: true,
            enabled: true,
            transport: "builtin".to_string(),
            command: None,
            args: None,
            env: None,
            url: None,
            headers: None,
            has_secret_token: false,
            require_approval: "never".to_string(),
            allowed_root_dir: None,
        },
        McpServerConfig {
            id: "builtin-filesystem".to_string(),
            name: "Workspace Filesystem".to_string(),
            description: "Read-only local file tools (`list_directory`, `read_file`, `search_files`) scoped safely to your active project or configured root folder.".to_string(),
            built_in: true,
            enabled: false,
            transport: "builtin".to_string(),
            command: None,
            args: None,
            env: None,
            url: None,
            headers: None,
            has_secret_token: false,
            require_approval: "never".to_string(),
            allowed_root_dir: None,
        },
        McpServerConfig {
            id: "builtin-git".to_string(),
            name: "Git Inspector".to_string(),
            description: "Read-only Git repository inspection tools (`git_status`, `git_diff`, `git_log`) for your active project or configured root folder.".to_string(),
            built_in: true,
            enabled: false,
            transport: "builtin".to_string(),
            command: None,
            args: None,
            env: None,
            url: None,
            headers: None,
            has_secret_token: false,
            require_approval: "never".to_string(),
            allowed_root_dir: None,
        },
    ]
}

fn make_qualified_tool_name(server_id: &str, tool_name: &str) -> String {
    let clean = |s: &str| -> String {
        s.chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect()
    };
    if server_id.starts_with("builtin-") {
        clean(tool_name)
    } else {
        format!("{}__{}", clean(server_id), clean(tool_name))
    }
}

fn infer_tool_mutating(tool_name: &str, description: &str) -> bool {
    let combined = format!(
        "{} {}",
        tool_name.to_ascii_lowercase(),
        description.to_ascii_lowercase()
    );
    let write_hints = [
        "write", "delete", "remove", "rm_", "create", "update", "edit", "patch", "exec",
        "execute", "run_command", "shell", "bash", "commit", "push", "send", "post", "drop",
        "insert", "modify", "move", "rename", "mkdir", "install",
    ];
    write_hints.iter().any(|h| combined.contains(h))
}

fn builtin_tools_for_server(server: &McpServerConfig) -> Vec<McpToolInfo> {
    match server.id.as_str() {
        "builtin-web" => vec![
            McpToolInfo {
                server_id: server.id.clone(),
                server_name: server.name.clone(),
                name: "web_search".to_string(),
                qualified_name: "web_search".to_string(),
                description: "Search the live Internet and return top web results with titles, URLs, and snippets.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Search query string" },
                        "max_results": { "type": "integer", "description": "Maximum number of results (1-10, default 5)" }
                    },
                    "required": ["query"]
                }),
                mutating: false,
            },
            McpToolInfo {
                server_id: server.id.clone(),
                server_name: server.name.clone(),
                name: "fetch_url".to_string(),
                qualified_name: "fetch_url".to_string(),
                description: "Fetch an HTTP or HTTPS URL and return its readable text content.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "url": { "type": "string", "description": "Full http:// or https:// URL to fetch" },
                        "max_chars": { "type": "integer", "description": "Maximum characters to return (default 8000)" }
                    },
                    "required": ["url"]
                }),
                mutating: false,
            },
        ],
        "builtin-filesystem" => vec![
            McpToolInfo {
                server_id: server.id.clone(),
                server_name: server.name.clone(),
                name: "list_directory".to_string(),
                qualified_name: "list_directory".to_string(),
                description: "List files and folders inside the workspace directory.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative subdirectory path inside the workspace (default '.')" }
                    }
                }),
                mutating: false,
            },
            McpToolInfo {
                server_id: server.id.clone(),
                server_name: server.name.clone(),
                name: "read_file".to_string(),
                qualified_name: "read_file".to_string(),
                description: "Read the contents of a text or source code file inside the workspace.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative file path inside the workspace" },
                        "start_line": { "type": "integer", "description": "Optional 1-based start line" },
                        "end_line": { "type": "integer", "description": "Optional 1-based inclusive end line" }
                    },
                    "required": ["path"]
                }),
                mutating: false,
            },
            McpToolInfo {
                server_id: server.id.clone(),
                server_name: server.name.clone(),
                name: "search_files".to_string(),
                qualified_name: "search_files".to_string(),
                description: "Search for a case-insensitive text query across files inside the workspace.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Text substring to search for" },
                        "max_matches": { "type": "integer", "description": "Maximum matching lines to return (default 30)" }
                    },
                    "required": ["query"]
                }),
                mutating: false,
            },
        ],
        "builtin-git" => vec![
            McpToolInfo {
                server_id: server.id.clone(),
                server_name: server.name.clone(),
                name: "git_status".to_string(),
                qualified_name: "git_status".to_string(),
                description: "Get the current Git branch and list of modified/untracked files in the workspace.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {}
                }),
                mutating: false,
            },
            McpToolInfo {
                server_id: server.id.clone(),
                server_name: server.name.clone(),
                name: "git_diff".to_string(),
                qualified_name: "git_diff".to_string(),
                description: "Show the Git diff for unstaged or staged changes in the workspace.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "staged": { "type": "boolean", "description": "If true, inspect staged changes (`git diff --cached`)" },
                        "path": { "type": "string", "description": "Optional relative file path filter" }
                    }
                }),
                mutating: false,
            },
            McpToolInfo {
                server_id: server.id.clone(),
                server_name: server.name.clone(),
                name: "git_log".to_string(),
                qualified_name: "git_log".to_string(),
                description: "Show recent Git commit history for the workspace.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "limit": { "type": "integer", "description": "Number of recent commits (1-30, default 10)" }
                    }
                }),
                mutating: false,
            },
        ],
        _ => Vec::new(),
    }
}

fn decode_entities(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&nbsp;", " ")
}

fn html_to_readable_text(html: &str) -> String {
    static SCRIPT_RE: OnceLock<Regex> = OnceLock::new();
    static STYLE_RE: OnceLock<Regex> = OnceLock::new();
    static BLOCK_RE: OnceLock<Regex> = OnceLock::new();
    static TAG_RE: OnceLock<Regex> = OnceLock::new();

    let script_re =
        SCRIPT_RE.get_or_init(|| Regex::new(r"(?is)<(script|style|noscript|svg)[^>]*>.*?</(script|style|noscript|svg)>").unwrap());
    let block_re = BLOCK_RE.get_or_init(|| {
        Regex::new(r"(?i)</?(p|div|br|li|tr|h[1-6]|section|article|pre|blockquote)[^>]*>").unwrap()
    });
    let tag_re = TAG_RE.get_or_init(|| Regex::new(r"<[^>]+>").unwrap());
    let _ = STYLE_RE.get_or_init(|| Regex::new(r"").unwrap());

    let no_scripts = script_re.replace_all(html, " ");
    let with_breaks = block_re.replace_all(&no_scripts, "\n");
    let stripped = tag_re.replace_all(&with_breaks, " ");
    let decoded = decode_entities(&stripped);

    decoded
        .lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn parse_duckduckgo_html(html: &str, max_results: usize) -> Vec<(String, String, String)> {
    static LINK_RE: OnceLock<Regex> = OnceLock::new();
    static SNIP_RE: OnceLock<Regex> = OnceLock::new();
    static TAG_RE: OnceLock<Regex> = OnceLock::new();

    let link_re = LINK_RE.get_or_init(|| {
        Regex::new(r#"(?is)<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#)
            .unwrap()
    });
    let snip_re = SNIP_RE.get_or_init(|| {
        Regex::new(r#"(?is)<(?:a|div|span)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</(?:a|div|span)>"#)
            .unwrap()
    });
    let tag_re = TAG_RE.get_or_init(|| Regex::new(r"<[^>]+>").unwrap());

    let links: Vec<(String, String)> = link_re
        .captures_iter(html)
        .map(|c| {
            let raw_href = decode_entities(&c[1]);
            let url = extract_ddg_redirect_url(&raw_href).unwrap_or(raw_href);
            let title = decode_entities(&tag_re.replace_all(&c[2], " "))
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            (title, url)
        })
        .collect();

    let snippets: Vec<String> = snip_re
        .captures_iter(html)
        .map(|c| {
            decode_entities(&tag_re.replace_all(&c[1], " "))
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
        })
        .collect();

    links
        .into_iter()
        .enumerate()
        .take(max_results)
        .map(|(i, (title, url))| {
            let snippet = snippets.get(i).cloned().unwrap_or_default();
            (title, url, snippet)
        })
        .collect()
}

fn extract_ddg_redirect_url(href: &str) -> Option<String> {
    let query = href.split_once('?')?.1;
    for pair in query.split('&') {
        if let Some(val) = pair.strip_prefix("uddg=") {
            return urlencoding::decode(val).ok().map(|s| s.into_owned());
        }
    }
    None
}

fn resolve_safe_workspace_root(
    server: &McpServerConfig,
    workspace_root_override: Option<&str>,
) -> Result<PathBuf> {
    let raw = server
        .allowed_root_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| workspace_root_override.map(str::trim).filter(|s| !s.is_empty()))
        .map(PathBuf::from)
        .or_else(dirs::home_dir)
        .ok_or_else(|| anyhow!("No workspace root directory configured"))?;
    let canon = fs::canonicalize(&raw).unwrap_or(raw);
    if !canon.exists() {
        return Err(anyhow!(
            "Workspace root directory does not exist: {}",
            canon.display()
        ));
    }
    Ok(canon)
}

fn resolve_safe_subpath(root: &Path, rel: &str) -> Result<PathBuf> {
    let clean = rel.trim();
    let candidate = if clean.is_empty() || clean == "." {
        root.to_path_buf()
    } else {
        root.join(clean)
    };
    let canon = fs::canonicalize(&candidate)
        .map_err(|_| anyhow!("Path not found inside workspace: {rel}"))?;
    if canon != root && !canon.starts_with(root) {
        return Err(anyhow!(
            "Access denied: \"{rel}\" resolves outside workspace root"
        ));
    }
    Ok(canon)
}

fn search_files_recursive(
    root: &Path,
    dir: &Path,
    needle_lower: &str,
    max_matches: usize,
    depth: usize,
    out: &mut Vec<String>,
) {
    if depth == 0 || out.len() >= max_matches {
        return;
    }
    let ignored = [
        ".git",
        "node_modules",
        "target",
        "dist",
        "dist-web",
        "out",
        ".venv",
        "__pycache__",
    ];
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        if out.len() >= max_matches {
            break;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if ignored.contains(&name.as_str()) {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            search_files_recursive(root, &path, needle_lower, max_matches, depth - 1, out);
        } else if path.is_file() {
            if let Ok(meta) = fs::metadata(&path) {
                if meta.len() > 512 * 1024 {
                    continue;
                }
            }
            if let Ok(content) = fs::read_to_string(&path) {
                let rel = path
                    .strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .to_string();
                for (idx, line) in content.lines().enumerate() {
                    if line.to_ascii_lowercase().contains(needle_lower) {
                        let snippet: String = line.trim().chars().take(180).collect();
                        out.push(format!("{rel}:{}: {snippet}", idx + 1));
                        if out.len() >= max_matches {
                            break;
                        }
                    }
                }
            }
        }
    }
}

// ─── External MCP JSON-RPC Client (stdio & Streamable HTTP / SSE) ───────────

async fn mcp_stdio_rpc(
    server: &McpServerConfig,
    secret_token: Option<&str>,
    method: &str,
    params: Value,
) -> Result<Value> {
    let command = server
        .command
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("MCP stdio server \"{}\" has no command configured", server.name))?;
    let args = server.args.clone().unwrap_or_default();
    let mut env = server.env.clone().unwrap_or_default();
    if let Some(tok) = secret_token {
        env.entry("MCP_AUTH_TOKEN".to_string())
            .or_insert_with(|| tok.to_string());
    }

    let host_cmd = build_host_spawn_command(command, &args, None, Some(&env));
    let mut cmd = tokio::process::Command::new(&host_cmd.command);
    cmd.args(&host_cmd.args)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    if !is_running_in_flatpak() {
        cmd.envs(&env);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| anyhow!("Failed to spawn MCP server `{command}`: {e}"))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| anyhow!("Failed to open stdin for MCP server"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| anyhow!("Failed to open stdout for MCP server"))?;

    let mut reader = BufReader::new(stdout).lines();

    // 1. Send initialize request
    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": { "name": "Ollama Studio", "version": "1.0.0" }
        }
    });
    stdin
        .write_all(format!("{}\n", serde_json::to_string(&init_req)?).as_bytes())
        .await?;
    stdin.flush().await?;

    let _init_resp = wait_for_jsonrpc_id(&mut reader, 1, Duration::from_secs(12)).await?;

    // 2. Send notifications/initialized
    let notif = json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized"
    });
    stdin
        .write_all(format!("{}\n", serde_json::to_string(&notif)?).as_bytes())
        .await?;

    // 3. Send target method
    let target_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": method,
        "params": params
    });
    stdin
        .write_all(format!("{}\n", serde_json::to_string(&target_req)?).as_bytes())
        .await?;
    stdin.flush().await?;

    let resp = wait_for_jsonrpc_id(&mut reader, 2, Duration::from_secs(25)).await?;
    let _ = child.start_kill();

    if let Some(err) = resp.get("error") {
        let msg = err
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("MCP server returned an error");
        return Err(anyhow!("{msg}"));
    }
    Ok(resp.get("result").cloned().unwrap_or(Value::Null))
}

async fn wait_for_jsonrpc_id<R: tokio::io::AsyncBufRead + Unpin>(
    lines: &mut tokio::io::Lines<R>,
    target_id: u64,
    timeout: Duration,
) -> Result<Value> {
    tokio::time::timeout(timeout, async move {
        while let Some(line) = lines.next_line().await? {
            let trimmed = line.trim();
            if trimmed.is_empty() || !trimmed.starts_with('{') {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                if val.get("id").and_then(|v| v.as_u64()) == Some(target_id) {
                    return Ok(val);
                }
            }
        }
        Err(anyhow!("MCP stdio server closed before responding"))
    })
    .await
    .map_err(|_| anyhow!("Timed out waiting for MCP stdio response"))?
}

async fn mcp_http_post_jsonrpc(
    client: &reqwest::Client,
    url: &str,
    headers: Option<&HashMap<String, String>>,
    secret_token: Option<&str>,
    session_id: Option<&str>,
    protocol: Option<&str>,
    payload: &Value,
) -> Result<(Option<String>, Value)> {
    let mut req = client
        .post(url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json, text/event-stream")
        .timeout(Duration::from_secs(25))
        .json(payload);
    if let Some(map) = headers {
        for (k, v) in map {
            req = req.header(k, v);
        }
    }
    if let Some(tok) = secret_token {
        req = req.header("Authorization", format!("Bearer {tok}"));
    }
    if let Some(sid) = session_id {
        req = req.header("Mcp-Session-Id", sid);
    }

    if let Some(version) = protocol {
        req = req.header("MCP-Protocol-Version", version);
    }
    let resp = req.send().await?;
    let next_sid = resp
        .headers()
        .get("mcp-session-id")
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);
    let status = resp.status();
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !status.is_success() {
        return Err(anyhow!("MCP HTTP server returned HTTP {status}: {}", resp.text().await?));
    }
    let Some(id) = payload.get("id") else {
        return Ok((next_sid, Value::Null));
    };
    let frame: Value = if content_type.contains("text/event-stream") {
        let stream = resp.bytes_stream().map_err(std::io::Error::other);
        let mut lines = BufReader::new(StreamReader::new(stream)).lines();
        let mut data = String::new();
        loop {
            let line = lines.next_line().await?;
            if line.as_deref().unwrap_or("").is_empty() {
                if !data.is_empty() {
                    let event: Value = serde_json::from_str(&data)?;
                    if event.get("id") == Some(id) {
                        break event;
                    }
                    data.clear();
                }
                if line.is_none() {
                    return Err(anyhow!("MCP SSE stream ended before the requested response"));
                }
            } else if let Some(value) = line.as_deref().and_then(|s| s.strip_prefix("data:")) {
                data.push_str(value.trim_start());
                data.push('\n');
            }
        }
    } else {
        resp.json().await?
    };
    if frame.get("id") != Some(id) {
        return Err(anyhow!("MCP response ID did not match the request"));
    }
    if let Some(error) = frame.get("error") {
        return Err(anyhow!("{}", error["message"].as_str().unwrap_or("MCP server returned an error")));
    }
    Ok((next_sid, frame))
}

async fn mcp_http_rpc(
    client: &reqwest::Client,
    server: &McpServerConfig,
    secret_token: Option<&str>,
    method: &str,
    params: Value,
) -> Result<Value> {
    let url = server
        .url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("MCP HTTP server \"{}\" has no URL configured", server.name))?;

    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "Ollama Studio", "version": "1.0.0" }
        }
    });
    let (session_id, initialized) = mcp_http_post_jsonrpc(
        client,
        url,
        server.headers.as_ref(),
        secret_token,
        None,
        None,
        &init_req,
    )
    .await?;

    let version = initialized.pointer("/result/protocolVersion").and_then(Value::as_str)
        .ok_or_else(|| anyhow!("MCP initialize response omitted the protocol version"))?;
    mcp_http_post_jsonrpc(client, url, server.headers.as_ref(), secret_token,
        session_id.as_deref(), Some(version),
        &json!({"jsonrpc":"2.0","method":"notifications/initialized"})).await?;

    let target_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": method,
        "params": params
    });
    let (_, resp) = mcp_http_post_jsonrpc(
        client,
        url,
        server.headers.as_ref(),
        secret_token,
        session_id.as_deref(),
        Some(version),
        &target_req,
    )
    .await?;

    if let Some(err) = resp.get("error") {
        let msg = err
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("MCP server returned an error");
        return Err(anyhow!("{msg}"));
    }
    Ok(resp.get("result").cloned().unwrap_or(Value::Null))
}

fn parse_external_tools(server: &McpServerConfig, result: &Value) -> Vec<McpToolInfo> {
    result
        .get("tools")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|t| {
                    let name = t.get("name")?.as_str()?.to_string();
                    let description = t
                        .get("description")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let input_schema = t
                        .get("inputSchema")
                        .cloned()
                        .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
                    let mutating = infer_tool_mutating(&name, &description);
                    Some(McpToolInfo {
                        qualified_name: make_qualified_tool_name(&server.id, &name),
                        server_id: server.id.clone(),
                        server_name: server.name.clone(),
                        name,
                        description,
                        input_schema,
                        mutating,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn format_mcp_call_result(result: &Value) -> String {
    if let Some(content) = result.get("content").and_then(|v| v.as_array()) {
        let parts: Vec<String> = content
            .iter()
            .filter_map(|item| {
                if let Some(text) = item.get("text").and_then(|v| v.as_str()) {
                    Some(text.to_string())
                } else {
                    serde_json::to_string_pretty(item).ok()
                }
            })
            .collect();
        if !parts.is_empty() {
            return truncate_output(&parts.join("\n"));
        }
    }
    truncate_output(&serde_json::to_string_pretty(result).unwrap_or_else(|_| result.to_string()))
}

fn truncate_output(text: &str) -> String {
    if text.chars().count() > MAX_TOOL_OUTPUT_CHARS {
        let prefix: String = text.chars().take(MAX_TOOL_OUTPUT_CHARS).collect();
        format!("{prefix}\n… [truncated]")
    } else {
        text.to_string()
    }
}

// ─── MCP Manager ────────────────────────────────────────────────────────────

pub struct McpManager {
    config_dir: PathBuf,
    file_path: PathBuf,
    secrets: Arc<SecretStore>,
    activity: Arc<ActivityLogger>,
    bridge_url: Arc<AsyncMutex<Option<String>>>,
}

#[derive(Clone)]
struct McpBridgeState {
    manager: Arc<McpManager>,
    client: reqwest::Client,
}

async fn handle_builtin_mcp_rpc(
    State(state): State<McpBridgeState>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> impl IntoResponse {
    let method = payload
        .get("method")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let id = payload.get("id").cloned();

    // JSON-RPC notifications have no id and expect HTTP 202 Accepted
    if method.starts_with("notifications/") || id.is_none() {
        return (StatusCode::ACCEPTED, ()).into_response();
    }
    let req_id = id.unwrap_or(json!(1));

    let workspace_override = query
        .get("workspace")
        .cloned()
        .or_else(|| {
            headers
                .get("x-ollama-studio-workspace")
                .and_then(|v| v.to_str().ok())
                .map(ToString::to_string)
        })
        .filter(|s| !s.trim().is_empty());

    match method {
        "initialize" => (
            StatusCode::OK,
            Json(json!({
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": { "tools": {} },
                    "serverInfo": {
                        "name": "ollama-studio-builtins",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }
            })),
        )
            .into_response(),
        "ping" => (
            StatusCode::OK,
            Json(json!({ "jsonrpc": "2.0", "id": req_id, "result": {} })),
        )
            .into_response(),
        "tools/list" => {
            let tools: Vec<Value> = state
                .manager
                .list_servers()
                .into_iter()
                .filter(|s| s.enabled && s.transport == "builtin")
                .flat_map(|s| builtin_tools_for_server(&s))
                .map(|t| {
                    json!({
                        "name": t.name,
                        "description": t.description,
                        "inputSchema": t.input_schema
                    })
                })
                .collect();
            (
                StatusCode::OK,
                Json(json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": { "tools": tools }
                })),
            )
                .into_response()
        }
        "tools/call" => {
            let params = payload.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));

            let enabled_builtins: Vec<McpServerConfig> = state
                .manager
                .list_servers()
                .into_iter()
                .filter(|s| s.enabled && s.transport == "builtin")
                .collect();

            let matched = enabled_builtins.iter().find(|srv| {
                builtin_tools_for_server(srv)
                    .iter()
                    .any(|t| t.name == tool_name || t.qualified_name == tool_name)
            });

            let Some(srv) = matched else {
                return (
                    StatusCode::OK,
                    Json(json!({
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "error": {
                            "code": -32601,
                            "message": format!("Built-in MCP tool \"{tool_name}\" is not enabled or does not exist")
                        }
                    })),
                )
                    .into_response();
            };

            match state
                .manager
                .call_tool(
                    &state.client,
                    srv,
                    tool_name,
                    args,
                    workspace_override.as_deref(),
                )
                .await
            {
                Ok(text) => {
                    state.manager.activity.log(
                        "harness",
                        "info",
                        None,
                        format!("MCP bridge executed {}.{} ({} chars)", srv.name, tool_name, text.len()),
                        None,
                        None,
                        None,
                    );
                    (
                        StatusCode::OK,
                        Json(json!({
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {
                                "content": [{ "type": "text", "text": text }],
                                "isError": false
                            }
                        })),
                    )
                        .into_response()
                }
                Err(e) => (
                    StatusCode::OK,
                    Json(json!({
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "content": [{ "type": "text", "text": format!("Tool error: {e}") }],
                            "isError": true
                        }
                    })),
                )
                    .into_response(),
            }
        }
        _ => (
            StatusCode::OK,
            Json(json!({
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {
                    "code": -32601,
                    "message": format!("Method \"{method}\" not supported")
                }
            })),
        )
            .into_response(),
    }
}

impl McpManager {
    pub fn new(
        secrets: Arc<SecretStore>,
        activity: Arc<ActivityLogger>,
        config_dir: Option<PathBuf>,
    ) -> Self {
        let dir = config_dir.unwrap_or_else(|| PathBuf::from(resolve_xdg_paths().config_dir));
        Self {
            file_path: dir.join("mcp-servers.json"),
            config_dir: dir,
            secrets,
            activity,
            bridge_url: Arc::new(AsyncMutex::new(None)),
        }
    }

    pub async fn ensure_builtin_http_bridge(
        self: &Arc<Self>,
        client: reqwest::Client,
    ) -> Result<String> {
        let mut guard = self.bridge_url.lock().await;
        if let Some(ref existing) = *guard {
            return Ok(existing.clone());
        }
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let port = listener.local_addr()?.port();
        let url = format!("http://127.0.0.1:{port}/mcp");
        let bridge_state = McpBridgeState {
            manager: Arc::clone(self),
            client,
        };
        let app = Router::new()
            .route("/mcp", post(handle_builtin_mcp_rpc))
            .with_state(bridge_state);

        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        self.activity.log(
            "harness",
            "info",
            None,
            format!("Started built-in MCP HTTP bridge for agent harnesses at {url}"),
            None,
            None,
            None,
        );
        *guard = Some(url.clone());
        Ok(url)
    }

    pub fn has_enabled_builtin_servers(&self) -> bool {
        self.list_servers()
            .into_iter()
            .any(|s| s.enabled && s.transport == "builtin")
    }

    pub fn get_bridge_url_cached(&self) -> Option<String> {
        self.bridge_url.try_lock().ok().and_then(|g| g.clone())
    }

    fn read_saved(&self) -> Vec<McpServerConfig> {
        fs::read_to_string(&self.file_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<McpServerConfig>>(&raw).ok())
            .unwrap_or_default()
    }

    fn write_all(&self, servers: &[McpServerConfig]) -> Result<()> {
        fs::create_dir_all(&self.config_dir)?;
        fs::write(&self.file_path, serde_json::to_string_pretty(servers)?)?;
        Ok(())
    }

    pub fn list_servers(&self) -> Vec<McpServerConfig> {
        let saved = self.read_saved();
        let builtins = builtin_mcp_servers();

        let mut merged: Vec<McpServerConfig> = builtins
            .iter()
            .map(|b| {
                let mut item = if let Some(ov) = saved.iter().find(|s| s.id == b.id) {
                    let mut m = ov.clone();
                    m.built_in = true;
                    m.transport = "builtin".to_string();
                    m
                } else {
                    b.clone()
                };
                item.has_secret_token = self.secrets.has_secret(&mcp_secret_key(&item.id));
                item
            })
            .collect();

        for s in saved {
            if !builtins.iter().any(|b| b.id == s.id) {
                let mut custom = s;
                custom.built_in = false;
                custom.has_secret_token = self.secrets.has_secret(&mcp_secret_key(&custom.id));
                merged.push(custom);
            }
        }
        merged
    }

    pub fn save_server(&self, input: SaveMcpServerInput) -> Result<McpServerConfig> {
        let mut servers = self.list_servers();
        let id = input
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| format!("mcp-{}", &Uuid::new_v4().to_string()[..8]));
        let existing = servers.iter().find(|s| s.id == id).cloned();

        let is_builtin = existing.as_ref().map(|e| e.built_in).unwrap_or(false);
        let transport = if is_builtin {
            "builtin".to_string()
        } else if input.transport == "http" {
            "http".to_string()
        } else {
            "stdio".to_string()
        };

        let updated = McpServerConfig {
            id: id.clone(),
            name: if input.name.trim().is_empty() {
                existing
                    .as_ref()
                    .map(|e| e.name.clone())
                    .unwrap_or_else(|| "Custom MCP Server".to_string())
            } else {
                input.name.trim().to_string()
            },
            description: input
                .description
                .as_deref()
                .map(str::trim)
                .map(ToString::to_string)
                .unwrap_or_else(|| {
                    existing
                        .as_ref()
                        .map(|e| e.description.clone())
                        .unwrap_or_default()
                }),
            built_in: is_builtin,
            enabled: input.enabled,
            transport,
            command: input
                .command
                .or_else(|| existing.as_ref().and_then(|e| e.command.clone())),
            args: input
                .args
                .or_else(|| existing.as_ref().and_then(|e| e.args.clone())),
            env: input
                .env
                .or_else(|| existing.as_ref().and_then(|e| e.env.clone())),
            url: input
                .url
                .or_else(|| existing.as_ref().and_then(|e| e.url.clone())),
            headers: input
                .headers
                .or_else(|| existing.as_ref().and_then(|e| e.headers.clone())),
            has_secret_token: false,
            require_approval: input
                .require_approval
                .or_else(|| existing.as_ref().map(|e| e.require_approval.clone()))
                .unwrap_or_else(|| "mutating".to_string()),
            allowed_root_dir: input
                .allowed_root_dir
                .or_else(|| existing.as_ref().and_then(|e| e.allowed_root_dir.clone())),
        };

        if input.clear_secret_token == Some(true) {
            self.secrets.delete_secret(&mcp_secret_key(&id));
        } else if let Some(ref tok) = input.secret_token {
            if !tok.trim().is_empty() {
                self.secrets.set_secret(&mcp_secret_key(&id), tok.trim())?;
            }
        }

        if let Some(pos) = servers.iter().position(|s| s.id == id) {
            servers[pos] = updated.clone();
        } else {
            servers.push(updated.clone());
        }
        self.write_all(&servers)?;

        let mut returned = updated;
        returned.has_secret_token = self.secrets.has_secret(&mcp_secret_key(&id));
        Ok(returned)
    }

    pub fn delete_server(&self, server_id: &str) -> Result<()> {
        let servers = self.list_servers();
        let Some(target) = servers.iter().find(|s| s.id == server_id) else {
            return Ok(());
        };
        if target.built_in {
            return Err(anyhow!(
                "Built-in MCP servers cannot be deleted (disable them instead)."
            ));
        }
        self.secrets.delete_secret(&mcp_secret_key(server_id));
        let remaining: Vec<McpServerConfig> =
            servers.into_iter().filter(|s| s.id != server_id).collect();
        self.write_all(&remaining)
    }

    pub fn import_mcp_json(&self, raw_json: &str) -> Result<Vec<McpServerConfig>> {
        let parsed: Value = serde_json::from_str(raw_json)
            .map_err(|e| anyhow!("Invalid mcp.json format: {e}"))?;
        let map = parsed
            .get("mcpServers")
            .or_else(|| parsed.get("servers"))
            .and_then(|v| v.as_object())
            .or_else(|| parsed.as_object())
            .ok_or_else(|| {
                anyhow!("Expected a JSON object with `mcpServers` (or a map of server definitions)")
            })?;

        let mut imported = Vec::new();
        for (key, def) in map {
            let Some(obj) = def.as_object() else {
                continue;
            };
            let url = obj
                .get("url")
                .or_else(|| obj.get("serverUrl"))
                .and_then(|v| v.as_str())
                .map(ToString::to_string);
            let command = obj
                .get("command")
                .and_then(|v| v.as_str())
                .map(ToString::to_string);
            if url.is_none() && command.is_none() {
                continue;
            }
            let transport = if url.is_some() { "http" } else { "stdio" }.to_string();
            let args = obj.get("args").and_then(|v| v.as_array()).map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(ToString::to_string))
                    .collect()
            });
            let env = obj.get("env").and_then(|v| v.as_object()).map(|m| {
                m.iter()
                    .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                    .collect()
            });
            let headers = obj.get("headers").and_then(|v| v.as_object()).map(|m| {
                m.iter()
                    .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                    .collect()
            });

            let clean_id: String = format!(
                "mcp-{}",
                key.to_ascii_lowercase()
                    .chars()
                    .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
                    .collect::<String>()
            );
            let saved = self.save_server(SaveMcpServerInput {
                id: Some(clean_id),
                name: key.clone(),
                description: Some("Imported from mcp.json".to_string()),
                enabled: true,
                transport,
                command,
                args,
                env,
                url,
                headers,
                secret_token: None,
                clear_secret_token: None,
                require_approval: Some("mutating".to_string()),
                allowed_root_dir: None,
            })?;
            imported.push(saved);
        }

        if imported.is_empty() {
            return Err(anyhow!(
                "No valid MCP server entries (`command` or `url`) found in JSON"
            ));
        }
        Ok(imported)
    }

    fn format_bridge_url(bridge_url: &str, workspace_dir: Option<&str>) -> String {
        match workspace_dir.map(str::trim).filter(|s| !s.is_empty()) {
            Some(ws) => format!("{bridge_url}?workspace={}", urlencoding::encode(ws)),
            None => bridge_url.to_string(),
        }
    }

    pub fn build_mcp_servers_map(
        &self,
        bridge_url: Option<&str>,
        workspace_dir: Option<&str>,
        include_secrets: bool,
    ) -> Map<String, Value> {
        let mut servers_map = Map::new();
        let all = self.list_servers();

        if let Some(url) = bridge_url {
            if all.iter().any(|s| s.enabled && s.transport == "builtin") {
                servers_map.insert(
                    "ollama-studio-builtins".to_string(),
                    json!({
                        "type": "http",
                        "url": Self::format_bridge_url(url, workspace_dir)
                    }),
                );
            }
        }

        for s in all.into_iter().filter(|s| s.enabled && !s.built_in) {
            let secret = if include_secrets {
                self.secrets.get_secret(&mcp_secret_key(&s.id))
            } else {
                None
            };
            let entry = if s.transport == "http" {
                let mut m = Map::new();
                m.insert("type".to_string(), json!("http"));
                if let Some(url) = s.url {
                    m.insert("url".to_string(), json!(url));
                }
                let mut headers = s.headers.unwrap_or_default();
                if let Some(tok) = secret {
                    headers
                        .entry("Authorization".to_string())
                        .or_insert_with(|| format!("Bearer {tok}"));
                }
                if !headers.is_empty() {
                    m.insert("headers".to_string(), json!(headers));
                }
                Value::Object(m)
            } else {
                let mut m = Map::new();
                if let Some(cmd) = s.command {
                    m.insert("command".to_string(), json!(cmd));
                }
                if let Some(args) = s.args {
                    m.insert("args".to_string(), json!(args));
                }
                let mut env = s.env.unwrap_or_default();
                if let Some(tok) = secret {
                    env.entry("MCP_AUTH_TOKEN".to_string()).or_insert(tok);
                }
                if !env.is_empty() {
                    m.insert("env".to_string(), json!(env));
                }
                Value::Object(m)
            };
            servers_map.insert(s.name, entry);
        }
        servers_map
    }

    pub fn build_opencode_mcp_map(
        &self,
        bridge_url: Option<&str>,
        workspace_dir: Option<&str>,
        include_secrets: bool,
    ) -> Map<String, Value> {
        let mut out = Map::new();
        let all = self.list_servers();

        if let Some(url) = bridge_url {
            if all.iter().any(|s| s.enabled && s.transport == "builtin") {
                out.insert(
                    "ollama-studio-builtins".to_string(),
                    json!({
                        "type": "remote",
                        "url": Self::format_bridge_url(url, workspace_dir),
                        "codemode": false,
                        "oauth": false
                    }),
                );
            }
        }

        for s in all.into_iter().filter(|s| s.enabled && !s.built_in) {
            let secret = if include_secrets {
                self.secrets.get_secret(&mcp_secret_key(&s.id))
            } else {
                None
            };
            if s.transport == "http" {
                let mut m = Map::new();
                m.insert("type".to_string(), json!("remote"));
                if let Some(url) = s.url {
                    m.insert("url".to_string(), json!(url));
                }
                let mut headers = s.headers.unwrap_or_default();
                if let Some(tok) = secret {
                    headers
                        .entry("Authorization".to_string())
                        .or_insert_with(|| format!("Bearer {tok}"));
                }
                if !headers.is_empty() {
                    m.insert("headers".to_string(), json!(headers));
                }
                m.insert("codemode".to_string(), json!(false));
                out.insert(s.name, Value::Object(m));
            } else if let Some(cmd) = s.command.filter(|c| !c.trim().is_empty()) {
                let mut command_vec = vec![cmd];
                if let Some(args) = s.args {
                    command_vec.extend(args);
                }
                let mut m = Map::new();
                m.insert("type".to_string(), json!("local"));
                m.insert("command".to_string(), json!(command_vec));
                let mut env = s.env.unwrap_or_default();
                if let Some(tok) = secret {
                    env.entry("MCP_AUTH_TOKEN".to_string()).or_insert(tok);
                }
                if !env.is_empty() {
                    m.insert("environment".to_string(), json!(env));
                }
                m.insert("codemode".to_string(), json!(false));
                out.insert(s.name, Value::Object(m));
            }
        }
        out
    }

    pub fn export_mcp_json(&self) -> Result<String> {
        let bridge = self.get_bridge_url_cached();
        let servers_map = self.build_mcp_servers_map(bridge.as_deref(), None, false);
        Ok(serde_json::to_string_pretty(&json!({
            "mcpServers": servers_map
        }))?)
    }

    pub fn export_mcp_json_for_harness(
        &self,
        bridge_url: Option<&str>,
        workspace_dir: Option<&str>,
        include_secrets: bool,
    ) -> Result<(usize, String)> {
        let servers_map = self.build_mcp_servers_map(bridge_url, workspace_dir, include_secrets);
        let count = servers_map.len();
        let json_str = serde_json::to_string_pretty(&json!({
            "mcpServers": servers_map
        }))?;
        Ok((count, json_str))
    }

    pub async fn discover_server_tools(
        &self,
        client: &reqwest::Client,
        server: &McpServerConfig,
    ) -> Result<Vec<McpToolInfo>> {
        if server.transport == "builtin" {
            return Ok(builtin_tools_for_server(server));
        }
        let token = self.secrets.get_secret(&mcp_secret_key(&server.id));
        let result = if server.transport == "http" {
            mcp_http_rpc(client, server, token.as_deref(), "tools/list", json!({})).await?
        } else {
            mcp_stdio_rpc(server, token.as_deref(), "tools/list", json!({})).await?
        };
        Ok(parse_external_tools(server, &result))
    }

    pub async fn test_server(
        &self,
        client: &reqwest::Client,
        server_id: &str,
    ) -> McpServerStatus {
        let checked_at = Utc::now().to_rfc3339();
        let Some(server) = self.list_servers().into_iter().find(|s| s.id == server_id) else {
            return McpServerStatus {
                server_id: server_id.to_string(),
                ok: false,
                message: "MCP server not found".to_string(),
                tool_count: 0,
                tools: Vec::new(),
                checked_at,
            };
        };

        match self.discover_server_tools(client, &server).await {
            Ok(tools) => McpServerStatus {
                server_id: server.id,
                ok: true,
                message: format!("Connected — {} tool(s) discovered", tools.len()),
                tool_count: tools.len(),
                tools,
                checked_at,
            },
            Err(e) => McpServerStatus {
                server_id: server.id,
                ok: false,
                message: e.to_string(),
                tool_count: 0,
                tools: Vec::new(),
                checked_at,
            },
        }
    }

    pub async fn list_active_tools(
        &self,
        client: &reqwest::Client,
        server_ids: Option<&[String]>,
    ) -> Vec<McpToolInfo> {
        let servers: Vec<McpServerConfig> = match server_ids {
            Some(ids) => self
                .list_servers()
                .into_iter()
                .filter(|s| ids.iter().any(|id| id == &s.id))
                .collect(),
            None => self
                .list_servers()
                .into_iter()
                .filter(|s| s.enabled)
                .collect(),
        };

        let mut all_tools = Vec::new();
        for server in servers {
            match self.discover_server_tools(client, &server).await {
                Ok(tools) => all_tools.extend(tools),
                Err(err) => {
                    self.activity.log(
                        "ollama",
                        "warn",
                        None,
                        format!("MCP server \"{}\" unavailable: {err}", server.name),
                        None,
                        None,
                        None,
                    );
                }
            }
        }
        all_tools
    }

    pub async fn call_tool(
        &self,
        client: &reqwest::Client,
        server: &McpServerConfig,
        tool_name: &str,
        arguments: Value,
        workspace_root_override: Option<&str>,
    ) -> Result<String> {
        if server.transport == "builtin" {
            return self
                .call_builtin_tool(client, server, tool_name, arguments, workspace_root_override)
                .await;
        }
        let token = self.secrets.get_secret(&mcp_secret_key(&server.id));
        let params = json!({
            "name": tool_name,
            "arguments": arguments
        });
        let result = if server.transport == "http" {
            mcp_http_rpc(client, server, token.as_deref(), "tools/call", params).await?
        } else {
            mcp_stdio_rpc(server, token.as_deref(), "tools/call", params).await?
        };
        if result.get("isError").and_then(|v| v.as_bool()) == Some(true) {
            return Err(anyhow!("{}", format_mcp_call_result(&result)));
        }
        Ok(format_mcp_call_result(&result))
    }

    async fn call_builtin_tool(
        &self,
        client: &reqwest::Client,
        server: &McpServerConfig,
        tool_name: &str,
        args: Value,
        workspace_root_override: Option<&str>,
    ) -> Result<String> {
        match (server.id.as_str(), tool_name) {
            ("builtin-web", "web_search") => {
                let query = args
                    .get("query")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| anyhow!("Missing required parameter `query`"))?;
                let max_results = args
                    .get("max_results")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(5)
                    .clamp(1, 10) as usize;

                let url = format!(
                    "https://html.duckduckgo.com/html/?q={}",
                    urlencoding::encode(query)
                );
                let resp = client
                    .get(&url)
                    .header(
                        "User-Agent",
                        "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0",
                    )
                    .timeout(Duration::from_secs(12))
                    .send()
                    .await?;
                if !resp.status().is_success() {
                    return Err(anyhow!("Web search returned HTTP {}", resp.status()));
                }
                let html = resp.text().await?;
                let results = parse_duckduckgo_html(&html, max_results);
                if results.is_empty() {
                    return Ok(format!("No web search results found for \"{query}\"."));
                }
                let formatted = results
                    .into_iter()
                    .enumerate()
                    .map(|(i, (title, link, snippet))| {
                        format!("{}. {}\n   URL: {}\n   {}", i + 1, title, link, snippet)
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n");
                Ok(truncate_output(&formatted))
            }
            ("builtin-web", "fetch_url") => {
                let raw_url = args
                    .get("url")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .ok_or_else(|| anyhow!("Missing required parameter `url`"))?;
                if !raw_url.starts_with("http://") && !raw_url.starts_with("https://") {
                    return Err(anyhow!("Only http:// and https:// URLs are supported"));
                }
                let max_chars = args
                    .get("max_chars")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(8000)
                    .clamp(500, MAX_TOOL_OUTPUT_CHARS as u64) as usize;

                let resp = client
                    .get(raw_url)
                    .header("User-Agent", "OllamaStudio/1.0 (+https://github.com/jemraider21/ollama-studio)")
                    .timeout(Duration::from_secs(15))
                    .send()
                    .await?;
                if !resp.status().is_success() {
                    return Err(anyhow!("HTTP {} fetching {raw_url}", resp.status()));
                }
                let ct = resp
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let body = resp.text().await?;
                let text = if ct.contains("html") || body.trim_start().starts_with('<') {
                    html_to_readable_text(&body)
                } else {
                    body
                };
                if text.chars().count() > max_chars {
                    let prefix: String = text.chars().take(max_chars).collect();
                    Ok(format!("{prefix}\n… [truncated at {max_chars} chars]"))
                } else {
                    Ok(text)
                }
            }
            ("builtin-filesystem", "list_directory") => {
                let root = resolve_safe_workspace_root(server, workspace_root_override)?;
                let rel = args.get("path").and_then(|v| v.as_str()).unwrap_or(".");
                let target = resolve_safe_subpath(&root, rel)?;
                let mut entries = Vec::new();
                for e in fs::read_dir(&target)?.flatten() {
                    let name = e.file_name().to_string_lossy().to_string();
                    if name == ".git" || name == "node_modules" || name == "target" {
                        continue;
                    }
                    let is_dir = e.path().is_dir();
                    entries.push(if is_dir { format!("{name}/") } else { name });
                }
                entries.sort();
                entries.truncate(200);
                Ok(format!(
                    "Directory {} ({} entries):\n{}",
                    target.display(),
                    entries.len(),
                    entries.join("\n")
                ))
            }
            ("builtin-filesystem", "read_file") => {
                let root = resolve_safe_workspace_root(server, workspace_root_override)?;
                let rel = args
                    .get("path")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow!("Missing required parameter `path`"))?;
                let target = resolve_safe_subpath(&root, rel)?;
                let raw = fs::read_to_string(&target)?;
                let start_line = args
                    .get("start_line")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(1)
                    .max(1) as usize;
                let end_line = args
                    .get("end_line")
                    .and_then(|v| v.as_u64())
                    .map(|v| v as usize);
                let numbered: Vec<String> = raw
                    .lines()
                    .enumerate()
                    .filter(|(i, _)| {
                        let ln = i + 1;
                        ln >= start_line && end_line.is_none_or(|e| ln <= e)
                    })
                    .map(|(i, line)| format!("{}: {line}", i + 1))
                    .collect();
                Ok(truncate_output(&numbered.join("\n")))
            }
            ("builtin-filesystem", "search_files") => {
                let root = resolve_safe_workspace_root(server, workspace_root_override)?;
                let query = args
                    .get("query")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| anyhow!("Missing required parameter `query`"))?;
                let max_matches = args
                    .get("max_matches")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(30)
                    .clamp(1, 100) as usize;
                let mut matches = Vec::new();
                search_files_recursive(
                    &root,
                    &root,
                    &query.to_ascii_lowercase(),
                    max_matches,
                    6,
                    &mut matches,
                );
                if matches.is_empty() {
                    Ok(format!("No matches for \"{query}\" in {}", root.display()))
                } else {
                    Ok(truncate_output(&matches.join("\n")))
                }
            }
            ("builtin-git", "git_status") => {
                let root = resolve_safe_workspace_root(server, workspace_root_override)?;
                let st = get_project_git_status(&root.to_string_lossy()).await;
                Ok(serde_json::to_string_pretty(&st)?)
            }
            ("builtin-git", "git_diff") => {
                let root = resolve_safe_workspace_root(server, workspace_root_override)?;
                let staged = args
                    .get("staged")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let mut git_args = vec![
                    "-C".to_string(),
                    root.to_string_lossy().to_string(),
                    "diff".to_string(),
                ];
                if staged {
                    git_args.push("--cached".to_string());
                }
                if let Some(p) = args.get("path").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                    git_args.push("--".to_string());
                    git_args.push(p.trim().to_string());
                }
                let spec = build_host_spawn_command("git", &git_args, None, None);
                let out = tokio::time::timeout(
                    Duration::from_secs(8),
                    tokio::process::Command::new(&spec.command)
                        .args(&spec.args)
                        .output(),
                )
                .await??;
                if !out.status.success() {
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    return Err(anyhow!("{}", stderr.lines().next().unwrap_or("Git command failed")));
                }
                let diff = String::from_utf8_lossy(&out.stdout);
                if diff.trim().is_empty() {
                    Ok("No differences found.".to_string())
                } else {
                    Ok(truncate_output(&diff))
                }
            }
            ("builtin-git", "git_log") => {
                let root = resolve_safe_workspace_root(server, workspace_root_override)?;
                let limit = args
                    .get("limit")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(10)
                    .clamp(1, 30);
                let git_args = vec![
                    "-C".to_string(),
                    root.to_string_lossy().to_string(),
                    "log".to_string(),
                    "--oneline".to_string(),
                    "-n".to_string(),
                    limit.to_string(),
                ];
                let spec = build_host_spawn_command("git", &git_args, None, None);
                let out = tokio::time::timeout(
                    Duration::from_secs(6),
                    tokio::process::Command::new(&spec.command)
                        .args(&spec.args)
                        .output(),
                )
                .await??;
                if !out.status.success() {
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    return Err(anyhow!("{}", stderr.lines().next().unwrap_or("Git command failed")));
                }
                Ok(truncate_output(&String::from_utf8_lossy(&out.stdout)))
            }
            _ => Err(anyhow!(
                "Unknown built-in MCP tool \"{tool_name}\" on server \"{}\"",
                server.id
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn imports_and_exports_mcp_json_and_lists_builtin_defaults() {
        let dir = tempdir().unwrap();
        let secrets = Arc::new(SecretStore::new(Some(dir.path().to_path_buf())));
        let activity = Arc::new(ActivityLogger::new());
        let mgr = McpManager::new(secrets, activity, Some(dir.path().to_path_buf()));

        let defaults = mgr.list_servers();
        assert_eq!(defaults.len(), 3);
        assert!(defaults.iter().any(|s| s.id == "builtin-web" && s.enabled));

        let imported = mgr
            .import_mcp_json(
                r#"{
                    "mcpServers": {
                        "fetch": { "command": "uvx", "args": ["mcp-server-fetch"] },
                        "remote-docs": { "url": "https://example.com/mcp" }
                    }
                }"#,
            )
            .unwrap();
        assert_eq!(imported.len(), 2);

        let exported = mgr.export_mcp_json().unwrap();
        assert!(exported.contains("mcp-server-fetch"));
        assert!(exported.contains("https://example.com/mcp"));
    }

    #[tokio::test]
    async fn http_mcp_initializes_session_and_reads_matching_sse_before_eof() {
        use axum::body::{Body, Bytes};
        use futures_util::{stream, StreamExt};
        use std::sync::atomic::{AtomicBool, Ordering};

        let initialized = Arc::new(AtomicBool::new(false));
        let app = Router::new().route("/mcp", post({
            let initialized = initialized.clone();
            move |headers: HeaderMap, Json(request): Json<Value>| {
                let initialized = initialized.clone();
                async move {
                    if request["method"] == "initialize" {
                        return ([("mcp-session-id", "test-session")], Json(json!({
                            "jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26"}
                        }))).into_response();
                    }
                    assert_eq!(headers["mcp-session-id"], "test-session");
                    assert_eq!(headers["mcp-protocol-version"], "2025-03-26");
                    if request["method"] == "notifications/initialized" {
                        initialized.store(true, Ordering::SeqCst);
                        return StatusCode::ACCEPTED.into_response();
                    }
                    assert!(initialized.load(Ordering::SeqCst));
                    let data = concat!(
                        "data: {\"jsonrpc\":\"2.0\",\"id\":9,\"result\":{}}\n\n",
                        "data: {\"jsonrpc\":\"2.0\",\"id\":2,\n",
                        "data: \"result\":{\"tools\":[]}}\n\n",
                    );
                    let chunks = stream::iter([Ok::<_, std::io::Error>(Bytes::from_static(data.as_bytes()))])
                        .chain(stream::pending());
                    ([("content-type", "text/event-stream")], Body::from_stream(chunks)).into_response()
                }
            }
        }));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut server = builtin_mcp_servers().remove(0);
        server.url = Some(format!("http://{}/mcp", listener.local_addr().unwrap()));
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let result = tokio::time::timeout(Duration::from_secs(3),
            mcp_http_rpc(&reqwest::Client::new(), &server, None, "tools/list", json!({})),
        ).await.unwrap().unwrap();
        assert_eq!(result, json!({"tools":[]}));
        task.abort();
    }

    #[test]
    fn parses_duckduckgo_results_and_cleans_html() {
        let html = r#"
            <div class="result">
                <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Follama.com%2Flibrary">Ollama <b>Library</b></a>
                <a class="result__snippet">Run open-weight LLMs locally.</a>
            </div>
        "#;
        let items = parse_duckduckgo_html(html, 5);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].0, "Ollama Library");
        assert_eq!(items[0].1, "https://ollama.com/library");
        assert_eq!(items[0].2, "Run open-weight LLMs locally.");
    }

    #[tokio::test]
    async fn builtin_filesystem_reads_and_blocks_escape() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("hello.txt"), "line one\nline two\n").unwrap();
        let secrets = Arc::new(SecretStore::new(Some(dir.path().to_path_buf())));
        let activity = Arc::new(ActivityLogger::new());
        let mgr = McpManager::new(secrets, activity, Some(dir.path().to_path_buf()));
        let fs_srv = mgr
            .list_servers()
            .into_iter()
            .find(|s| s.id == "builtin-filesystem")
            .unwrap();
        let client = reqwest::Client::new();

        let text = mgr
            .call_tool(
                &client,
                &fs_srv,
                "read_file",
                json!({ "path": "hello.txt" }),
                Some(&dir.path().to_string_lossy()),
            )
            .await
            .unwrap();
        assert!(text.contains("1: line one"));

        let escaped = mgr
            .call_tool(
                &client,
                &fs_srv,
                "read_file",
                json!({ "path": "../../../etc/passwd" }),
                Some(&dir.path().to_string_lossy()),
            )
            .await;
        assert!(escaped.is_err());
    }
}
