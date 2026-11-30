use ollama_studio_core::{
    hardware::detect_hardware_info,
    harnesses::{
        build_harness_launch_spec, get_project_git_status, list_project_files, mask_launch_env,
        resolve_host_binary_path,
    },
    ollama::{
        control_systemd_ollama, copy_ollama_model, create_tuned_ollama_model, delete_ollama_model,
        detect_local_ollama, get_systemd_ollama_status, list_ollama_models,
        list_running_ollama_models, load_ollama_model_default, load_ollama_model_with_tuning,
        ping_ollama_host, show_ollama_model, start_local_ollama, unload_ollama_model,
    },
    types::*,
    StudioCore,
};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

struct AppState {
    core: Arc<StudioCore>,
}

fn err_str<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// ─── Runtime, Hardware, Clipboard & External Links ──────────────────────────

#[tauri::command]
fn app_get_runtime_info(app: AppHandle, state: State<'_, AppState>) -> AppRuntimeInfo {
    state
        .core
        .runtime_info(&app.package_info().version.to_string())
}

#[tauri::command]
async fn app_get_hardware_info(refresh: Option<bool>) -> HardwareInfo {
    detect_hardware_info(refresh.unwrap_or(false)).await
}

#[tauri::command]
fn app_open_external(app: AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only http/https URLs are allowed".to_string());
    }
    app.opener().open_url(url, None::<&str>).map_err(err_str)
}

#[tauri::command]
fn clipboard_read_text(app: AppHandle) -> Result<String, String> {
    Ok(app.clipboard().read_text().unwrap_or_default())
}

#[tauri::command]
fn clipboard_write_text(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard().write_text(text).map_err(err_str)
}

#[tauri::command]
async fn dialog_pick_directory(
    app: AppHandle,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    let mut builder = app.dialog().file();
    if let Some(ref p) = default_path {
        if !p.trim().is_empty() {
            builder = builder.set_directory(p);
        }
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    builder.pick_folder(move |folder| {
        let _ = tx.send(folder.map(|f| f.to_string()));
    });
    Ok(rx.await.ok().flatten())
}

// ─── Hosts & Ollama Discovery / Models ──────────────────────────────────────

#[tauri::command]
fn hosts_list(state: State<'_, AppState>) -> Vec<OllamaHostProfile> {
    state.core.config.list_hosts()
}

#[tauri::command]
fn hosts_save(state: State<'_, AppState>, host: SaveHostInput) -> Result<OllamaHostProfile, String> {
    state.core.config.save_host(host).map_err(err_str)
}

#[tauri::command]
fn hosts_delete(state: State<'_, AppState>, host_id: String) -> Result<(), String> {
    state.core.config.delete_host(&host_id).map_err(err_str)
}

#[tauri::command]
async fn app_ping_ollama(
    state: State<'_, AppState>,
    host_url: Option<String>,
) -> Result<OllamaPingResult, String> {
    let headers = state.core.find_host_headers(host_url.as_deref());
    Ok(ping_ollama_host(&state.core.client, host_url.as_deref(), headers.as_ref()).await)
}

#[tauri::command]
async fn ollama_detect_local() -> LocalOllamaStatus {
    detect_local_ollama().await
}

#[tauri::command]
async fn ollama_start_local(state: State<'_, AppState>) -> Result<Value, String> {
    let (started, message) = start_local_ollama(&state.core.client).await;
    Ok(json!({ "started": started, "message": message }))
}

#[tauri::command]
async fn ollama_list_installed_models(
    state: State<'_, AppState>,
    host_url: Option<String>,
) -> Result<Vec<InstalledOllamaModel>, String> {
    let hw = detect_hardware_info(false).await;
    let headers = state.core.find_host_headers(host_url.as_deref());
    list_ollama_models(&state.core.client, &hw, host_url.as_deref(), headers.as_ref())
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn ollama_show_model(
    state: State<'_, AppState>,
    model_name: String,
    host_url: Option<String>,
) -> Result<OllamaModelShowInfo, String> {
    let headers = state.core.find_host_headers(host_url.as_deref());
    show_ollama_model(
        &state.core.client,
        &model_name,
        host_url.as_deref(),
        headers.as_ref(),
    )
    .await
    .map_err(err_str)
}

#[tauri::command]
async fn ollama_list_running_models(
    state: State<'_, AppState>,
    host_url: Option<String>,
) -> Result<Vec<RunningOllamaModel>, String> {
    let headers = state.core.find_host_headers(host_url.as_deref());
    list_running_ollama_models(&state.core.client, host_url.as_deref(), headers.as_ref())
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn ollama_load_model(
    state: State<'_, AppState>,
    model_name: String,
    host_url: Option<String>,
) -> Result<(), String> {
    let headers = state.core.find_host_headers(host_url.as_deref());
    state.core.activity.log(
        "model",
        "info",
        Some(&model_name),
        format!("Loading model \"{model_name}\" into Ollama memory..."),
        None,
        None,
        None,
    );
    let res = load_ollama_model_default(
        &state.core.client,
        &model_name,
        host_url.as_deref(),
        headers.as_ref(),
    )
    .await;
    match &res {
        Ok(()) => {
            state.core.activity.log(
                "model",
                "success",
                Some(&model_name),
                format!("Loaded model \"{model_name}\""),
                None,
                None,
                None,
            );
        }
        Err(e) => {
            state.core.activity.log(
                "model",
                "error",
                Some(&model_name),
                format!("Failed to load \"{model_name}\": {e}"),
                None,
                None,
                None,
            );
        }
    }
    res.map_err(err_str)
}

#[tauri::command]
async fn ollama_unload_model(
    state: State<'_, AppState>,
    model_name: String,
    host_url: Option<String>,
) -> Result<(), String> {
    let headers = state.core.find_host_headers(host_url.as_deref());
    unload_ollama_model(
        &state.core.client,
        &model_name,
        host_url.as_deref(),
        headers.as_ref(),
    )
    .await
    .map_err(err_str)?;
    state.core.activity.log(
        "model",
        "info",
        Some(&model_name),
        format!("Unloaded model \"{model_name}\" from memory"),
        None,
        None,
        None,
    );
    Ok(())
}

#[tauri::command]
async fn ollama_load_tuned_model(
    state: State<'_, AppState>,
    input: LoadTunedModelInput,
) -> Result<(), String> {
    let headers = state.core.find_host_headers(input.host_url.as_deref());
    let payload = serde_json::to_value(&input.tuning).ok();
    state.core.activity.log(
        "model",
        "info",
        Some(&input.model_name),
        format!(
            "Loading tuned model \"{}\" (num_ctx={}, keep_alive={})",
            input.model_name, input.tuning.num_ctx, input.tuning.keep_alive
        ),
        None,
        Some("Tuning Options"),
        payload.as_ref(),
    );
    load_ollama_model_with_tuning(&state.core.client, &input, headers.as_ref())
        .await
        .map_err(err_str)?;
    state.core.activity.log(
        "model",
        "success",
        Some(&input.model_name),
        format!("Model \"{}\" reloaded with tuned options", input.model_name),
        None,
        None,
        None,
    );
    Ok(())
}

#[tauri::command]
async fn ollama_create_tuned_model(
    state: State<'_, AppState>,
    input: CreateTunedModelInput,
) -> Result<Value, String> {
    let headers = state.core.find_host_headers(input.host_url.as_deref());
    let model_name = create_tuned_ollama_model(&state.core.client, &input, headers.as_ref())
        .await
        .map_err(err_str)?;
    state.core.activity.log(
        "model",
        "success",
        Some(&model_name),
        format!(
            "Created tuned model variant \"{model_name}\" from \"{}\" (num_ctx={})",
            input.base_model, input.tuning.num_ctx
        ),
        None,
        None,
        None,
    );
    Ok(json!({ "modelName": model_name }))
}

#[tauri::command]
async fn ollama_delete_model(
    state: State<'_, AppState>,
    model_name: String,
    host_url: Option<String>,
) -> Result<(), String> {
    let headers = state.core.find_host_headers(host_url.as_deref());
    delete_ollama_model(
        &state.core.client,
        &model_name,
        host_url.as_deref(),
        headers.as_ref(),
    )
    .await
    .map_err(err_str)
}

#[tauri::command]
async fn ollama_copy_model(
    state: State<'_, AppState>,
    source: String,
    destination: String,
    host_url: Option<String>,
) -> Result<(), String> {
    let headers = state.core.find_host_headers(host_url.as_deref());
    copy_ollama_model(
        &state.core.client,
        &source,
        &destination,
        host_url.as_deref(),
        headers.as_ref(),
    )
    .await
    .map_err(err_str)
}

// ─── Pull Queue ─────────────────────────────────────────────────────────────

#[tauri::command]
async fn ollama_start_pull(
    state: State<'_, AppState>,
    input: StartPullInput,
) -> Result<PullJob, String> {
    let headers = state.core.find_host_headers(Some(&input.host_url));
    Ok(state
        .core
        .pull_queue
        .start_pull(state.core.client.clone(), input, headers))
}

#[tauri::command]
fn ollama_cancel_pull(state: State<'_, AppState>, job_id: String) {
    state.core.pull_queue.cancel_pull(&job_id);
}

#[tauri::command]
fn ollama_list_pull_jobs(state: State<'_, AppState>) -> Vec<PullJob> {
    state.core.pull_queue.list_jobs()
}

#[tauri::command]
fn ollama_clear_finished_pull_jobs(state: State<'_, AppState>) {
    state.core.pull_queue.clear_finished_jobs();
}

// ─── Providers & Unified Models ─────────────────────────────────────────────

#[tauri::command]
fn providers_list(state: State<'_, AppState>) -> Vec<ProviderConfig> {
    state.core.config.list_providers()
}

#[tauri::command]
fn providers_save(
    state: State<'_, AppState>,
    input: SaveProviderInput,
) -> Result<ProviderConfig, String> {
    state.core.config.save_provider(input).map_err(err_str)
}

#[tauri::command]
fn providers_delete(state: State<'_, AppState>, provider_id: String) -> Result<(), String> {
    state
        .core
        .config
        .delete_provider(&provider_id)
        .map_err(err_str)
}

#[tauri::command]
async fn providers_test(
    state: State<'_, AppState>,
    provider_id: String,
) -> Result<ProviderTestResult, String> {
    Ok(state
        .core
        .providers
        .test_provider(&state.core.client, &provider_id)
        .await)
}

#[tauri::command]
async fn providers_search(
    state: State<'_, AppState>,
    provider_id: String,
    query: ModelSearchQuery,
) -> Result<Vec<ModelSearchResult>, String> {
    let hw = detect_hardware_info(false).await;
    state
        .core
        .providers
        .search_provider(&state.core.client, &provider_id, query, Some(&hw))
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn providers_get_variants(
    state: State<'_, AppState>,
    provider_id: String,
    model_id: String,
) -> Result<Vec<ModelVariant>, String> {
    let hw = detect_hardware_info(false).await;
    state
        .core
        .providers
        .get_provider_variants(&state.core.client, &provider_id, &model_id, &hw)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn models_list_all_inference(
    state: State<'_, AppState>,
    active_host_id: Option<String>,
) -> Result<Vec<InferenceModel>, String> {
    let hw = detect_hardware_info(false).await;
    Ok(state
        .core
        .providers
        .list_all_inference_models(&state.core.client, &hw, active_host_id.as_deref())
        .await)
}

// ─── Chat Sessions & Streaming ──────────────────────────────────────────────

#[tauri::command]
fn chat_list_sessions(
    state: State<'_, AppState>,
    search: Option<String>,
) -> Result<Vec<ChatSessionSummary>, String> {
    state
        .core
        .chat_store
        .list_sessions(search.as_deref())
        .map_err(err_str)
}

#[tauri::command]
fn chat_create_session(
    state: State<'_, AppState>,
    input: Option<CreateChatSessionInput>,
) -> Result<ChatSession, String> {
    state
        .core
        .chat_store
        .create_session(input.unwrap_or_default())
        .map_err(err_str)
}

#[tauri::command]
fn chat_get_session(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<Option<ChatSession>, String> {
    state
        .core
        .chat_store
        .get_session(&session_id)
        .map_err(err_str)
}

#[tauri::command]
fn chat_update_session(
    state: State<'_, AppState>,
    session_id: String,
    patch: UpdateChatSessionInput,
) -> Result<ChatSessionSummary, String> {
    state
        .core
        .chat_store
        .update_session(&session_id, patch)
        .map_err(err_str)
}

#[tauri::command]
fn chat_delete_session(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    state
        .core
        .chat_store
        .delete_session(&session_id)
        .map_err(err_str)
}

#[tauri::command]
fn chat_branch_session(
    state: State<'_, AppState>,
    session_id: String,
    up_to_message_id: String,
) -> Result<ChatSession, String> {
    state
        .core
        .chat_store
        .branch_session(&session_id, &up_to_message_id)
        .map_err(err_str)
}

#[tauri::command]
fn chat_export_session(
    state: State<'_, AppState>,
    session_id: String,
    format: String,
) -> Result<String, String> {
    state
        .core
        .chat_store
        .export_session(&session_id, &format)
        .map_err(err_str)
}

#[tauri::command]
async fn chat_send_message(
    state: State<'_, AppState>,
    input: SendChatMessageInput,
) -> Result<SendChatMessageResponse, String> {
    state
        .core
        .chat_stream
        .send_message(state.core.client.clone(), input)
        .map_err(err_str)
}

#[tauri::command]
fn chat_stop_stream(state: State<'_, AppState>, stream_id: String) {
    state.core.chat_stream.stop_stream(&stream_id);
}

#[tauri::command]
fn chat_resolve_tool_approval(
    state: State<'_, AppState>,
    call_id: String,
    approved: bool,
) -> Result<(), String> {
    state
        .core
        .chat_stream
        .resolve_tool_approval(&call_id, approved);
    Ok(())
}

// ─── MCP Servers & Agent Skills ─────────────────────────────────────────────

#[tauri::command]
fn mcp_list_servers(state: State<'_, AppState>) -> Vec<McpServerConfig> {
    state.core.mcp.list_servers()
}

#[tauri::command]
fn mcp_save_server(
    state: State<'_, AppState>,
    input: SaveMcpServerInput,
) -> Result<McpServerConfig, String> {
    state.core.mcp.save_server(input).map_err(err_str)
}

#[tauri::command]
fn mcp_delete_server(state: State<'_, AppState>, server_id: String) -> Result<(), String> {
    state.core.mcp.delete_server(&server_id).map_err(err_str)
}

#[tauri::command]
async fn mcp_test_server(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<McpServerStatus, String> {
    Ok(state
        .core
        .mcp
        .test_server(&state.core.client, &server_id)
        .await)
}

#[tauri::command]
async fn mcp_list_tools(
    state: State<'_, AppState>,
    server_ids: Option<Vec<String>>,
) -> Result<Vec<McpToolInfo>, String> {
    Ok(state
        .core
        .mcp
        .list_active_tools(&state.core.client, server_ids.as_deref())
        .await)
}

#[tauri::command]
fn mcp_import_json(
    state: State<'_, AppState>,
    raw_json: String,
) -> Result<Vec<McpServerConfig>, String> {
    state.core.mcp.import_mcp_json(&raw_json).map_err(err_str)
}

#[tauri::command]
async fn mcp_export_json(state: State<'_, AppState>) -> Result<String, String> {
    if state.core.mcp.has_enabled_builtin_servers() {
        let _ = state
            .core
            .mcp
            .ensure_builtin_http_bridge(state.core.client.clone())
            .await;
    }
    state.core.mcp.export_mcp_json().map_err(err_str)
}

#[tauri::command]
fn skills_list(state: State<'_, AppState>) -> Vec<AgentSkill> {
    state.core.skills.list_skills()
}

#[tauri::command]
fn skills_save(
    state: State<'_, AppState>,
    input: SaveAgentSkillInput,
) -> Result<AgentSkill, String> {
    state.core.skills.save_skill(input).map_err(err_str)
}

#[tauri::command]
fn skills_delete(state: State<'_, AppState>, skill_id: String) -> Result<(), String> {
    state.core.skills.delete_skill(&skill_id).map_err(err_str)
}

#[tauri::command]
fn skills_import_markdown(
    state: State<'_, AppState>,
    raw_markdown: String,
    source_path: Option<String>,
) -> Result<AgentSkill, String> {
    state
        .core
        .skills
        .import_skill_markdown(&raw_markdown, source_path)
        .map_err(err_str)
}

// ─── Projects, Harnesses & PTY ──────────────────────────────────────────────

#[tauri::command]
fn projects_list(state: State<'_, AppState>) -> Vec<ProjectWorkspace> {
    state.core.projects.list_projects()
}

#[tauri::command]
fn projects_save(
    state: State<'_, AppState>,
    input: SaveProjectWorkspaceInput,
) -> Result<ProjectWorkspace, String> {
    state.core.projects.save_project(input).map_err(err_str)
}

#[tauri::command]
fn projects_delete(state: State<'_, AppState>, project_id: String) -> Result<(), String> {
    state
        .core
        .projects
        .delete_project(&project_id)
        .map_err(err_str)
}

#[tauri::command]
async fn projects_git_status(root_path: String) -> ProjectGitStatus {
    get_project_git_status(&root_path).await
}

#[tauri::command]
fn projects_list_files(
    root_path: String,
    relative_subdir: Option<String>,
) -> Result<Vec<WorkspaceFileEntry>, String> {
    list_project_files(&root_path, relative_subdir.as_deref()).map_err(err_str)
}

#[tauri::command]
fn harnesses_list(state: State<'_, AppState>) -> Vec<HarnessDefinition> {
    state.core.harnesses.list_harnesses()
}

#[tauri::command]
fn harnesses_save_custom(
    state: State<'_, AppState>,
    input: SaveCustomHarnessInput,
) -> Result<HarnessDefinition, String> {
    state
        .core
        .harnesses
        .save_custom_harness(input)
        .map_err(err_str)
}

#[tauri::command]
fn harnesses_delete_custom(state: State<'_, AppState>, harness_id: String) -> Result<(), String> {
    state
        .core
        .harnesses
        .delete_custom_harness(&harness_id)
        .map_err(err_str)
}

#[tauri::command]
async fn harnesses_detect_health(
    state: State<'_, AppState>,
    harness_ids: Option<Vec<String>>,
) -> Result<Vec<HarnessHealthInfo>, String> {
    Ok(state.core.harnesses.detect_health(harness_ids).await)
}

#[tauri::command]
async fn harnesses_preview_launch(
    state: State<'_, AppState>,
    input: LaunchHarnessPtyInput,
) -> Result<HarnessLaunchPreview, String> {
    let ctx = state
        .core
        .resolve_harness_launch_context(&input, false)
        .await
        .map_err(err_str)?;
    state
        .core
        .harnesses
        .build_preview(&input.harness_id, &ctx)
        .map_err(err_str)
}

#[tauri::command]
async fn harnesses_preview_config_sync(
    state: State<'_, AppState>,
    input: LaunchHarnessPtyInput,
) -> Result<ProjectConfigPreview, String> {
    let ctx = state
        .core
        .resolve_harness_launch_context(&input, false)
        .await
        .map_err(err_str)?;
    state
        .core
        .harnesses
        .preview_project_config_sync(&input.harness_id, &ctx)
        .map_err(err_str)
}

#[tauri::command]
async fn harnesses_apply_config_sync(
    state: State<'_, AppState>,
    input: LaunchHarnessPtyInput,
) -> Result<Value, String> {
    let ctx = state
        .core
        .resolve_harness_launch_context(&input, false)
        .await
        .map_err(err_str)?;
    let file_path = state
        .core
        .harnesses
        .apply_project_config_sync(&input.harness_id, &ctx)
        .map_err(err_str)?;
    Ok(json!({ "filePath": file_path }))
}

#[tauri::command]
async fn pty_launch(
    state: State<'_, AppState>,
    input: LaunchHarnessPtyInput,
) -> Result<PtySessionInfo, String> {
    let harness = state
        .core
        .harnesses
        .get_harness(&input.harness_id)
        .ok_or_else(|| format!("Unknown harness \"{}\"", input.harness_id))?;
    let ctx = state
        .core
        .resolve_harness_launch_context(&input, true)
        .await
        .map_err(err_str)?;
    let mut spec = build_harness_launch_spec(&harness, &ctx);
    if let Some(resolved_bin) = resolve_host_binary_path(&spec.command).await {
        spec.command = resolved_bin;
    } else if spec.command == harness.binary {
        for alt in &harness.alternate_binaries {
            if let Some(resolved_alt) = resolve_host_binary_path(alt).await {
                spec.command = resolved_alt;
                break;
            }
        }
    }

    let log_payload = json!({
        "command": spec.command,
        "args": spec.args,
        "cwd": spec.cwd,
        "provider": ctx.provider_name,
        "modelId": input.model_id,
        "resolvedNumCtx": ctx.model_tuning.as_ref().map(|t| t.num_ctx),
        "enabledMcpServers": ctx.mcp_skills.enabled_mcp_count,
        "enabledSkills": ctx.mcp_skills.enabled_skill_count,
        "env": mask_launch_env(&spec.env)
    });
    state.core.activity.log(
        "harness",
        "info",
        if input.model_id.is_empty() {
            None
        } else {
            Some(input.model_id.as_str())
        },
        format!(
            "Launching {} ({}) in {}",
            harness.name,
            if input.model_id.is_empty() {
                "shell"
            } else {
                input.model_id.as_str()
            },
            spec.cwd
        ),
        None,
        Some("Launch Spec"),
        Some(&log_payload),
    );

    state
        .core
        .pty
        .launch(
            input.project_id,
            harness.id,
            harness.name,
            input.model_id,
            ctx.provider_name,
            spec,
            input.cols.unwrap_or(110),
            input.rows.unwrap_or(30),
        )
        .map_err(err_str)
}

#[tauri::command]
fn pty_list(state: State<'_, AppState>) -> Vec<PtySessionInfo> {
    state.core.pty.list_sessions()
}

#[tauri::command]
fn pty_write(state: State<'_, AppState>, session_id: String, data: String) -> Result<(), String> {
    state.core.pty.write_input(&session_id, &data).map_err(err_str)
}

#[tauri::command]
fn pty_resize(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.core.pty.resize(&session_id, cols, rows).map_err(err_str)
}

#[tauri::command]
fn pty_kill(state: State<'_, AppState>, session_id: String) {
    state.core.pty.kill_session(&session_id);
}

// ─── Proxy, Daemon & Activity Console ───────────────────────────────────────

#[tauri::command]
fn proxy_get_status(state: State<'_, AppState>) -> ProxyStatus {
    state.core.proxy.get_status()
}

#[tauri::command]
async fn proxy_update_config(
    state: State<'_, AppState>,
    patch: Value,
) -> Result<ProxyStatus, String> {
    state.core.proxy.update_config(patch).await.map_err(err_str)
}

#[tauri::command]
async fn proxy_start(
    state: State<'_, AppState>,
    target_host_url: Option<String>,
) -> Result<ProxyStatus, String> {
    state
        .core
        .proxy
        .start(target_host_url.as_deref())
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn proxy_stop(state: State<'_, AppState>) -> Result<ProxyStatus, String> {
    Ok(state.core.proxy.stop().await)
}

#[tauri::command]
fn proxy_set_target(state: State<'_, AppState>, target_host_url: String) -> ProxyStatus {
    state.core.proxy.set_target_host_url(&target_host_url)
}

#[tauri::command]
fn proxy_list_logs(state: State<'_, AppState>) -> Vec<TrafficLogEntry> {
    state.core.proxy.list_logs()
}

#[tauri::command]
fn proxy_clear_logs(state: State<'_, AppState>) {
    state.core.proxy.clear_logs();
}

#[tauri::command]
fn daemon_get_state(state: State<'_, AppState>) -> OllamaDaemonState {
    state.core.daemon.get_state()
}

#[tauri::command]
fn daemon_save_config(
    state: State<'_, AppState>,
    patch: Value,
) -> Result<OllamaDaemonState, String> {
    state.core.daemon.save_config(patch).map_err(err_str)
}

#[tauri::command]
async fn daemon_start_managed(state: State<'_, AppState>) -> Result<Value, String> {
    let app_settings = state.core.settings.get_settings();
    let (binary_path, lib_dir) = state
        .core
        .runtimes
        .resolve_runtime_binary(&app_settings.ollama.active_runtime_id)
        .await;
    let mut engine = app_settings.ollama;
    engine.enable_debug_logs =
        engine.enable_debug_logs || app_settings.developer.enable_ollama_debug_logs;
    let (started, message, daemon_state) = state
        .core
        .daemon
        .start_managed(
            &state.core.client,
            &binary_path,
            lib_dir.as_deref(),
            &engine,
        )
        .await;
    Ok(json!({
        "started": started,
        "message": message,
        "state": daemon_state
    }))
}

#[tauri::command]
async fn daemon_stop_managed(state: State<'_, AppState>) -> Result<Value, String> {
    let (stopped, message, daemon_state) = state.core.daemon.stop_managed().await;
    Ok(json!({
        "stopped": stopped,
        "message": message,
        "state": daemon_state
    }))
}

#[tauri::command]
async fn daemon_get_systemd_status() -> SystemdOllamaStatus {
    get_systemd_ollama_status().await
}

#[tauri::command]
async fn daemon_control_systemd(
    state: State<'_, AppState>,
    action: String,
) -> Result<SystemdControlResult, String> {
    let result = control_systemd_ollama(&action).await;
    state.core.activity.log(
        "ollama",
        if result.ok { "success" } else { "warn" },
        None,
        format!("[systemd] systemctl {action} ollama.service — {}", result.message),
        None,
        None,
        None,
    );
    Ok(result)
}

#[tauri::command]
fn activity_get_state(state: State<'_, AppState>) -> ActivityStreamState {
    state.core.activity.get_state()
}

#[tauri::command]
fn activity_clear(state: State<'_, AppState>) -> ActivityStreamState {
    state.core.activity.clear()
}

#[tauri::command]
async fn activity_set_system_tail(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<ActivityStreamState, String> {
    Ok(if enabled {
        state.core.activity.start_system_ollama_tail()
    } else {
        state.core.activity.stop_system_ollama_tail()
    })
}

// ─── Settings & Ollama Runtime Manager ──────────────────────────────────────

#[tauri::command]
fn settings_get(state: State<'_, AppState>) -> AppSettings {
    state.core.settings.get_settings()
}

#[tauri::command]
fn settings_save(state: State<'_, AppState>, patch: Value) -> Result<AppSettings, String> {
    state.core.settings.save_settings(patch).map_err(err_str)
}

#[tauri::command]
fn settings_reset(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.core.settings.reset_settings().map_err(err_str)
}

#[tauri::command]
fn settings_save_custom_theme(
    state: State<'_, AppState>,
    preset: ThemePreset,
) -> Result<AppSettings, String> {
    state
        .core
        .settings
        .save_custom_theme(preset)
        .map_err(err_str)
}

#[tauri::command]
fn settings_delete_custom_theme(
    state: State<'_, AppState>,
    theme_id: String,
) -> Result<AppSettings, String> {
    state
        .core
        .settings
        .delete_custom_theme(&theme_id)
        .map_err(err_str)
}

#[tauri::command]
async fn runtime_list_installed(
    state: State<'_, AppState>,
) -> Result<Vec<InstalledOllamaRuntime>, String> {
    Ok(state.core.runtimes.list_installed_runtimes().await)
}

#[tauri::command]
async fn runtime_list_remote(
    state: State<'_, AppState>,
    include_prereleases: Option<bool>,
) -> Result<Vec<RemoteOllamaReleaseAsset>, String> {
    state
        .core
        .runtimes
        .list_remote_releases(&state.core.client, include_prereleases.unwrap_or(false))
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn runtime_download(
    state: State<'_, AppState>,
    asset: RemoteOllamaReleaseAsset,
) -> Result<InstalledOllamaRuntime, String> {
    state.core.activity.log(
        "ollama",
        "info",
        None,
        format!(
            "Downloading Ollama runtime {} ({})...",
            asset.tag_name, asset.flavor_label
        ),
        None,
        None,
        None,
    );
    match state
        .core
        .runtimes
        .download_and_install_runtime(&state.core.client, asset.clone())
        .await
    {
        Ok(installed) => {
            state.core.activity.log(
                "ollama",
                "success",
                None,
                format!(
                    "Installed Ollama runtime {} at {}",
                    installed.name, installed.binary_path
                ),
                None,
                None,
                None,
            );
            Ok(installed)
        }
        Err(e) => {
            state.core.activity.log(
                "ollama",
                "error",
                None,
                format!("Runtime download failed ({}): {e}", asset.tag_name),
                None,
                None,
                None,
            );
            Err(e.to_string())
        }
    }
}

#[tauri::command]
fn runtime_cancel_download(state: State<'_, AppState>, id: String) {
    state.core.runtimes.cancel_download(&id);
}

#[tauri::command]
fn runtime_uninstall(state: State<'_, AppState>, runtime_id: String) -> Result<(), String> {
    state
        .core
        .runtimes
        .uninstall_runtime(&runtime_id)
        .map_err(err_str)?;
    let cur = state.core.settings.get_settings();
    if cur.ollama.active_runtime_id == runtime_id {
        let _ = state
            .core
            .settings
            .save_settings(json!({ "ollama": { "activeRuntimeId": "system" } }));
    }
    state.core.activity.log(
        "ollama",
        "info",
        None,
        format!("Uninstalled Ollama runtime \"{runtime_id}\""),
        None,
        None,
        None,
    );
    Ok(())
}

// ─── Phase 9: Telemetry, Smart Auto-Unload, Profile Backup & Desktop UX ─────

#[tauri::command]
fn telemetry_get_state(state: State<'_, AppState>) -> TelemetryState {
    state.core.telemetry.get_state()
}

#[tauri::command]
async fn telemetry_sample_now(state: State<'_, AppState>) -> Result<TelemetrySnapshot, String> {
    Ok(state.core.telemetry.sample_now().await)
}

#[tauri::command]
async fn ollama_unload_all_models(
    state: State<'_, AppState>,
    host_url: Option<String>,
) -> Result<Value, String> {
    let target = ollama_studio_core::config::normalize_host_url(host_url.as_deref());
    let unloaded = state
        .core
        .telemetry
        .unload_all_running(
            &state.core.client,
            &state.core.config,
            &state.core.activity,
            Some(&target),
            "manual",
            "User requested Unload All Models",
        )
        .await;
    Ok(json!({ "unloaded": unloaded, "hostUrl": target }))
}

#[tauri::command]
fn profile_export_json(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    state
        .core
        .export_profile_json(&app.package_info().version.to_string())
        .map_err(err_str)
}

#[tauri::command]
async fn profile_import_json(
    state: State<'_, AppState>,
    raw_json: String,
) -> Result<ProfileImportSummary, String> {
    state
        .core
        .import_profile_json(&raw_json)
        .await
        .map_err(err_str)
}

fn toggle_quick_chat_window_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("quick-chat") {
        let visible = win.is_visible().unwrap_or(false);
        if visible {
            let _ = win.hide();
        } else {
            let _ = win.center();
            let _ = win.show();
            let _ = win.set_focus();
        }
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        app,
        "quick-chat",
        WebviewUrl::App("index.html?view=quick-chat".into()),
    )
    .title("Ollama Studio — Quick Chat")
    .inner_size(680.0, 520.0)
    .min_inner_size(460.0, 360.0)
    .resizable(true)
    .always_on_top(true)
    .center()
    .build()
    .map_err(err_str)?;
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
fn desktop_toggle_quick_chat(app: AppHandle) -> Result<(), String> {
    toggle_quick_chat_window_inner(&app)
}

// ─── Tauri App Entrypoint ───────────────────────────────────────────────────

pub fn run() {
    let core = Arc::new(StudioCore::new().expect("Failed to initialize Ollama Studio Rust core"));
    let shutdown_core = Arc::clone(&core);
    let quitting = Arc::new(AtomicBool::new(false));
    let tray_ready = Arc::new(AtomicBool::new(false));
    let win_event_core = Arc::clone(&core);
    let win_event_quitting = Arc::clone(&quitting);
    let win_event_tray_ready = Arc::clone(&tray_ready);
    let setup_quitting = Arc::clone(&quitting);
    let setup_tray_ready = Arc::clone(&tray_ready);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(AppState {
            core: Arc::clone(&core),
        })
        .on_window_event(move |window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let label = window.label();
                if label == "quick-chat" {
                    api.prevent_close();
                    let _ = window.hide();
                } else if label == "main"
                    && !win_event_quitting.load(Ordering::SeqCst)
                    && win_event_tray_ready.load(Ordering::SeqCst)
                    && win_event_core
                        .settings
                        .get_settings()
                        .desktop
                        .minimize_to_tray_on_close
                {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(move |app| {
            // Start live GPU telemetry + idle/game-mode auto-unload background loop
            core.telemetry.spawn_background_loop(
                core.client.clone(),
                Arc::clone(&core.config),
                Arc::clone(&core.settings),
                Arc::clone(&core.activity),
            );

            // Set up native Linux System Tray if enabled
            if core.settings.get_settings().desktop.enable_tray_icon {
                let open_item = MenuItem::with_id(app, "open", "Open Ollama Studio", true, None::<&str>);
                let quick_chat_item =
                    MenuItem::with_id(app, "quick-chat", "Quick Chat Overlay", true, None::<&str>);
                let sep1 = PredefinedMenuItem::separator(app);
                let unload_all_item = MenuItem::with_id(
                    app,
                    "unload-all",
                    "Unload All Loaded Models",
                    true,
                    None::<&str>,
                );
                let toggle_daemon_item = MenuItem::with_id(
                    app,
                    "toggle-daemon",
                    "Start / Stop Managed Ollama",
                    true,
                    None::<&str>,
                );
                let sep2 = PredefinedMenuItem::separator(app);
                let quit_item = MenuItem::with_id(app, "quit", "Quit Ollama Studio", true, None::<&str>);

                if let (
                    Ok(open_item),
                    Ok(quick_chat_item),
                    Ok(sep1),
                    Ok(unload_all_item),
                    Ok(toggle_daemon_item),
                    Ok(sep2),
                    Ok(quit_item),
                ) = (
                    open_item,
                    quick_chat_item,
                    sep1,
                    unload_all_item,
                    toggle_daemon_item,
                    sep2,
                    quit_item,
                ) {
                    if let Ok(menu) = Menu::with_items(
                        app,
                        &[
                            &open_item,
                            &quick_chat_item,
                            &sep1,
                            &unload_all_item,
                            &toggle_daemon_item,
                            &sep2,
                            &quit_item,
                        ],
                    ) {
                        let tray_core = Arc::clone(&core);
                        let tray_quit = Arc::clone(&setup_quitting);
                        let mut builder = TrayIconBuilder::with_id("ollama-studio-tray")
                            .menu(&menu)
                            .tooltip("Ollama Studio")
                            .on_menu_event(move |app_handle, ev| match ev.id.as_ref() {
                                "open" => {
                                    if let Some(w) = app_handle.get_webview_window("main") {
                                        let _ = w.unminimize();
                                        let _ = w.show();
                                        let _ = w.set_focus();
                                    }
                                }
                                "quick-chat" => {
                                    let _ = toggle_quick_chat_window_inner(app_handle);
                                }
                                "unload-all" => {
                                    let c = Arc::clone(&tray_core);
                                    let h = app_handle.clone();
                                    tauri::async_runtime::spawn(async move {
                                        let local_url = c
                                            .config
                                            .list_hosts()
                                            .into_iter()
                                            .find(|host| host.is_local)
                                            .map(|host| host.url);
                                        let _ = c
                                            .telemetry
                                            .unload_all_running(
                                                &c.client,
                                                &c.config,
                                                &c.activity,
                                                local_url.as_deref(),
                                                "manual",
                                                "Triggered from System Tray",
                                            )
                                            .await;
                                        let _ = h.emit(
                                            "desktop:action",
                                            json!({ "type": "models-unloaded" }),
                                        );
                                    });
                                }
                                "toggle-daemon" => {
                                    let c = Arc::clone(&tray_core);
                                    let h = app_handle.clone();
                                    tauri::async_runtime::spawn(async move {
                                        if c.daemon.get_state().managed_by_studio {
                                            let _ = c.daemon.stop_managed().await;
                                        } else {
                                            let app_settings = c.settings.get_settings();
                                            let (binary_path, lib_dir) = c
                                                .runtimes
                                                .resolve_runtime_binary(
                                                    &app_settings.ollama.active_runtime_id,
                                                )
                                                .await;
                                            let mut engine = app_settings.ollama;
                                            engine.enable_debug_logs = engine.enable_debug_logs
                                                || app_settings.developer.enable_ollama_debug_logs;
                                            let _ = c
                                                .daemon
                                                .start_managed(
                                                    &c.client,
                                                    &binary_path,
                                                    lib_dir.as_deref(),
                                                    &engine,
                                                )
                                                .await;
                                        }
                                        let _ = h.emit(
                                            "desktop:action",
                                            json!({ "type": "daemon-toggled" }),
                                        );
                                    });
                                }
                                "quit" => {
                                    tray_quit.store(true, Ordering::SeqCst);
                                    app_handle.exit(0);
                                }
                                _ => {}
                            })
                            .on_tray_icon_event(|tray, event| {
                                if let TrayIconEvent::Click {
                                    button: MouseButton::Left,
                                    button_state: MouseButtonState::Up,
                                    ..
                                } = event
                                {
                                    let app_handle = tray.app_handle();
                                    if let Some(w) = app_handle.get_webview_window("main") {
                                        let _ = w.unminimize();
                                        let _ = w.show();
                                        let _ = w.set_focus();
                                    }
                                }
                            });
                        if let Some(icon) = app.default_window_icon().cloned() {
                            builder = builder.icon(icon);
                        }
                        match builder.build(app) {
                            Ok(_) => {
                                setup_tray_ready.store(true, Ordering::SeqCst);
                            }
                            Err(err) => {
                                core.activity.log(
                                    "ollama",
                                    "warn",
                                    None,
                                    format!("System tray unavailable on this desktop session: {err}"),
                                    None,
                                    None,
                                    None,
                                );
                            }
                        }
                    }
                }
            }

            // Forward all core broadcast channels into Tauri events
            {
                let handle = app.handle().clone();
                let mut rx = core.telemetry.subscribe();
                tauri::async_runtime::spawn(async move {
                    while let Ok(st) = rx.recv().await {
                        let _ = handle.emit("telemetry:updated", st);
                    }
                });
            }
            {
                let handle = app.handle().clone();
                let mut rx = core.pull_queue.subscribe();
                tauri::async_runtime::spawn(async move {
                    while let Ok(jobs) = rx.recv().await {
                        let _ = handle.emit("ollama:pullJobsUpdated", jobs);
                    }
                });
            }
            {
                let handle = app.handle().clone();
                let mut rx = core.chat_stream.subscribe();
                tauri::async_runtime::spawn(async move {
                    while let Ok(ev) = rx.recv().await {
                        let _ = handle.emit("chat:streamEvent", ev);
                    }
                });
            }
            {
                let handle = app.handle().clone();
                let mut rx = core.pty.subscribe();
                tauri::async_runtime::spawn(async move {
                    while let Ok(ev) = rx.recv().await {
                        let _ = handle.emit("pty:event", ev);
                    }
                });
            }
            {
                let handle = app.handle().clone();
                let mut rx = core.proxy.subscribe();
                tauri::async_runtime::spawn(async move {
                    while let Ok(logs) = rx.recv().await {
                        let _ = handle.emit("proxy:trafficUpdated", logs);
                    }
                });
            }
            {
                let handle = app.handle().clone();
                let mut rx = core.activity.subscribe();
                tauri::async_runtime::spawn(async move {
                    while let Ok(st) = rx.recv().await {
                        let _ = handle.emit("activity:updated", st);
                    }
                });
            }
            {
                let handle = app.handle().clone();
                let mut rx = core.runtimes.subscribe_progress();
                tauri::async_runtime::spawn(async move {
                    while let Ok(prog) = rx.recv().await {
                        let _ = handle.emit("runtime:downloadProgress", prog);
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_get_runtime_info,
            app_get_hardware_info,
            app_open_external,
            clipboard_read_text,
            clipboard_write_text,
            dialog_pick_directory,
            hosts_list,
            hosts_save,
            hosts_delete,
            app_ping_ollama,
            ollama_detect_local,
            ollama_start_local,
            ollama_list_installed_models,
            ollama_show_model,
            ollama_list_running_models,
            ollama_load_model,
            ollama_unload_model,
            ollama_load_tuned_model,
            ollama_create_tuned_model,
            ollama_delete_model,
            ollama_copy_model,
            ollama_start_pull,
            ollama_cancel_pull,
            ollama_list_pull_jobs,
            ollama_clear_finished_pull_jobs,
            providers_list,
            providers_save,
            providers_delete,
            providers_test,
            providers_search,
            providers_get_variants,
            models_list_all_inference,
            chat_list_sessions,
            chat_create_session,
            chat_get_session,
            chat_update_session,
            chat_delete_session,
            chat_branch_session,
            chat_export_session,
            chat_send_message,
            chat_stop_stream,
            chat_resolve_tool_approval,
            mcp_list_servers,
            mcp_save_server,
            mcp_delete_server,
            mcp_test_server,
            mcp_list_tools,
            mcp_import_json,
            mcp_export_json,
            skills_list,
            skills_save,
            skills_delete,
            skills_import_markdown,
            projects_list,
            projects_save,
            projects_delete,
            projects_git_status,
            projects_list_files,
            harnesses_list,
            harnesses_save_custom,
            harnesses_delete_custom,
            harnesses_detect_health,
            harnesses_preview_launch,
            harnesses_preview_config_sync,
            harnesses_apply_config_sync,
            pty_launch,
            pty_list,
            pty_write,
            pty_resize,
            pty_kill,
            proxy_get_status,
            proxy_update_config,
            proxy_start,
            proxy_stop,
            proxy_set_target,
            proxy_list_logs,
            proxy_clear_logs,
            daemon_get_state,
            daemon_save_config,
            daemon_start_managed,
            daemon_stop_managed,
            daemon_get_systemd_status,
            daemon_control_systemd,
            activity_get_state,
            activity_clear,
            activity_set_system_tail,
            settings_get,
            settings_save,
            settings_reset,
            settings_save_custom_theme,
            settings_delete_custom_theme,
            runtime_list_installed,
            runtime_list_remote,
            runtime_download,
            runtime_cancel_download,
            runtime_uninstall,
            telemetry_get_state,
            telemetry_sample_now,
            ollama_unload_all_models,
            profile_export_json,
            profile_import_json,
            desktop_toggle_quick_chat,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Ollama Studio Tauri application")
        .run(move |_app_handle, event| {
            if let tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit = event {
                let core_ref = Arc::clone(&shutdown_core);
                tauri::async_runtime::block_on(async move {
                    core_ref.shutdown().await;
                });
            }
        });
}
