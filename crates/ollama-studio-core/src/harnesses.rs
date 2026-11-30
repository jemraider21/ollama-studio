use crate::env::{build_host_spawn_command, is_running_in_flatpak, resolve_xdg_paths};
use crate::types::{
    GitChangedFile, HarnessDefinition, HarnessHealthInfo, HarnessLaunchContext,
    HarnessLaunchPreview, HarnessLaunchSpec, ProjectConfigPreview, ProjectGitStatus,
    ProjectWorkspace, PtySessionInfo, PtyStreamEvent, SaveCustomHarnessInput,
    SaveProjectWorkspaceInput, WorkspaceFileEntry,
};
use anyhow::{anyhow, Result};
use chrono::Utc;
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::broadcast;
use uuid::Uuid;

// ─── Agent Terminal Activity Status Classifier ──────────────────────────────

pub fn has_standalone_bell(raw: &str) -> bool {
    static OSC_RE: OnceLock<Regex> = OnceLock::new();
    let re = OSC_RE.get_or_init(|| Regex::new(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)").unwrap());
    let without_osc = re.replace_all(raw, "");
    without_osc.contains('\x07')
}

pub fn strip_ansi_codes(raw: &str) -> String {
    static OSC_RE: OnceLock<Regex> = OnceLock::new();
    static ANSI_RE: OnceLock<Regex> = OnceLock::new();
    let osc = OSC_RE.get_or_init(|| Regex::new(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)").unwrap());
    let ansi = ANSI_RE.get_or_init(|| Regex::new(r"\x1b(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])").unwrap());
    let s = osc.replace_all(raw, "");
    let s = ansi.replace_all(&s, "");
    s.replace('\r', "\n")
}

pub fn classify_quiet_agent_status(recent_raw: &str, saw_bell: bool) -> (&'static str, &'static str) {
    if saw_bell {
        return ("needs-attention", "Terminal bell alert");
    }
    let clean = strip_ansi_codes(recent_raw);
    let lines: Vec<&str> = clean
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let tail = if lines.len() > 8 {
        lines[lines.len() - 8..].join("\n")
    } else {
        lines.join("\n")
    };

    static RULES: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    let rules = RULES.get_or_init(|| {
        vec![
            (
                Regex::new(r"\[[yY]/[nN]\]|\([yY]/[nN]\)").unwrap(),
                "Waiting for yes/no confirmation",
            ),
            (
                Regex::new(r"(?i)\b(?:allow|approve|permission|confirm|accept|reject|deny)\b[^.\n]{0,40}\?").unwrap(),
                "Waiting for tool approval",
            ),
            (
                Regex::new(r"(?i)\b(?:allow once|allow always|approve tool|run command|apply patch|permission required)\b").unwrap(),
                "Waiting for permission",
            ),
            (
                Regex::new(r"(?i)\b(?:press enter|press any key|continue\?|proceed\?|password:|passphrase)\b").unwrap(),
                "Waiting for user input",
            ),
            (
                Regex::new(r"(?i)\b(?:select an option|choose an option|which option)\b").unwrap(),
                "Waiting for selection",
            ),
        ]
    });

    for (re, reason) in rules {
        if re.is_match(&tail) {
            return ("needs-attention", reason);
        }
    }
    ("idle", "Ready")
}

// ─── Project Workspace Store ────────────────────────────────────────────────

pub struct ProjectStore {
    config_dir: PathBuf,
    file_path: PathBuf,
}

impl ProjectStore {
    pub fn new(config_dir: Option<PathBuf>) -> Self {
        let dir = config_dir.unwrap_or_else(|| PathBuf::from(resolve_xdg_paths().config_dir));
        Self {
            file_path: dir.join("projects.json"),
            config_dir: dir,
        }
    }

    fn write_all(&self, projects: &[ProjectWorkspace]) -> Result<()> {
        fs::create_dir_all(&self.config_dir)?;
        fs::write(&self.file_path, serde_json::to_string_pretty(projects)?)?;
        Ok(())
    }

    pub fn list_projects(&self) -> Vec<ProjectWorkspace> {
        let mut items: Vec<ProjectWorkspace> = fs::read_to_string(&self.file_path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        items
    }

    pub fn get_project(&self, project_id: &str) -> Option<ProjectWorkspace> {
        self.list_projects()
            .into_iter()
            .find(|p| p.id == project_id)
    }

    pub fn save_project(&self, input: SaveProjectWorkspaceInput) -> Result<ProjectWorkspace> {
        let mut projects = self.list_projects();
        let now = Utc::now().to_rfc3339();
        let id = input
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let existing = projects.iter().find(|p| p.id == id).cloned();

        let root_path = input.root_path.trim().to_string();
        let fallback_name = Path::new(&root_path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled Project")
            .to_string();
        let name = if input.name.trim().is_empty() {
            fallback_name
        } else {
            input.name.trim().to_string()
        };

        let saved = ProjectWorkspace {
            id: id.clone(),
            name,
            kind: input.kind,
            root_path,
            default_harness_id: input
                .default_harness_id
                .or_else(|| existing.as_ref().map(|e| e.default_harness_id.clone()))
                .unwrap_or_else(|| "opencode".to_string()),
            default_provider_id: match input.default_provider_id {
                Some(v) => v,
                None => existing.as_ref().and_then(|e| e.default_provider_id.clone()),
            },
            default_model_id: match input.default_model_id {
                Some(v) => v,
                None => existing.as_ref().and_then(|e| e.default_model_id.clone()),
            },
            config_mode: input
                .config_mode
                .or_else(|| existing.as_ref().map(|e| e.config_mode.clone()))
                .unwrap_or_else(|| "ephemeral".to_string()),
            model_tuning: input
                .model_tuning
                .or_else(|| existing.as_ref().and_then(|e| e.model_tuning.clone())),
            extra_env: input
                .extra_env
                .or_else(|| existing.as_ref().and_then(|e| e.extra_env.clone())),
            created_at: existing
                .as_ref()
                .map(|e| e.created_at.clone())
                .unwrap_or_else(|| now.clone()),
            updated_at: now,
        };

        if let Some(pos) = projects.iter().position(|p| p.id == id) {
            projects[pos] = saved.clone();
        } else {
            projects.insert(0, saved.clone());
        }
        self.write_all(&projects)?;
        Ok(saved)
    }

    pub fn delete_project(&self, project_id: &str) -> Result<()> {
        let remaining: Vec<ProjectWorkspace> = self
            .list_projects()
            .into_iter()
            .filter(|p| p.id != project_id)
            .collect();
        self.write_all(&remaining)
    }
}

// ─── Workspace Inspector (Git + File Listing) ───────────────────────────────

pub async fn get_project_git_status(root_path: &str) -> ProjectGitStatus {
    if !Path::new(root_path).exists() {
        return ProjectGitStatus {
            is_git_repo: false,
            branch: None,
            dirty_count: 0,
            changed_files: Vec::new(),
        };
    }
    let args = vec![
        "-C".to_string(),
        root_path.to_string(),
        "status".to_string(),
        "--porcelain=v1".to_string(),
        "--branch".to_string(),
    ];
    let spec = build_host_spawn_command("git", &args, Some(root_path), None);
    let fut = tokio::process::Command::new(&spec.command)
        .args(&spec.args)
        .output();
    let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(3), fut).await else {
        return ProjectGitStatus {
            is_git_repo: false,
            branch: None,
            dirty_count: 0,
            changed_files: Vec::new(),
        };
    };
    if !out.status.success() {
        return ProjectGitStatus {
            is_git_repo: false,
            branch: None,
            dirty_count: 0,
            changed_files: Vec::new(),
        };
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let mut branch = None;
    let mut changed = Vec::new();
    for line in stdout.lines().filter(|l| !l.is_empty()) {
        if let Some(rest) = line.strip_prefix("## ") {
            let head = rest.trim().split("...").next().unwrap_or(rest.trim());
            branch = Some(
                head.strip_prefix("No commits yet on ")
                    .unwrap_or(head)
                    .to_string(),
            );
        } else if line.len() >= 4 {
            let status = line[..2].trim();
            let path = line[3..].trim().to_string();
            changed.push(GitChangedFile {
                status: if status.is_empty() {
                    "M".to_string()
                } else {
                    status.to_string()
                },
                path,
            });
        }
    }
    let dirty_count = changed.len();
    changed.truncate(50);
    ProjectGitStatus {
        is_git_repo: true,
        branch,
        dirty_count,
        changed_files: changed,
    }
}

pub fn list_project_files(root_path: &str, relative_subdir: Option<&str>) -> Result<Vec<WorkspaceFileEntry>> {
    let ignored: HashSet<&str> = [
        ".git",
        "node_modules",
        "dist",
        "out",
        ".next",
        "__pycache__",
        ".venv",
        "venv",
        "target",
        ".flatpak-builder",
        "build-flatpak",
    ]
    .into_iter()
    .collect();

    let abs_root = fs::canonicalize(root_path).unwrap_or_else(|_| PathBuf::from(root_path));
    let sub = relative_subdir.unwrap_or("").trim();
    let candidate = if sub.is_empty() {
        abs_root.clone()
    } else {
        abs_root.join(sub)
    };
    let abs_target = fs::canonicalize(&candidate).unwrap_or(candidate);

    if abs_target != abs_root && !abs_target.starts_with(&abs_root) {
        return Err(anyhow!(
            "Requested path is outside the project root directory"
        ));
    }
    if !abs_target.exists() {
        return Ok(Vec::new());
    }

    let mut entries = Vec::new();
    if let Ok(rd) = fs::read_dir(&abs_target) {
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if ignored.contains(name.as_str()) {
                continue;
            }
            let full = entry.path();
            let rel = full
                .strip_prefix(&abs_root)
                .unwrap_or(&full)
                .to_string_lossy()
                .to_string();
            let is_dir = full.is_dir();
            let size_bytes = if is_dir {
                None
            } else {
                fs::metadata(&full).ok().map(|m| m.len())
            };
            entries.push(WorkspaceFileEntry {
                name,
                path: full.to_string_lossy().to_string(),
                relative_path: rel,
                is_directory: is_dir,
                size_bytes,
            });
        }
    }

    entries.sort_by(|a, b| {
        b.is_directory
            .cmp(&a.is_directory)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries.truncate(200);
    Ok(entries)
}

// ─── Harness Registry & Launch Spec ─────────────────────────────────────────

pub fn builtin_harnesses() -> Vec<HarnessDefinition> {
    vec![
        HarnessDefinition {
            id: "opencode".to_string(),
            name: "OpenCode".to_string(),
            description: "Coding-first terminal AI agent harness for inspecting repositories, editing codebases, and running tests.".to_string(),
            built_in: true,
            modes: vec!["pty".into(), "structured".into()],
            binary: "opencode".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "curl -fsSL https://opencode.ai/install | bash   # or: ollama launch opencode".to_string(),
            args_template: vec![],
            env_template: HashMap::from([
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
                ("OPENCODE_MODEL".into(), "{{model}}".into()),
            ]),
            supports_project_config_sync: true,
            project_config_file: Some("opencode.json".into()),
            ollama_launch_name: Some("opencode".into()),
        },
        HarnessDefinition {
            id: "hermes".to_string(),
            name: "Hermes Agent".to_string(),
            description: "Nous Research persistent, self-improving autonomous agent harness with skills, memory, and local Ollama support.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "hermes".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "pip install hermes-agent   # or: ollama launch hermes".to_string(),
            args_template: vec![],
            env_template: HashMap::from([
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_BASE".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
                ("HERMES_INFERENCE_PROVIDER".into(), "{{hermesProvider}}".into()),
                ("LLM_MODEL".into(), "{{model}}".into()),
                ("HERMES_MODEL".into(), "{{model}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: Some("hermes".into()),
        },
        HarnessDefinition {
            id: "claude-code".to_string(),
            name: "Claude Code".to_string(),
            description: "Agentic coding CLI supporting Anthropic Cloud API and Ollama Anthropic-compatible endpoints.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "claude".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "npm install -g @anthropic-ai/claude-code   # or: ollama launch claude".to_string(),
            args_template: vec!["--model".into(), "{{model}}".into()],
            env_template: HashMap::from([
                ("ANTHROPIC_BASE_URL".into(), "{{anthropicBaseUrl}}".into()),
                ("ANTHROPIC_API_KEY".into(), "{{apiKey}}".into()),
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: Some("claude".into()),
        },
        HarnessDefinition {
            id: "codex".to_string(),
            name: "Codex CLI".to_string(),
            description: "OpenAI terminal coding agent supporting OpenAI Cloud and local Ollama OpenAI-compatible models.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "codex".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "npm install -g @openai/codex   # or: ollama launch codex".to_string(),
            args_template: vec!["--model".into(), "{{model}}".into()],
            env_template: HashMap::from([
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
                ("CODEX_MODEL".into(), "{{model}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: Some("codex".into()),
        },
        HarnessDefinition {
            id: "openclaw".to_string(),
            name: "OpenClaw".to_string(),
            description: "Autonomous open-source personal & developer agent with tool use, skills, and Ollama integration.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "openclaw".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "npm install -g openclaw   # or: ollama launch openclaw".to_string(),
            args_template: vec![],
            env_template: HashMap::from([
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
                ("OPENCLAW_MODEL".into(), "{{model}}".into()),
                ("OPENCLAW_PROVIDER".into(), "{{genericProvider}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: Some("openclaw".into()),
        },
        HarnessDefinition {
            id: "dsh".to_string(),
            name: "DeepSeek Harness (dsh)".to_string(),
            description: "DeepSeek agentic coding shell harness built for reasoning and coding models over local Ollama or cloud APIs.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "dsh".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "pip install deepseek-harness   # or: ollama launch dsh".to_string(),
            args_template: vec!["--model".into(), "{{model}}".into()],
            env_template: HashMap::from([
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
                ("DEEPSEEK_BASE_URL".into(), "{{baseUrl}}".into()),
                ("DEEPSEEK_API_KEY".into(), "{{apiKey}}".into()),
                ("DSH_MODEL".into(), "{{model}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: Some("dsh".into()),
        },
        HarnessDefinition {
            id: "droid".to_string(),
            name: "Factory Droid".to_string(),
            description: "Factory CLI coding agent supporting local Ollama endpoints and frontier cloud providers.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "droid".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "curl -fsSL https://app.factory.ai/cli | sh   # or: ollama launch droid".to_string(),
            args_template: vec!["--model".into(), "{{model}}".into()],
            env_template: HashMap::from([
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
                ("ANTHROPIC_BASE_URL".into(), "{{anthropicBaseUrl}}".into()),
                ("ANTHROPIC_API_KEY".into(), "{{apiKey}}".into()),
                ("DROID_MODEL".into(), "{{model}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: Some("droid".into()),
        },
        HarnessDefinition {
            id: "pi".to_string(),
            name: "Pi / Oh My Pi".to_string(),
            description: "Minimal, extensible terminal coding agent supporting both `pi` and `omp` binaries with local Ollama.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "pi".to_string(),
            alternate_binaries: vec!["omp".into()],
            detect_args: vec!["--version".into()],
            install_hint: "npm install -g @mariozechner/pi-coding-agent   # or: ollama launch pi".to_string(),
            args_template: vec![
                "--provider".into(),
                "{{genericProvider}}".into(),
                "--model".into(),
                "{{model}}".into(),
            ],
            env_template: HashMap::from([
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
                ("ANTHROPIC_BASE_URL".into(), "{{anthropicBaseUrl}}".into()),
                ("ANTHROPIC_API_KEY".into(), "{{apiKey}}".into()),
                ("PI_PROVIDER".into(), "{{genericProvider}}".into()),
                ("PI_MODEL".into(), "{{model}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: Some("pi".into()),
        },
        HarnessDefinition {
            id: "cline".to_string(),
            name: "Cline CLI".to_string(),
            description: "Autonomous coding agent CLI with file editing, terminal execution, and local Ollama support.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "cline".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "npm install -g cline   # or: ollama launch cline".to_string(),
            args_template: vec!["--model".into(), "{{model}}".into()],
            env_template: HashMap::from([
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OLLAMA_BASE_URL".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
                ("CLINE_PROVIDER".into(), "{{genericProvider}}".into()),
                ("CLINE_MODEL".into(), "{{model}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: Some("cline".into()),
        },
        HarnessDefinition {
            id: "goose".to_string(),
            name: "Goose".to_string(),
            description: "Block's open-source local AI developer agent with native MCP extensions and Ollama support.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "goose".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "curl -fsSL https://github.com/block/goose/releases/download/stable/download_cli.sh | bash".to_string(),
            args_template: vec!["session".into()],
            env_template: HashMap::from([
                ("GOOSE_PROVIDER".into(), "{{gooseProvider}}".into()),
                ("GOOSE_MODEL".into(), "{{model}}".into()),
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_HOST".into(), "{{baseUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: None,
        },
        HarnessDefinition {
            id: "aider".to_string(),
            name: "Aider".to_string(),
            description: "Git-aware terminal AI pair programmer supporting local Ollama and Cloud AI models.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "aider".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "pipx install aider-chat".to_string(),
            args_template: vec!["--model".into(), "{{aiderModel}}".into()],
            env_template: HashMap::from([
                ("OLLAMA_API_BASE".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_API_BASE".into(), "{{baseUrl}}".into()),
                ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: None,
        },
        HarnessDefinition {
            id: "shell".to_string(),
            name: "Project Shell (bash)".to_string(),
            description: "Interactive Linux shell pre-configured with OLLAMA_HOST, OPENAI_BASE_URL, and your selected model env vars.".to_string(),
            built_in: true,
            modes: vec!["pty".into()],
            binary: "bash".to_string(),
            alternate_binaries: vec![],
            detect_args: vec!["--version".into()],
            install_hint: "Pre-installed on Linux".to_string(),
            args_template: vec!["-l".into()],
            env_template: HashMap::from([
                ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                ("OLLAMA_STUDIO_MODEL".into(), "{{model}}".into()),
                ("OLLAMA_STUDIO_PROVIDER".into(), "{{providerName}}".into()),
            ]),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: None,
        },
    ]
}

fn interpolate(template: &str, vars: &HashMap<String, String>) -> String {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}").unwrap());
    re.replace_all(template, |caps: &regex::Captures<'_>| {
        vars.get(&caps[1]).cloned().unwrap_or_default()
    })
    .to_string()
}

pub fn build_opencode_config_object(ctx: &HarnessLaunchContext, existing_raw: Option<&str>) -> Value {
    let mut base_obj: serde_json::Map<String, Value> = existing_raw
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_else(|| {
            let mut m = serde_json::Map::new();
            m.insert(
                "$schema".to_string(),
                json!("https://opencode.ai/config.json"),
            );
            m
        });

    let is_ollama = ctx.provider_type == "ollama-host";
    let provider_key = if is_ollama {
        "ollama".to_string()
    } else {
        ctx.provider_id.clone()
    };

    let mut providers = base_obj
        .get("provider")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let mut entry = providers
        .get(&provider_key)
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let mut options = entry
        .get("options")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let mut models = entry
        .get("models")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    let ctx_limit = ctx.model_tuning.as_ref().map(|t| t.num_ctx).unwrap_or(32768);
    let out_limit = (ctx_limit / 4).clamp(4096, 16384);

    options.insert("baseURL".to_string(), json!(ctx.base_url));
    models.insert(
        ctx.model_id.clone(),
        json!({
            "name": ctx.model_id,
            "limit": { "context": ctx_limit, "output": out_limit }
        }),
    );

    entry.insert("npm".to_string(), json!("@ai-sdk/openai-compatible"));
    entry.insert("name".to_string(), json!(ctx.provider_name));
    entry.insert("options".to_string(), Value::Object(options));
    entry.insert("models".to_string(), Value::Object(models));
    providers.insert(provider_key.clone(), Value::Object(entry));

    base_obj.insert(
        "model".to_string(),
        json!(format!("{provider_key}/{}", ctx.model_id)),
    );
    base_obj.insert("provider".to_string(), Value::Object(providers));

    if let Some(ref mcp_map) = ctx.mcp_skills.opencode_mcp_map {
        if !mcp_map.is_empty() {
            let mut merged_mcp = base_obj
                .get("mcp")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            let mut servers = merged_mcp.remove("servers")
                .and_then(|value| value.as_object().cloned()).unwrap_or_default();
            servers.extend(mcp_map.clone());
            merged_mcp.insert("servers".into(), Value::Object(servers));
            base_obj.insert("mcp".to_string(), Value::Object(merged_mcp));
        }
    }

    if let Some(ref skills_file) = ctx.mcp_skills.skills_file_path {
        let mut instructions = base_obj
            .get("instructions")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let entry = json!(skills_file);
        if !instructions.contains(&entry) {
            instructions.push(entry);
        }
        base_obj.insert("instructions".to_string(), Value::Array(instructions));
    }

    Value::Object(base_obj)
}

pub fn build_harness_launch_spec(
    harness: &HarnessDefinition,
    ctx: &HarnessLaunchContext,
) -> HarnessLaunchSpec {
    let is_ollama = ctx.provider_type == "ollama-host";
    let effective_key = ctx
        .api_key
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| if is_ollama { "ollama".to_string() } else { String::new() });
    let aider_model = if is_ollama {
        format!("ollama_chat/{}", ctx.model_id)
    } else if ctx.provider_type == "anthropic" {
        format!("anthropic/{}", ctx.model_id)
    } else if ctx.provider_type == "google-gemini" {
        format!("gemini/{}", ctx.model_id)
    } else {
        format!("openai/{}", ctx.model_id)
    };
    let anthropic_base_url = if is_ollama {
        ctx.ollama_url.clone()
    } else if ctx.provider_type == "anthropic" {
        ctx.base_url.trim_end_matches("/v1").to_string()
    } else {
        ctx.base_url.clone()
    };
    let hermes_provider = if is_ollama || ctx.provider_type == "openai-compatible" {
        "custom"
    } else if ctx.provider_type == "anthropic" {
        "anthropic"
    } else if ctx.provider_type == "openrouter" {
        "openrouter"
    } else {
        "openai"
    };
    let generic_provider = if is_ollama {
        "ollama"
    } else if ctx.provider_type == "anthropic" {
        "anthropic"
    } else if ctx.provider_type == "google-gemini" {
        "google"
    } else if ctx.provider_type == "openrouter" {
        "openrouter"
    } else {
        "openai"
    };
    let goose_provider = if is_ollama {
        "ollama"
    } else if ctx.provider_type == "anthropic" {
        "anthropic"
    } else if ctx.provider_type == "google-gemini" {
        "google"
    } else if ctx.provider_type == "openrouter" {
        "openrouter"
    } else {
        "openai"
    };

    // Optional direct `ollama launch <tool> --model <tag>` passthrough mode
    if ctx.launch_mode.as_deref() == Some("ollama-launch") && is_ollama {
        if let Some(ref launch_tool) = harness.ollama_launch_name {
            let mut args = vec!["launch".to_string(), launch_tool.clone()];
            if !ctx.model_id.trim().is_empty() {
                args.push("--model".to_string());
                args.push(ctx.model_id.clone());
            }
            let mut env = HashMap::new();
            env.insert("OLLAMA_HOST".into(), ctx.ollama_url.clone());
            env.insert("OLLAMA_STUDIO_MODEL".into(), ctx.model_id.clone());
            env.insert("OLLAMA_STUDIO_PROVIDER".into(), ctx.provider_name.clone());
            if let Some(ref tuning) = ctx.model_tuning {
                if tuning.num_ctx > 0 {
                    let s = tuning.num_ctx.to_string();
                    env.insert("OLLAMA_CONTEXT_LENGTH".into(), s.clone());
                    env.insert("OLLAMA_NUM_CTX".into(), s);
                }
            }
            if let Some(ref mcp_path) = ctx.mcp_skills.mcp_config_path {
                env.insert("OLLAMA_STUDIO_MCP_CONFIG".into(), mcp_path.clone());
            }
            if let Some(ref bridge_url) = ctx.mcp_skills.mcp_bridge_url {
                env.insert("OLLAMA_STUDIO_MCP_BRIDGE_URL".into(), bridge_url.clone());
            }
            if let Some(ref skills_file) = ctx.mcp_skills.skills_file_path {
                env.insert("OLLAMA_STUDIO_SKILLS_FILE".into(), skills_file.clone());
            }
            if let Some(ref skills_dir) = ctx.mcp_skills.skills_dir_path {
                env.insert("OLLAMA_STUDIO_SKILLS_DIR".into(), skills_dir.clone());
            }
            if let Some(ref extra) = ctx.extra_env {
                for (k, v) in extra {
                    if !k.trim().is_empty() {
                        env.insert(k.trim().to_string(), v.clone());
                    }
                }
            }
            return HarnessLaunchSpec {
                command: "ollama".to_string(),
                args,
                env,
                cwd: ctx.project_dir.clone(),
            };
        }
    }

    let vars: HashMap<String, String> = HashMap::from([
        ("model".into(), ctx.model_id.clone()),
        ("aiderModel".into(), aider_model),
        ("hermesProvider".into(), hermes_provider.into()),
        ("genericProvider".into(), generic_provider.into()),
        ("gooseProvider".into(), goose_provider.into()),
        ("baseUrl".into(), ctx.base_url.clone()),
        ("ollamaUrl".into(), ctx.ollama_url.clone()),
        ("anthropicBaseUrl".into(), anthropic_base_url),
        ("apiKey".into(), effective_key),
        ("projectDir".into(), ctx.project_dir.clone()),
        ("providerName".into(), ctx.provider_name.clone()),
        ("providerId".into(), ctx.provider_id.clone()),
        (
            "mcpConfigPath".into(),
            ctx.mcp_skills.mcp_config_path.clone().unwrap_or_default(),
        ),
        (
            "skillsFile".into(),
            ctx.mcp_skills.skills_file_path.clone().unwrap_or_default(),
        ),
        (
            "skillsDir".into(),
            ctx.mcp_skills.skills_dir_path.clone().unwrap_or_default(),
        ),
    ]);

    let mut args: Vec<String> = harness
        .args_template
        .iter()
        .map(|a| interpolate(a, &vars))
        .filter(|a| !a.is_empty())
        .collect();

    let mut env = HashMap::new();
    for (k, vt) in &harness.env_template {
        let resolved = interpolate(vt, &vars);
        if !resolved.is_empty() {
            env.insert(k.clone(), resolved);
        }
    }
    env.insert("OLLAMA_STUDIO_MODEL".into(), ctx.model_id.clone());
    env.insert("OLLAMA_STUDIO_PROVIDER".into(), ctx.provider_name.clone());

    if let Some(ref tuning) = ctx.model_tuning {
        if tuning.num_ctx > 0 {
            let s = tuning.num_ctx.to_string();
            env.insert("OLLAMA_CONTEXT_LENGTH".into(), s.clone());
            env.insert("OLLAMA_NUM_CTX".into(), s);
        }
    }

    if harness.id == "opencode" && !ctx.model_id.trim().is_empty() {
        if args.is_empty() {
            args.push("--standalone".to_string());
        }
        let cfg_obj = build_opencode_config_object(ctx, None);
        if let Ok(s) = serde_json::to_string(&cfg_obj) {
            env.insert("OPENCODE_CONFIG_CONTENT".into(), s);
        }
    }

    if harness.id == "hermes" {
        if hermes_provider == "custom" {
            env.insert("CUSTOM_BASE_URL".into(), ctx.base_url.clone());
        }
        // Never displace an existing administrator-managed scope.
        if std::env::var_os("HERMES_MANAGED_DIR").is_none()
            && !Path::new("/etc/hermes").exists()
            && !crate::env::is_running_in_flatpak()
        {
            if let Some(dir) = ctx.mcp_skills.mcp_config_path.as_deref().and_then(|p| Path::new(p).parent()) {
                env.insert("HERMES_MANAGED_DIR".into(), dir.to_string_lossy().into_owned());
            }
        }
        if let Some(prompt) = &ctx.mcp_skills.skills_prompt {
            env.insert("HERMES_EPHEMERAL_SYSTEM_PROMPT".into(), prompt.clone());
        }
    }

    if harness.id == "hermes" && !ctx.model_id.trim().is_empty() && args.is_empty() {
        args.extend([
            "chat".to_string(),
            "--provider".to_string(),
            hermes_provider.to_string(),
            "--model".to_string(),
            ctx.model_id.clone(),
        ]);
    }

    if harness.id == "claude-code" {
        if let Some(ref mcp_path) = ctx.mcp_skills.mcp_config_path {
            if !args.iter().any(|a| a == "--mcp-config") {
                args.push("--mcp-config".to_string());
                args.push(mcp_path.clone());
            }
        }
        if let Some(ref skills_prompt) = ctx.mcp_skills.skills_prompt {
            if !skills_prompt.trim().is_empty()
                && !args.iter().any(|a| a == "--append-system-prompt")
            {
                args.push("--append-system-prompt".to_string());
                args.push(skills_prompt.clone());
            }
        }
    }

    if harness.id == "codex" && is_ollama {
        args.extend([
            "-c".to_string(),
            "model_provider=\"studio_ollama\"".to_string(),
            "-c".to_string(),
            "model_providers.studio_ollama.name=\"Ollama Studio\"".to_string(),
            "-c".to_string(),
            format!("model_providers.studio_ollama.base_url={}", json!(ctx.base_url)),
        ]);
    }

    if harness.id == "aider" {
        if let Some(ref skills_file) = ctx.mcp_skills.skills_file_path {
            args.push("--read".to_string());
            args.push(skills_file.clone());
        }
    }

    if let Some(ref mcp_path) = ctx.mcp_skills.mcp_config_path {
        env.insert("OLLAMA_STUDIO_MCP_CONFIG".into(), mcp_path.clone());
    }
    if let Some(ref bridge_url) = ctx.mcp_skills.mcp_bridge_url {
        env.insert("OLLAMA_STUDIO_MCP_BRIDGE_URL".into(), bridge_url.clone());
    }
    if let Some(ref skills_file) = ctx.mcp_skills.skills_file_path {
        env.insert("OLLAMA_STUDIO_SKILLS_FILE".into(), skills_file.clone());
    }
    if let Some(ref skills_dir) = ctx.mcp_skills.skills_dir_path {
        env.insert("OLLAMA_STUDIO_SKILLS_DIR".into(), skills_dir.clone());
    }

    if ctx.provider_type == "anthropic" {
        if let Some(ref key) = ctx.api_key {
            env.insert("ANTHROPIC_API_KEY".into(), key.clone());
        }
    } else if ctx.provider_type == "google-gemini" {
        if let Some(ref key) = ctx.api_key {
            env.insert("GEMINI_API_KEY".into(), key.clone());
        }
    }

    if let Some(ref extra) = ctx.extra_env {
        for (k, v) in extra {
            if !k.trim().is_empty() {
                env.insert(k.trim().to_string(), v.clone());
            }
        }
    }

    HarnessLaunchSpec {
        command: harness.binary.clone(),
        args,
        env,
        cwd: ctx.project_dir.clone(),
    }
}

pub fn mask_launch_env(env: &HashMap<String, String>) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for (k, v) in env {
        let ku = k.to_ascii_uppercase();
        let sensitive = ku.contains("KEY")
            || ku.contains("TOKEN")
            || ku.contains("SECRET")
            || ku.contains("PASSWORD");
        if k == "OPENCODE_CONFIG_CONTENT" {
            // Nested server environment variables and HTTP headers may contain credentials.
            out.insert(k.clone(), "[generated OpenCode configuration]".into());
        } else if sensitive && v != "ollama" && v.len() > 6 {
            let prefix: String = v.chars().take(4).collect();
            let suffix: String = v.chars().rev().take(3).collect::<String>().chars().rev().collect();
            out.insert(k.clone(), format!("{prefix}••••{suffix}"));
        } else {
            out.insert(k.clone(), v.clone());
        }
    }
    out
}

pub async fn resolve_host_binary_path(binary: &str) -> Option<String> {
    let clean: String = binary
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '/' | '@' | '+' | '-'))
        .collect();
    if clean.is_empty() {
        return None;
    }

    let script = format!(
        "export PATH=\"$HOME/.opencode/bin:$HOME/.local/bin:$HOME/.bun/bin:$HOME/.cargo/bin:$HOME/go/bin:$PATH\"; command -v \"{clean}\""
    );
    let args = vec!["-lc".to_string(), script];
    let spec = build_host_spawn_command("bash", &args, None, None);
    let fut = tokio::process::Command::new(&spec.command)
        .args(&spec.args)
        .output();
    if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(3), fut).await {
        if out.status.success() {
            if let Some(found) = String::from_utf8_lossy(&out.stdout)
                .lines()
                .next()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                return Some(found.to_string());
            }
        }
    }
    None
}

pub struct HarnessRegistry {
    config_dir: PathBuf,
    custom_path: PathBuf,
}

impl HarnessRegistry {
    pub fn new(config_dir: Option<PathBuf>) -> Self {
        let dir = config_dir.unwrap_or_else(|| PathBuf::from(resolve_xdg_paths().config_dir));
        Self {
            custom_path: dir.join("harnesses.json"),
            config_dir: dir,
        }
    }

    fn read_custom(&self) -> Vec<HarnessDefinition> {
        fs::read_to_string(&self.custom_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<HarnessDefinition>>(&raw).ok())
            .map(|list| {
                list.into_iter()
                    .map(|mut h| {
                        h.built_in = false;
                        h
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    fn write_custom(&self, items: &[HarnessDefinition]) -> Result<()> {
        fs::create_dir_all(&self.config_dir)?;
        fs::write(&self.custom_path, serde_json::to_string_pretty(items)?)?;
        Ok(())
    }

    pub fn list_harnesses(&self) -> Vec<HarnessDefinition> {
        let mut all = builtin_harnesses();
        all.extend(self.read_custom());
        all
    }

    pub fn get_harness(&self, harness_id: &str) -> Option<HarnessDefinition> {
        self.list_harnesses()
            .into_iter()
            .find(|h| h.id == harness_id)
    }

    pub fn save_custom_harness(&self, input: SaveCustomHarnessInput) -> Result<HarnessDefinition> {
        let mut customs = self.read_custom();
        let id = input
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| format!("custom-{}", &Uuid::new_v4().to_string()[..8]));

        if builtin_harnesses().iter().any(|b| b.id == id) {
            return Err(anyhow!("Cannot overwrite a built-in harness adapter."));
        }

        let bin = input.binary.trim().to_string();
        let saved = HarnessDefinition {
            id: id.clone(),
            name: if input.name.trim().is_empty() {
                "Custom Harness".to_string()
            } else {
                input.name.trim().to_string()
            },
            description: input
                .description
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("User-defined CLI agent harness")
                .to_string(),
            built_in: false,
            modes: vec!["pty".into()],
            binary: bin.clone(),
            alternate_binaries: vec![],
            detect_args: input
                .detect_args
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| vec!["--version".into()]),
            install_hint: input
                .install_hint
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| format!("Ensure \"{bin}\" is on your host PATH.")),
            args_template: input.args_template.unwrap_or_default(),
            env_template: input.env_template.unwrap_or_else(|| {
                HashMap::from([
                    ("OLLAMA_HOST".into(), "{{ollamaUrl}}".into()),
                    ("OPENAI_BASE_URL".into(), "{{baseUrl}}".into()),
                    ("OPENAI_API_KEY".into(), "{{apiKey}}".into()),
                ])
            }),
            supports_project_config_sync: false,
            project_config_file: None,
            ollama_launch_name: None,
        };

        if let Some(pos) = customs.iter().position(|c| c.id == id) {
            customs[pos] = saved.clone();
        } else {
            customs.push(saved.clone());
        }
        self.write_custom(&customs)?;
        Ok(saved)
    }

    pub fn delete_custom_harness(&self, harness_id: &str) -> Result<()> {
        if builtin_harnesses().iter().any(|b| b.id == harness_id) {
            return Err(anyhow!("Built-in harnesses cannot be deleted."));
        }
        let remaining: Vec<HarnessDefinition> = self
            .read_custom()
            .into_iter()
            .filter(|c| c.id != harness_id)
            .collect();
        self.write_custom(&remaining)
    }

    pub fn build_preview(
        &self,
        harness_id: &str,
        ctx: &HarnessLaunchContext,
    ) -> Result<HarnessLaunchPreview> {
        let harness = self
            .get_harness(harness_id)
            .ok_or_else(|| anyhow!("Unknown harness \"{harness_id}\""))?;
        let spec = build_harness_launch_spec(&harness, ctx);
        Ok(HarnessLaunchPreview {
            command: spec.command,
            args: spec.args,
            cwd: spec.cwd,
            masked_env: mask_launch_env(&spec.env),
        })
    }

    pub fn preview_project_config_sync(
        &self,
        harness_id: &str,
        ctx: &HarnessLaunchContext,
    ) -> Result<ProjectConfigPreview> {
        let harness = self
            .get_harness(harness_id)
            .ok_or_else(|| anyhow!("Unknown harness \"{harness_id}\""))?;
        let Some(rel) = harness
            .project_config_file
            .as_deref()
            .filter(|_| harness.supports_project_config_sync)
        else {
            return Err(anyhow!(
                "\"{}\" uses ephemeral environment injection and does not define a project config file.",
                harness.name
            ));
        };
        let file_path = Path::new(&ctx.project_dir).join(rel);
        let exists = file_path.exists();
        let current = if exists {
            fs::read_to_string(&file_path).ok()
        } else {
            None
        };
        // Project files outlive the bridge port and private files for this launch.
        let mut project_ctx = ctx.clone();
        project_ctx.mcp_skills = Default::default();
        let next_obj = build_opencode_config_object(&project_ctx, current.as_deref());
        let next_content = format!("{}\n", serde_json::to_string_pretty(&next_obj)?);
        Ok(ProjectConfigPreview {
            harness_id: harness.id,
            file_path: file_path.to_string_lossy().to_string(),
            relative_path: rel.to_string(),
            exists,
            current_content: current,
            next_content,
        })
    }

    pub fn apply_project_config_sync(
        &self,
        harness_id: &str,
        ctx: &HarnessLaunchContext,
    ) -> Result<String> {
        let preview = self.preview_project_config_sync(harness_id, ctx)?;
        fs::write(&preview.file_path, &preview.next_content)?;
        Ok(preview.file_path)
    }

    pub async fn detect_health(&self, harness_ids: Option<Vec<String>>) -> Vec<HarnessHealthInfo> {
        let all = self.list_harnesses();
        let targets: Vec<HarnessDefinition> = match harness_ids {
            Some(ids) if !ids.is_empty() => {
                all.into_iter().filter(|h| ids.contains(&h.id)).collect()
            }
            _ => all,
        };

        let mut results = Vec::new();
        for h in targets {
            let mut bin_path = resolve_host_binary_path(&h.binary).await;
            if bin_path.is_none() {
                for alt in &h.alternate_binaries {
                    if let Some(found) = resolve_host_binary_path(alt).await {
                        bin_path = Some(found);
                        break;
                    }
                }
            }
            let Some(bp) = bin_path else {
                results.push(HarnessHealthInfo {
                    harness_id: h.id,
                    installed: false,
                    binary_path: None,
                    version: None,
                });
                continue;
            };

            let mut version = None;
            if !h.detect_args.is_empty() {
                let spec = build_host_spawn_command(&bp, &h.detect_args, None, None);
                let fut = tokio::process::Command::new(&spec.command)
                    .args(&spec.args)
                    .output();
                if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(3), fut).await {
                    let text = if !out.stdout.is_empty() {
                        String::from_utf8_lossy(&out.stdout).to_string()
                    } else {
                        String::from_utf8_lossy(&out.stderr).to_string()
                    };
                    if let Some(first) = text.lines().next().map(str::trim).filter(|s| !s.is_empty())
                    {
                        version = Some(first.chars().take(64).collect());
                    }
                }
            }

            results.push(HarnessHealthInfo {
                harness_id: h.id,
                installed: true,
                binary_path: Some(bp),
                version,
            });
        }
        results
    }
}

// ─── Portable-PTY Session Manager ───────────────────────────────────────────

struct ActivePtySession {
    info: PtySessionInfo,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn portable_pty::ChildKiller + Send + Sync>,
    recent_output: String,
    saw_bell: bool,
    last_output_at: Instant,
}

pub struct PtySessionManager {
    sessions: Arc<Mutex<HashMap<String, ActivePtySession>>>,
    tx: broadcast::Sender<PtyStreamEvent>,
}

impl PtySessionManager {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(512);
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<PtyStreamEvent> {
        self.tx.subscribe()
    }

    pub fn list_sessions(&self) -> Vec<PtySessionInfo> {
        self.sessions
            .lock()
            .unwrap()
            .values()
            .map(|s| s.info.clone())
            .collect()
    }

    #[allow(clippy::too_many_arguments)]
    pub fn launch(
        &self,
        project_id: String,
        harness_id: String,
        harness_name: String,
        model_id: String,
        provider_name: String,
        spec: HarnessLaunchSpec,
        cols: u16,
        rows: u16,
    ) -> Result<PtySessionInfo> {
        let session_id = Uuid::new_v4().to_string();
        let pty_system = native_pty_system();
        let pair = pty_system.openpty(PtySize {
            rows: rows.max(10),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        })?;

        let host_cmd =
            build_host_spawn_command(&spec.command, &spec.args, Some(&spec.cwd), Some(&spec.env));

        let mut cmd = CommandBuilder::new(&host_cmd.command);
        cmd.args(&host_cmd.args);
        cmd.cwd(&spec.cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        if !is_running_in_flatpak() {
            for (k, v) in &spec.env {
                cmd.env(k, v);
            }
        }

        let mut child = pair.slave.spawn_command(cmd)?;
        let killer = child.clone_killer();
        let mut reader = pair.master.try_clone_reader()?;
        let writer = pair.master.take_writer()?;

        let info = PtySessionInfo {
            session_id: session_id.clone(),
            project_id,
            harness_id,
            harness_name,
            model_id,
            provider_name,
            command: format!("{} {}", spec.command, spec.args.join(" "))
                .trim()
                .to_string(),
            cwd: spec.cwd,
            status: "running".to_string(),
            activity_status: "idle".to_string(),
            status_reason: Some("Starting...".to_string()),
            exit_code: None,
            started_at: Utc::now().to_rfc3339(),
        };

        self.sessions.lock().unwrap().insert(
            session_id.clone(),
            ActivePtySession {
                info: info.clone(),
                master: pair.master,
                writer,
                killer,
                recent_output: String::new(),
                saw_bell: false,
                last_output_at: Instant::now(),
            },
        );

        // Background PTY reader thread
        let sessions_read = Arc::clone(&self.sessions);
        let tx_read = self.tx.clone();
        let sid_read = session_id.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let text = String::from_utf8_lossy(&buf[..n]).to_string();
                        let saw_bell = has_standalone_bell(&text);
                        let should_emit_working = {
                            let mut guard = sessions_read.lock().unwrap();
                            if let Some(sess) = guard.get_mut(&sid_read) {
                                sess.last_output_at = Instant::now();
                                if saw_bell {
                                    sess.saw_bell = true;
                                }
                                sess.recent_output.push_str(&text);
                                if sess.recent_output.len() > 8192 {
                                    let cut = sess.recent_output.len() - 4096;
                                    let idx = sess
                                        .recent_output
                                        .ceil_char_boundary(cut);
                                    sess.recent_output.drain(..idx);
                                }
                                if sess.info.activity_status != "working" {
                                    sess.info.activity_status = "working".to_string();
                                    sess.info.status_reason = Some("Active output".to_string());
                                    true
                                } else {
                                    false
                                }
                            } else {
                                false
                            }
                        };
                        let _ = tx_read.send(PtyStreamEvent {
                            session_id: sid_read.clone(),
                            event_type: "data".to_string(),
                            data: Some(text),
                            activity_status: None,
                            status_reason: None,
                            exit_code: None,
                            error: None,
                        });
                        if should_emit_working {
                            let _ = tx_read.send(PtyStreamEvent {
                                session_id: sid_read.clone(),
                                event_type: "status".to_string(),
                                data: None,
                                activity_status: Some("working".to_string()),
                                status_reason: Some("Active output".to_string()),
                                exit_code: None,
                                error: None,
                            });
                        }
                    }
                    Err(_) => break,
                }
            }

            let exit_code = child
                .wait()
                .ok()
                .map(|s| s.exit_code() as i32)
                .unwrap_or(0);
            {
                let mut guard = sessions_read.lock().unwrap();
                if let Some(sess) = guard.get_mut(&sid_read) {
                    sess.info.status = "exited".to_string();
                    sess.info.activity_status = "exited".to_string();
                    sess.info.exit_code = Some(exit_code);
                    sess.info.status_reason = Some(if exit_code == 0 {
                        "Completed".to_string()
                    } else {
                        format!("Exited with code {exit_code}")
                    });
                }
            }
            let _ = tx_read.send(PtyStreamEvent {
                session_id: sid_read,
                event_type: "exit".to_string(),
                data: None,
                activity_status: None,
                status_reason: None,
                exit_code: Some(exit_code),
                error: None,
            });
        });

        // Quiet-detection watchdog for idle / needs-attention transitions
        let sessions_watch = Arc::clone(&self.sessions);
        let tx_watch = self.tx.clone();
        let sid_watch = session_id.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(1200)).await;
                let update: Option<(&'static str, &'static str)> = {
                    let mut guard = sessions_watch.lock().unwrap();
                    let Some(sess) = guard.get_mut(&sid_watch) else {
                        break;
                    };
                    if sess.info.status == "exited" {
                        break;
                    }
                    if sess.info.activity_status == "working"
                        && sess.last_output_at.elapsed() >= Duration::from_millis(2200)
                    {
                        let (st, reason) =
                            classify_quiet_agent_status(&sess.recent_output, sess.saw_bell);
                        sess.saw_bell = false;
                        sess.info.activity_status = st.to_string();
                        sess.info.status_reason = Some(reason.to_string());
                        Some((st, reason))
                    } else {
                        None
                    }
                };
                if let Some((st, reason)) = update {
                    let _ = tx_watch.send(PtyStreamEvent {
                        session_id: sid_watch.clone(),
                        event_type: "status".to_string(),
                        data: None,
                        activity_status: Some(st.to_string()),
                        status_reason: Some(reason.to_string()),
                        exit_code: None,
                        error: None,
                    });
                }
            }
        });

        Ok(info)
    }

    pub fn write_input(&self, session_id: &str, data: &str) -> Result<()> {
        let mut guard = self.sessions.lock().unwrap();
        if let Some(sess) = guard.get_mut(session_id) {
            let _ = sess.writer.write_all(data.as_bytes());
            let _ = sess.writer.flush();
        }
        Ok(())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<()> {
        let guard = self.sessions.lock().unwrap();
        if let Some(sess) = guard.get(session_id) {
            let _ = sess.master.resize(PtySize {
                rows: rows.max(5),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            });
        }
        Ok(())
    }

    pub fn kill_session(&self, session_id: &str) {
        if let Some(mut sess) = self.sessions.lock().unwrap().remove(session_id) {
            let _ = sess.killer.kill();
        }
    }

    pub fn kill_all(&self) {
        let all: Vec<ActivePtySession> = self
            .sessions
            .lock()
            .unwrap()
            .drain()
            .map(|(_, s)| s)
            .collect();
        for mut sess in all {
            let _ = sess.killer.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_opencode_and_hermes_specs_properly() {
        let harnesses = builtin_harnesses();
        let opencode = harnesses.iter().find(|h| h.id == "opencode").unwrap();
        let hermes = harnesses.iter().find(|h| h.id == "hermes").unwrap();

        let ctx = HarnessLaunchContext {
            project_id: "p1".into(),
            project_dir: "/tmp".into(),
            harness_id: "opencode".into(),
            provider_id: "ollama-host:local-default".into(),
            provider_name: "Local Ollama".into(),
            provider_type: "ollama-host".into(),
            base_url: "http://127.0.0.1:11434/v1".into(),
            ollama_url: "http://127.0.0.1:11434".into(),
            model_id: "gemma4:26b-64k".into(),
            api_key: None,
            model_tuning: None,
            extra_env: None,
            config_mode: "ephemeral".into(),
            launch_mode: None,
            mcp_skills: crate::types::HarnessMcpSkillsBundle::default(),
        };

        let oc_spec = build_harness_launch_spec(opencode, &ctx);
        assert_eq!(oc_spec.args, vec!["--standalone"]);
        assert!(oc_spec.env.contains_key("OPENCODE_CONFIG_CONTENT"));

        let h_spec = build_harness_launch_spec(hermes, &ctx);
        assert_eq!(h_spec.env.get("CUSTOM_BASE_URL"), Some(&ctx.base_url));
        assert_eq!(
            h_spec.args,
            vec!["chat", "--provider", "custom", "--model", "gemma4:26b-64k"]
        );

        let claude = harnesses.iter().find(|h| h.id == "claude-code").unwrap();
        let mut mcp_map = serde_json::Map::new();
        mcp_map.insert(
            "ollama-studio-builtins".into(),
            json!({ "type": "remote", "url": "http://127.0.0.1:43210/mcp", "enabled": true }),
        );
        let mut ctx_with_bundle = ctx.clone();
        ctx_with_bundle.mcp_skills = crate::types::HarnessMcpSkillsBundle {
            mcp_config_path: Some("/tmp/bundle/mcp.json".into()),
            mcp_bridge_url: Some("http://127.0.0.1:43210/mcp".into()),
            opencode_mcp_map: Some(mcp_map),
            skills_prompt: Some("# Active Agent Skills\nBe concise.".into()),
            skills_file_path: Some("/tmp/bundle/skills.md".into()),
            skills_dir_path: Some("/tmp/bundle/skills".into()),
            enabled_mcp_count: 1,
            enabled_skill_count: 1,
        };
        let claude_spec = build_harness_launch_spec(claude, &ctx_with_bundle);
        assert!(claude_spec.args.contains(&"--mcp-config".to_string()));
        assert!(claude_spec.args.contains(&"/tmp/bundle/mcp.json".to_string()));
        assert!(claude_spec.args.contains(&"--append-system-prompt".to_string()));

        let oc_with_mcp = build_harness_launch_spec(opencode, &ctx_with_bundle);
        let oc_cfg: Value =
            serde_json::from_str(oc_with_mcp.env.get("OPENCODE_CONFIG_CONTENT").unwrap()).unwrap();
        assert!(oc_cfg.pointer("/mcp/servers/ollama-studio-builtins/url").is_some());
        assert_eq!(
            oc_cfg.pointer("/instructions/0").and_then(|v| v.as_str()),
            Some("/tmp/bundle/skills.md")
        );

        // Verify all Phase 8 `ollama launch` harnesses exist with ephemeral env & passthrough support
        for id in ["codex", "openclaw", "dsh", "droid", "pi", "cline", "goose"] {
            let h = harnesses
                .iter()
                .find(|item| item.id == id)
                .unwrap_or_else(|| panic!("Missing built-in harness {id}"));
            let direct = build_harness_launch_spec(h, &ctx);
            assert_eq!(direct.command, h.binary);
            assert_eq!(direct.env.get("OLLAMA_HOST"), Some(&ctx.ollama_url));

            if id == "codex" {
                assert!(direct.args.contains(&"model_provider=\"studio_ollama\"".into()));
                let mut cloud = ctx.clone();
                cloud.provider_type = "openai".into();
                let spec = build_harness_launch_spec(h, &cloud);
                assert!(!spec.args.iter().any(|arg| arg.contains("studio_ollama")));
            }

            let mut passthrough_ctx = ctx.clone();
            passthrough_ctx.launch_mode = Some("ollama-launch".into());
            let pt = build_harness_launch_spec(h, &passthrough_ctx);
            if id == "goose" {
                assert_eq!(pt.command, "goose");
                assert_eq!(pt.args, direct.args);
                continue;
            }
            assert_eq!(pt.command, "ollama");
            assert_eq!(
                pt.args,
                vec![
                    "launch",
                    h.ollama_launch_name.as_deref().unwrap(),
                    "--model",
                    "gemma4:26b-64k"
                ]
            );
            assert_eq!(pt.env.get("OLLAMA_HOST"), Some(&ctx.ollama_url));
        }
    }

    #[test]
    fn classifies_terminal_attention_prompts() {
        assert_eq!(
            classify_quiet_agent_status("Run rm -rf? [y/N]", false).0,
            "needs-attention"
        );
        assert_eq!(
            classify_quiet_agent_status("Done compiling.", false).0,
            "idle"
        );
    }

    #[tokio::test]
    async fn launches_portable_pty_and_streams_output() {
        let mgr = PtySessionManager::new();
        let mut rx = mgr.subscribe();
        let spec = HarnessLaunchSpec {
            command: "bash".to_string(),
            args: vec!["-c".to_string(), "echo hello-rust-pty".to_string()],
            env: HashMap::new(),
            cwd: "/tmp".to_string(),
        };
        let info = mgr
            .launch(
                "proj-1".into(),
                "shell".into(),
                "Shell".into(),
                "".into(),
                "Local".into(),
                spec,
                80,
                24,
            )
            .unwrap();

        let mut saw_text = false;
        let mut saw_exit = false;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while tokio::time::Instant::now() < deadline && !(saw_text && saw_exit) {
            if let Ok(Ok(ev)) =
                tokio::time::timeout(Duration::from_millis(500), rx.recv()).await
            {
                if ev.session_id != info.session_id {
                    continue;
                }
                if ev.event_type == "data"
                    && ev.data.as_deref().unwrap_or("").contains("hello-rust-pty")
                {
                    saw_text = true;
                }
                if ev.event_type == "exit" {
                    saw_exit = true;
                }
            }
        }
        assert!(saw_text, "Expected PTY output containing hello-rust-pty");
        assert!(saw_exit, "Expected PTY exit event");
    }
}
