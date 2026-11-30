use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// ─── Runtime & IPC Info ─────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct XdgPaths {
    pub config_dir: String,
    pub data_dir: String,
    pub cache_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRuntimeInfo {
    pub app_version: String,
    pub app_id: String,
    pub platform: String,
    pub arch: String,
    pub electron_version: String,
    pub node_version: String,
    pub is_flatpak: bool,
    pub flatpak_id: Option<String>,
    pub safe_storage_available: bool,
    pub paths: XdgPaths,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaPingResult {
    pub host_url: String,
    pub connected: bool,
    pub version: Option<String>,
    pub latency_ms: Option<u64>,
    pub error: Option<String>,
}

// ─── Hardware & Ollama Models ───────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum MemoryFitLevel {
    Vram,
    Partial,
    Cpu,
    TooLarge,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    pub vendor: String, // "nvidia" | "amd" | "intel" | "unknown"
    pub vram_total_bytes: u64,
    pub vram_free_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    pub ram_total_bytes: u64,
    pub ram_free_bytes: u64,
    pub total_vram_bytes: u64,
    pub gpus: Vec<GpuInfo>,
    pub detected_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryFitEstimate {
    pub level: MemoryFitLevel,
    pub label: String,
    pub estimated_required_bytes: u64,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaHostProfile {
    pub id: String,
    pub name: String,
    pub url: String,
    pub is_local: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_default: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveHostInput {
    pub id: Option<String>,
    pub name: String,
    pub url: String,
    pub is_local: bool,
    pub is_default: Option<bool>,
    pub headers: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalOllamaStatus {
    pub binary_found: bool,
    pub binary_path: Option<String>,
    pub models_dir: Option<String>,
    pub existing_model_manifests: usize,
    pub systemd_state: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct OllamaModelDetails {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub family: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub families: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parameter_size: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quantization_level: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledOllamaModel {
    pub name: String,
    pub model: String,
    pub modified_at: String,
    pub size: u64,
    pub digest: String,
    pub details: OllamaModelDetails,
    pub source: String, // "ollama-library" | "huggingface" | "custom"
    pub fit: MemoryFitEstimate,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub capabilities: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>, // "llm" | "vision" | "reasoning" | "embedding" | "reranker" | "drafter"
    #[serde(
        rename = "isTunedVariant",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub is_tuned_variant: Option<bool>,
    #[serde(
        rename = "contextLength",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub context_length: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub architecture: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaModelShowInfo {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modelfile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parameters: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub template: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system: Option<String>,
    pub details: OllamaModelDetails,
    pub capabilities: Vec<String>,
    pub context_length: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tuned_num_ctx: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tuned_temperature: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tuned_num_gpu: Option<i64>,
    pub parameter_count: Option<u64>,
    pub architecture: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunningOllamaModel {
    pub name: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub digest: String,
    #[serde(default)]
    pub details: OllamaModelDetails,
    #[serde(default)]
    pub expires_at: String,
    #[serde(default)]
    pub size_vram: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_length: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaModelTuningParams {
    pub num_ctx: u64,
    pub keep_alive: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_p: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat_penalty: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_gpu: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadTunedModelInput {
    pub model_name: String,
    pub host_url: Option<String>,
    pub tuning: OllamaModelTuningParams,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTunedModelInput {
    pub base_model: String,
    pub new_model_name: String,
    pub host_url: Option<String>,
    pub tuning: OllamaModelTuningParams,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartPullInput {
    pub model_ref: String,
    pub host_id: String,
    pub host_url: String,
    pub provider_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullJob {
    pub id: String,
    pub host_id: String,
    pub host_url: String,
    pub model_ref: String,
    pub provider_id: String,
    pub status: String, // "queued" | "pulling" | "verifying" | "completed" | "cancelled" | "error"
    pub status_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub digest: Option<String>,
    pub completed_bytes: u64,
    pub total_bytes: u64,
    pub percent: u64,
    pub bytes_per_sec: u64,
    pub started_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

// ─── Providers & Discovery ──────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSearchQuery {
    pub query: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelVariant {
    pub id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quantization: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parameter_size: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_length: Option<u64>,
    pub pull_ref: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fit: Option<MemoryFitEstimate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSearchResult {
    pub id: String,
    pub provider_id: String,
    pub name: String,
    pub summary: String,
    pub capabilities: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub downloads: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub popularity_score: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parameter_sizes: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_param_billions: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub estimated_fit: Option<MemoryFitEstimate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variants: Option<Vec<ModelVariant>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InferenceModel {
    pub id: String,
    pub provider_id: String,
    pub provider_name: String,
    pub provider_type: String,
    pub display_name: String,
    pub is_local: bool,
    pub capabilities: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_length: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub provider_type: String,
    pub built_in: bool,
    pub enabled: bool,
    pub supports_search: bool,
    pub supports_pull: bool,
    pub supports_inference: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub registry_host: Option<String>,
    #[serde(default)]
    pub has_api_key: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_models: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProviderInput {
    pub id: Option<String>,
    pub name: String,
    #[serde(rename = "type")]
    pub provider_type: String,
    pub enabled: bool,
    pub base_url: Option<String>,
    pub registry_host: Option<String>,
    pub api_key: Option<String>,
    pub clear_api_key: Option<bool>,
    pub default_models: Option<Vec<String>>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTestResult {
    pub ok: bool,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_count: Option<usize>,
}

// ─── Chat ───────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatInferenceParams {
    #[serde(default = "default_temperature")]
    pub temperature: f64,
    #[serde(default = "default_top_p")]
    pub top_p: f64,
    #[serde(default = "default_top_k")]
    pub top_k: i64,
    #[serde(default = "default_num_ctx")]
    pub num_ctx: u64,
    #[serde(default = "default_repeat_penalty")]
    pub repeat_penalty: f64,
    #[serde(default)]
    pub max_tokens: Option<u64>,
    #[serde(default)]
    pub seed: Option<i64>,
    #[serde(default = "default_keep_alive")]
    pub keep_alive: String,
    #[serde(default)]
    pub json_mode: bool,
}

fn default_temperature() -> f64 {
    0.7
}
fn default_top_p() -> f64 {
    0.9
}
fn default_top_k() -> i64 {
    40
}
fn default_num_ctx() -> u64 {
    8192
}
fn default_repeat_penalty() -> f64 {
    1.1
}
fn default_keep_alive() -> String {
    "5m".to_string()
}

impl Default for ChatInferenceParams {
    fn default() -> Self {
        Self {
            temperature: 0.7,
            top_p: 0.9,
            top_k: 40,
            num_ctx: 8192,
            repeat_penalty: 1.1,
            max_tokens: None,
            seed: None,
            keep_alive: "5m".to_string(),
            json_mode: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatAttachment {
    pub id: String,
    pub kind: String, // "image" | "text"
    pub name: String,
    pub mime_type: String,
    pub size_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_base64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_content: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessageMetrics {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ttft_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prompt_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completion_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tokens_per_sec: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatToolCallRecord {
    pub id: String,
    pub server_id: String,
    pub server_name: String,
    pub tool_name: String,
    pub arguments_json: String,
    pub status: String, // "pending-approval" | "running" | "completed" | "denied" | "error"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub session_id: String,
    pub role: String, // "user" | "assistant" | "system"
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thinking: Option<String>,
    pub attachments: Vec<ChatAttachment>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<ChatToolCallRecord>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metrics: Option<ChatMessageMetrics>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSessionSummary {
    pub id: String,
    pub title: String,
    pub pinned: bool,
    pub system_prompt: String,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub parent_session_id: Option<String>,
    pub parent_session_title: Option<String>,
    pub branch_from_message_id: Option<String>,
    pub params: ChatInferenceParams,
    pub message_count: usize,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSession {
    #[serde(flatten)]
    pub summary: ChatSessionSummary,
    pub messages: Vec<ChatMessage>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateChatSessionInput {
    pub title: Option<String>,
    pub system_prompt: Option<String>,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub parent_session_id: Option<String>,
    pub branch_from_message_id: Option<String>,
    pub params: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateChatSessionInput {
    pub title: Option<String>,
    pub pinned: Option<bool>,
    pub system_prompt: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub provider_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub model_id: Option<Option<String>>,
    pub params: Option<serde_json::Value>,
}

fn deserialize_double_option<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Some(Option::deserialize(deserializer)?))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendChatMessageInput {
    pub session_id: String,
    pub content: String,
    pub attachments: Option<Vec<ChatAttachment>>,
    pub provider_id: String,
    pub model_id: String,
    pub host_id: Option<String>,
    pub enabled_mcp_server_ids: Option<Vec<String>>,
    pub enabled_skill_ids: Option<Vec<String>>,
    pub workspace_root_dir: Option<String>,
    pub regenerate_from_message_id: Option<String>,
    pub edit_message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendChatMessageResponse {
    pub stream_id: String,
    pub user_message_id: String,
    pub assistant_message_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatStreamEvent {
    pub stream_id: String,
    pub session_id: String,
    pub message_id: String,
    #[serde(rename = "type")]
    pub event_type: String, // "start" | "delta" | "thinking" | "tool-call" | "tool-result" | "done" | "error" | "aborted"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thinking_delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_call: Option<ChatToolCallRecord>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metrics: Option<ChatMessageMetrics>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub saved_message: Option<ChatMessage>,
}

// ─── Projects & Harnesses ───────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessDefinition {
    pub id: String,
    pub name: String,
    pub description: String,
    pub built_in: bool,
    pub modes: Vec<String>,
    pub binary: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub alternate_binaries: Vec<String>,
    pub detect_args: Vec<String>,
    pub install_hint: String,
    pub args_template: Vec<String>,
    pub env_template: HashMap<String, String>,
    pub supports_project_config_sync: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_config_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ollama_launch_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCustomHarnessInput {
    pub id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub binary: String,
    pub detect_args: Option<Vec<String>>,
    pub install_hint: Option<String>,
    pub args_template: Option<Vec<String>>,
    pub env_template: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessHealthInfo {
    pub harness_id: String,
    pub installed: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectWorkspace {
    pub id: String,
    pub name: String,
    pub kind: String, // "code" | "work"
    pub root_path: String,
    pub default_harness_id: String,
    pub default_provider_id: Option<String>,
    pub default_model_id: Option<String>,
    pub config_mode: String, // "ephemeral" | "project-file"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_tuning: Option<OllamaModelTuningParams>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra_env: Option<HashMap<String, String>>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProjectWorkspaceInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    pub root_path: String,
    pub default_harness_id: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub default_provider_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub default_model_id: Option<Option<String>>,
    pub config_mode: Option<String>,
    pub model_tuning: Option<OllamaModelTuningParams>,
    pub extra_env: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangedFile {
    pub status: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectGitStatus {
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub dirty_count: usize,
    pub changed_files: Vec<GitChangedFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileEntry {
    pub name: String,
    pub path: String,
    pub relative_path: String,
    pub is_directory: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Clone, Default)]
pub struct HarnessMcpSkillsBundle {
    pub mcp_config_path: Option<String>,
    pub mcp_bridge_url: Option<String>,
    pub opencode_mcp_map: Option<serde_json::Map<String, serde_json::Value>>,
    pub skills_prompt: Option<String>,
    pub skills_file_path: Option<String>,
    pub skills_dir_path: Option<String>,
    pub enabled_mcp_count: usize,
    pub enabled_skill_count: usize,
}

#[derive(Debug, Clone)]
pub struct HarnessLaunchContext {
    pub project_id: String,
    pub project_dir: String,
    pub harness_id: String,
    pub provider_id: String,
    pub provider_name: String,
    pub provider_type: String,
    pub base_url: String,
    pub ollama_url: String,
    pub model_id: String,
    pub api_key: Option<String>,
    pub model_tuning: Option<OllamaModelTuningParams>,
    pub extra_env: Option<HashMap<String, String>>,
    pub config_mode: String,
    pub launch_mode: Option<String>, // "direct" | "ollama-launch"
    pub mcp_skills: HarnessMcpSkillsBundle,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessLaunchSpec {
    pub command: String,
    pub args: Vec<String>,
    pub env: HashMap<String, String>,
    pub cwd: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessLaunchPreview {
    pub command: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub masked_env: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectConfigPreview {
    pub harness_id: String,
    pub file_path: String,
    pub relative_path: String,
    pub exists: bool,
    pub current_content: Option<String>,
    pub next_content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchHarnessPtyInput {
    pub project_id: String,
    pub harness_id: String,
    pub provider_id: String,
    pub model_id: String,
    pub host_id: Option<String>,
    #[serde(default)]
    pub launch_mode: Option<String>, // "direct" | "ollama-launch"
    pub cols: Option<u16>,
    pub rows: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySessionInfo {
    pub session_id: String,
    pub project_id: String,
    pub harness_id: String,
    pub harness_name: String,
    pub model_id: String,
    pub provider_name: String,
    pub command: String,
    pub cwd: String,
    pub status: String, // "running" | "exited"
    pub activity_status: String, // "working" | "needs-attention" | "idle" | "exited"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_reason: Option<String>,
    pub exit_code: Option<i32>,
    pub started_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyStreamEvent {
    pub session_id: String,
    #[serde(rename = "type")]
    pub event_type: String, // "data" | "status" | "exit" | "error"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub activity_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

// ─── Server, Proxy, Daemon & Activity ───────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyConfig {
    #[serde(default = "default_proxy_port")]
    pub port: u16,
    #[serde(default = "default_bind_address")]
    pub bind_address: String,
    #[serde(default)]
    pub route_harnesses_through_proxy: bool,
    #[serde(default)]
    pub inject_default_num_ctx: Option<u64>,
    #[serde(default = "default_true")]
    pub enable_cors: bool,
}

fn default_proxy_port() -> u16 {
    11435
}
fn default_bind_address() -> String {
    "127.0.0.1".to_string()
}
fn default_true() -> bool {
    true
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            port: 11435,
            bind_address: "127.0.0.1".to_string(),
            route_harnesses_through_proxy: false,
            inject_default_num_ctx: None,
            enable_cors: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStatus {
    pub running: bool,
    pub listen_url: String,
    pub target_host_url: String,
    pub config: ProxyConfig,
    pub request_count: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrafficLogEntry {
    pub id: String,
    pub timestamp: String,
    pub method: String,
    pub path: String,
    pub target_url: String,
    pub endpoint_kind: String, // "ollama" | "openai" | "other"
    pub model: Option<String>,
    pub status: String, // "in-flight" | "completed" | "error"
    pub status_code: Option<u16>,
    pub streamed: bool,
    pub ttft_ms: Option<u64>,
    pub latency_ms: Option<u64>,
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub request_headers: HashMap<String, String>,
    pub request_body: Option<String>,
    pub response_preview: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemdOllamaStatus {
    pub available: bool,
    pub unit_found: bool,
    pub active_state: String,
    pub enabled_state: String,
    pub is_active: bool,
    pub start_on_boot: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemdControlResult {
    pub ok: bool,
    pub message: String,
    pub status: SystemdOllamaStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaDaemonConfig {
    #[serde(default = "default_host_bind")]
    pub host_bind: String,
    #[serde(default = "default_daemon_ctx")]
    pub context_length: u64,
    #[serde(default = "default_true")]
    pub flash_attention: bool,
    #[serde(default = "default_kv_cache")]
    pub kv_cache_type: String,
    #[serde(default = "default_two")]
    pub max_loaded_models: u64,
    #[serde(default = "default_two")]
    pub num_parallel: u64,
    #[serde(default = "default_true")]
    pub allow_cors: bool,
    #[serde(default)]
    pub gpu_overhead_mb: u64,
    #[serde(default)]
    pub sched_spread: bool,
    #[serde(default = "default_max_queue")]
    pub max_queue: u64,
    #[serde(default = "default_five_min")]
    pub load_timeout: String,
    #[serde(default = "default_five_min")]
    pub keep_alive: String,
    #[serde(default)]
    pub no_history: bool,
    #[serde(default)]
    pub auto_start_with_studio: bool,
    #[serde(default = "default_true")]
    pub stop_on_studio_quit: bool,
}

fn default_host_bind() -> String {
    "127.0.0.1:11434".to_string()
}
fn default_daemon_ctx() -> u64 {
    32768
}
fn default_kv_cache() -> String {
    "f16".to_string()
}
fn default_two() -> u64 {
    2
}
fn default_max_queue() -> u64 {
    512
}
fn default_five_min() -> String {
    "5m".to_string()
}

impl Default for OllamaDaemonConfig {
    fn default() -> Self {
        Self {
            host_bind: "127.0.0.1:11434".to_string(),
            context_length: 32768,
            flash_attention: true,
            kv_cache_type: "f16".to_string(),
            max_loaded_models: 2,
            num_parallel: 2,
            allow_cors: true,
            gpu_overhead_mb: 0,
            sched_spread: false,
            max_queue: 512,
            load_timeout: "5m".to_string(),
            keep_alive: "5m".to_string(),
            no_history: false,
            auto_start_with_studio: false,
            stop_on_studio_quit: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaDaemonState {
    pub managed_by_studio: bool,
    pub managed_pid: Option<u32>,
    pub config: OllamaDaemonConfig,
    pub recent_logs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityLogEntry {
    pub id: String,
    pub timestamp: String,
    pub category: String,
    pub level: String,
    pub model: Option<String>,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityStreamState {
    pub entries: Vec<ActivityLogEntry>,
    pub tailing_system_ollama: bool,
    pub system_tail_error: Option<String>,
}

// ─── Settings, Appearance & Runtime Manager ─────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ThemeColors {
    pub bg_canvas: String,
    pub bg_rail: String,
    pub bg_panel: String,
    pub bg_elevated: String,
    pub bg_hover: String,
    pub border_subtle: String,
    pub border_strong: String,
    pub text_primary: String,
    pub text_secondary: String,
    pub text_muted: String,
    pub accent: String,
    pub success: String,
    pub warning: String,
    pub danger: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ThemePreset {
    pub id: String,
    pub name: String,
    pub mode: String, // "dark" | "light"
    pub built_in: bool,
    pub colors: ThemeColors,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceSettings {
    #[serde(default = "default_theme_id")]
    pub active_theme_id: String,
    #[serde(default)]
    pub custom_themes: Vec<ThemePreset>,
    #[serde(default = "default_ui_font")]
    pub ui_font_family: String,
    #[serde(default = "default_mono_font")]
    pub mono_font_family: String,
    #[serde(default = "default_font_px")]
    pub font_size_px: u32,
    #[serde(default = "default_font_px")]
    pub terminal_font_size_px: u32,
    #[serde(default = "default_ui_scale")]
    pub ui_scale_percent: u32,
    #[serde(default = "default_nav_pos")]
    pub nav_position: String,
    #[serde(default = "default_density")]
    pub ui_density: String,
    #[serde(default = "default_corner_style")]
    pub corner_style: String,
    #[serde(default = "default_corner_px")]
    pub corner_radius_px: u32,
    #[serde(default = "default_true")]
    pub show_status_bar: bool,
}

fn default_theme_id() -> String {
    "midnight".to_string()
}
fn default_ui_font() -> String {
    "'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
        .to_string()
}
fn default_mono_font() -> String {
    "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, monospace".to_string()
}
fn default_font_px() -> u32 {
    13
}
fn default_ui_scale() -> u32 {
    100
}
fn default_nav_pos() -> String {
    "left".to_string()
}
fn default_density() -> String {
    "comfortable".to_string()
}
fn default_corner_style() -> String {
    "rounded".to_string()
}
fn default_corner_px() -> u32 {
    10
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            active_theme_id: default_theme_id(),
            custom_themes: Vec::new(),
            ui_font_family: default_ui_font(),
            mono_font_family: default_mono_font(),
            font_size_px: 13,
            terminal_font_size_px: 13,
            ui_scale_percent: 100,
            nav_position: "left".to_string(),
            ui_density: "comfortable".to_string(),
            corner_style: "rounded".to_string(),
            corner_radius_px: 10,
            show_status_bar: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GeneralSettings {
    #[serde(default = "default_landing_tab")]
    pub default_landing_tab: String,
    #[serde(default)]
    pub auto_start_proxy: bool,
    #[serde(default)]
    pub auto_tail_system_ollama: bool,
    #[serde(default = "default_true")]
    pub confirm_before_model_delete: bool,
    #[serde(default = "default_poll_interval")]
    pub poll_interval_sec: u32,
}

fn default_landing_tab() -> String {
    "library".to_string()
}
fn default_poll_interval() -> u32 {
    10
}

impl Default for GeneralSettings {
    fn default() -> Self {
        Self {
            default_landing_tab: "library".to_string(),
            auto_start_proxy: false,
            auto_tail_system_ollama: false,
            confirm_before_model_delete: true,
            poll_interval_sec: 10,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatBehaviorSettings {
    #[serde(default)]
    pub default_system_prompt: String,
    #[serde(default = "default_true")]
    pub enter_to_send: bool,
    #[serde(default)]
    pub expand_thinking_by_default: bool,
    #[serde(default = "default_true")]
    pub show_message_metrics: bool,
}

impl Default for ChatBehaviorSettings {
    fn default() -> Self {
        Self {
            default_system_prompt: String::new(),
            enter_to_send: true,
            expand_thinking_by_default: false,
            show_message_metrics: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelDefaultsSettings {
    #[serde(default = "default_num_ctx")]
    pub num_ctx: u64,
    #[serde(default = "default_temperature")]
    pub temperature: f64,
    #[serde(default = "default_top_p")]
    pub top_p: f64,
    #[serde(default = "default_top_k")]
    pub top_k: i64,
    #[serde(default = "default_repeat_penalty")]
    pub repeat_penalty: f64,
    #[serde(default)]
    pub max_tokens: Option<u64>,
    #[serde(default = "default_keep_alive")]
    pub keep_alive: String,
}

impl Default for ModelDefaultsSettings {
    fn default() -> Self {
        Self {
            num_ctx: 8192,
            temperature: 0.7,
            top_p: 0.9,
            top_k: 40,
            repeat_penalty: 1.1,
            max_tokens: None,
            keep_alive: "5m".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeveloperSettings {
    #[serde(default = "default_true")]
    pub show_debug_logs_by_default: bool,
    #[serde(default)]
    pub expand_json_payloads_by_default: bool,
    #[serde(default)]
    pub auto_start_proxy_on_launch: bool,
    #[serde(default)]
    pub auto_tail_system_ollama_on_launch: bool,
    #[serde(default)]
    pub enable_ollama_debug_logs: bool,
}

impl Default for DeveloperSettings {
    fn default() -> Self {
        Self {
            show_debug_logs_by_default: true,
            expand_json_payloads_by_default: false,
            auto_start_proxy_on_launch: false,
            auto_tail_system_ollama_on_launch: false,
            enable_ollama_debug_logs: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OllamaEngineSettings {
    #[serde(default = "default_active_runtime")]
    pub active_runtime_id: String,
    #[serde(default)]
    pub custom_models_dir: String,
    #[serde(default = "default_keep_alive")]
    pub keep_alive_default: String,
    #[serde(default = "default_gpu_override")]
    pub gpu_backend_override: String,
    #[serde(default)]
    pub enable_debug_logs: bool,
    #[serde(default)]
    pub custom_env_vars: HashMap<String, String>,
}

fn default_active_runtime() -> String {
    "system".to_string()
}
fn default_gpu_override() -> String {
    "auto".to_string()
}

impl Default for OllamaEngineSettings {
    fn default() -> Self {
        Self {
            active_runtime_id: "system".to_string(),
            custom_models_dir: String::new(),
            keep_alive_default: "5m".to_string(),
            gpu_backend_override: "auto".to_string(),
            enable_debug_logs: false,
            custom_env_vars: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAutomationSettings {
    #[serde(default = "default_true")]
    pub enable_tray_icon: bool,
    #[serde(default)]
    pub minimize_to_tray_on_close: bool,
    #[serde(default = "default_quick_chat_hotkey")]
    pub quick_chat_hotkey: String,
    #[serde(default = "default_true")]
    pub telemetry_enabled: bool,
    #[serde(default = "default_telemetry_interval")]
    pub telemetry_poll_interval_sec: u32,
    #[serde(default)]
    pub idle_auto_unload_enabled: bool,
    #[serde(default = "default_idle_minutes")]
    pub idle_auto_unload_minutes: u32,
    #[serde(default)]
    pub game_mode_auto_unload_enabled: bool,
}

fn default_quick_chat_hotkey() -> String {
    "Alt+Space".to_string()
}
fn default_telemetry_interval() -> u32 {
    3
}
fn default_idle_minutes() -> u32 {
    15
}

impl Default for DesktopAutomationSettings {
    fn default() -> Self {
        Self {
            enable_tray_icon: true,
            minimize_to_tray_on_close: false,
            quick_chat_hotkey: default_quick_chat_hotkey(),
            telemetry_enabled: true,
            telemetry_poll_interval_sec: default_telemetry_interval(),
            idle_auto_unload_enabled: false,
            idle_auto_unload_minutes: default_idle_minutes(),
            game_mode_auto_unload_enabled: false,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub appearance: AppearanceSettings,
    #[serde(default)]
    pub general: GeneralSettings,
    #[serde(default)]
    pub chat: ChatBehaviorSettings,
    #[serde(default)]
    pub model_defaults: ModelDefaultsSettings,
    #[serde(default)]
    pub developer: DeveloperSettings,
    #[serde(default)]
    pub ollama: OllamaEngineSettings,
    #[serde(default)]
    pub desktop: DesktopAutomationSettings,
}

// ─── Phase 9: Live GPU Telemetry, Auto-Unload & Profile Export/Import ───────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuTelemetrySample {
    pub gpu_index: usize,
    pub name: String,
    pub vendor: String, // "nvidia" | "amd" | "intel" | "unknown"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub utilization_percent: Option<f64>,
    pub vram_used_bytes: u64,
    pub vram_total_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature_c: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub power_draw_watts: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub power_limit_watts: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoUnloadEvent {
    pub timestamp: String,
    pub trigger: String, // "game-mode" | "idle" | "manual"
    pub reason: String,
    pub unloaded_models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetrySnapshot {
    pub timestamp: String,
    pub gpus: Vec<GpuTelemetrySample>,
    pub ram_used_bytes: u64,
    pub ram_total_bytes: u64,
    pub gamemode_active: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gamemode_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub desktop_idle_seconds: Option<u64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryState {
    pub history: Vec<TelemetrySnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest: Option<TelemetrySnapshot>,
    pub auto_unload_events: Vec<AutoUnloadEvent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileImportSummary {
    pub schema_version: u32,
    pub settings_restored: bool,
    pub hosts_imported: usize,
    pub mcp_servers_imported: usize,
    pub skills_imported: usize,
    pub custom_harnesses_imported: usize,
    pub daemon_restored: bool,
    pub proxy_restored: bool,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledOllamaRuntime {
    pub id: String,
    pub name: String,
    pub version: String,
    pub flavor: String,
    pub arch: String,
    pub binary_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lib_dir: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_at: Option<String>,
    pub is_system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeArchive {
    pub asset_name: String,
    pub download_url: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteOllamaReleaseAsset {
    pub id: String,
    pub version: String,
    pub tag_name: String,
    pub release_name: String,
    pub published_at: String,
    pub prerelease: bool,
    pub flavor: String,
    pub flavor_label: String,
    pub arch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_archive: Option<RuntimeArchive>,
    pub asset_name: String,
    pub download_url: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeDownloadProgress {
    pub id: String,
    pub version: String,
    pub flavor_label: String,
    pub status: String, // "downloading" | "extracting" | "completed" | "cancelled" | "error"
    pub status_text: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

// ─── Phase 7: MCP Servers & Agent Skills ────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub built_in: bool,
    #[serde(default)]
    pub enabled: bool,
    pub transport: String, // "builtin" | "stdio" | "http"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub args: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env: Option<HashMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<HashMap<String, String>>,
    #[serde(default)]
    pub has_secret_token: bool,
    #[serde(default = "default_require_approval")]
    pub require_approval: String, // "never" | "mutating" | "always"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allowed_root_dir: Option<String>,
}

fn default_require_approval() -> String {
    "mutating".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMcpServerInput {
    pub id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub enabled: bool,
    pub transport: String,
    pub command: Option<String>,
    pub args: Option<Vec<String>>,
    pub env: Option<HashMap<String, String>>,
    pub url: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub secret_token: Option<String>,
    pub clear_secret_token: Option<bool>,
    pub require_approval: Option<String>,
    pub allowed_root_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub server_id: String,
    pub server_name: String,
    pub name: String,
    pub qualified_name: String,
    pub description: String,
    pub input_schema: serde_json::Value,
    pub mutating: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub server_id: String,
    pub ok: bool,
    pub message: String,
    pub tool_count: usize,
    pub tools: Vec<McpToolInfo>,
    pub checked_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSkill {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub built_in: bool,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_skill_category")]
    pub category: String, // "research" | "coding" | "writing" | "data" | "custom"
    pub instructions: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recommended_servers: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_path: Option<String>,
}

fn default_skill_category() -> String {
    "custom".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveAgentSkillInput {
    pub id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub enabled: bool,
    pub category: Option<String>,
    pub instructions: String,
    pub recommended_servers: Option<Vec<String>>,
    pub source_path: Option<String>,
}
