# Ollama Studio regression testing

Use this runbook for the implemented features in [roadmap phases 0–9](ROADMAP.md). Phase numbers identify when a feature was introduced. Run the phase 0–5 workflows in the native application as part of phase 6 parity testing. The current Flatpak manifest packages the Electron baseline. Phases 10 onward enter this checklist as their features ship.

## Set up the run

Run from the repository root in a Linux graphical session with Node, pnpm, Rust, the Tauri v2 Linux development dependencies, Git and Ollama. Use an isolated Studio profile. A separate config directory still shares the host's Ollama model inventory, keyring, clipboard, services and harness installations. Use disposable model aliases, test credentials and projects. Reserve a second loopback port for the test daemon and a third for the proxy.

```bash
pnpm install --frozen-lockfile
export STUDIO_QA_DIR="$(mktemp -d)"
export XDG_CONFIG_HOME="$STUDIO_QA_DIR/config"
export XDG_DATA_HOME="$STUDIO_QA_DIR/data"
export XDG_CACHE_HOME="$STUDIO_QA_DIR/cache"
mkdir -p "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME"
git rev-parse HEAD
git status --short
ollama --version
ollama list
ollama ps
flatpak ps --columns=instance,application,pid
ss -ltnp
```

### Run one Studio test window at a time

1. Record any Studio windows, Flatpak instance IDs and listeners already present. Leave those sessions with their owner. Register each QA fixture’s PID, port and profile directory when starting it.
2. Start **one** graphical client for the suite. Reuse its window and profile for navigation, retries, model changes, PTYs and monitor moves. Run terminal-only fixtures alongside it. On a systemd desktop, launch from the repository in the setup shell using the command below. The fixed scope name also prevents starting a second copy of this launcher while the first is active.

   ```bash
   systemd-run --user --scope --unit=ollama-studio-regression -- pnpm tauri:dev
   ```

3. Before a restart, migration, or switch between Tauri, Electron and Flatpak, close the test PTYs and **quit the current window**. For a stop-on-quit test, leave the designated test daemon running until Studio exits, then check its port. Wait for the launcher to return. Check the scope, the recorded inspector/dev-server ports, and the Flatpak instance list. A closed window alone is insufficient: a shell or inspector can keep a listener alive.
4. If teardown stalls, record the failure. Stop the scope **created by this run** with `systemctl --user stop ollama-studio-regression.scope`. For a surviving sandbox, identify the QA package/profile and use `flatpak kill INSTANCE_ID`. Check any separately recorded fixture PID before terminating it. Keep the next GUI launch on hold until the previous QA window, launcher, PTYs and listeners have exited.
5. Use the same scope for the next graphical command, substituting `pnpm dev` or `flatpak run io.github.jemraider21.OllamaStudio` after `--`. For migration, copy the baseline profile **after** the source process exits. Without a user systemd manager, run the launcher in a dedicated foreground terminal, record its PID, and apply the same exit and listener checks.

Before relaunching, `systemctl --user is-active ollama-studio-regression.scope` should report inactive or unknown. Compare `ss -ltnp` and `flatpak ps --columns=instance,application,pid` with the initial inventory. After the last case, repeat these checks and account for every QA fixture and model alias.

Keep the launch log. Reuse the same environment for restart checks. For project and harness tests use `~/repos/some-test-repo`. Inspect its existing contents first. Use a disposable subdirectory for tests that write a project configuration or require a Git commit. For the Maven sample, the expected top-level build file is `pom.xml`. If using a different fixture, record its expected filename.

For every case record the ID, build, platform/display, host/provider, inputs, observed result and **Pass**, **Fail**, or **Not run** with the reason. Record individual subchecks when only part of a row runs. Distinguish real inference, a local protocol fixture, a cached pull and a cold download. Attach a screenshot for layout problems or the terminal error for crashes. Repeat the original reproduction after a fix, then repeat the adjacent workflows. A green build alone cannot establish desktop behavior.

## Phase 0 — Bootstrap and packaging

| ID | Action | Expected observation |
|---|---|---|
| 0.1 | Run the commands below on the checkout being tested. Compare with [the CI workflow](../.github/workflows/ci.yml). | Type checking, both test suites and both frontend bundles succeed. Review warnings separately. |
| 0.2 | Start with the isolated profile. Navigate to Discover, My Models, Chat, Projects & Harnesses, Server & Proxy, and Settings, then quit and reopen. | Each workspace renders and accepts input. Navigation, header, footer and inspector stay visible. No blank screen, native panic or missing IPC handler in the supported workspace. |
| 0.3 | For an Electron release, launch `pnpm dev` and repeat phases 0–5. For a Flatpak release, build in a disposable account with `pnpm flatpak:build`, then launch `flatpak run io.github.jemraider21.OllamaStudio`. Open My Models and launch a project shell. | The candidate package starts under the expected application ID, reaches Ollama, and resolves the shell on the host. Record the package commit and runtime. An already-installed package can smoke-test the environment but cannot certify a new build. |

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm build:web
cargo check --workspace
cargo test --workspace
git diff --check
```

## Phase 1 — Discovery, hosts, providers and model library

| ID | Action | Expected observation |
|---|---|---|
| 1.1 | With Ollama running, compare My Models, the inspector and Loaded on Server with `ollama list`, `ollama show MODEL` and `ollama ps`. Open Hardware & Environment. | Names, quantization, model parameters and running state agree. RAM/VRAM and fit badges use detected hardware. On CPU-only systems, missing GPU data is handled gracefully. |
| 1.2 | Add a named host pointing at the test daemon. Test, select, edit and delete it. Also try an unused loopback port. Select a model on the named host. | Online state includes the daemon version. Offline state offers recovery and navigation still works. The header, picker and runtime actions retain the selected host's name. |
| 1.3 | Search Ollama Library for Gemma 4 and Hugging Face for a GGUF family. Open variants, change filters, try an empty result, then clear the filters. Configure a test OpenAI-compatible provider at the local daemon's `/v1`, test it, inspect discovered models, edit and remove it. With a private registry or keyed provider available, repeat with test credentials and restart. | Variants expose usable model references. GGUF parameter parsing stays responsive. Provider models have the correct origin. Saved secrets remain masked and authentication survives restart. |
| 1.4 | Pull `gemma4:e2b` or the catalog's available roughly 4 GB variant. Record tag, catalog size and transferred bytes. Run a cold pull against an empty **test daemon** model directory, then repeat against its cache. Load it, check Loaded on Server, send a short chat, then unload. | Both pulls reach completion. The cold pull shows byte progress. The app stays alive. The exact model appears in the library and running inventory and answers before unload. |
| 1.5 | Start two distinct pulls, request the same active host/model twice, cancel one, retry and clear finished jobs. Pull a nonexistent model. Exercise the multi-layer and premature-EOF cases in the Rust pull-queue test and TypeScript client/queue tests. | Distinct jobs can proceed independently. A duplicate shares the existing job. Repeated digest updates count once. An error-only frame or EOF before success becomes a failure. Cancellation can be retried and clearing history preserves active work. |
| 1.6 | Copy a model to a QA alias. Inspect it, select it, delete it and refresh. Test the confirmation dialog's cancel and confirm paths. | The alias has the source's metadata. Cancelling preserves it. Confirming removes only the selected alias and clears or replaces the stale selection. |

For the cold-download case, start a second daemon in a terminal that shares the QA directory below. Choose an unused port and allow disk space for the complete model. Add this URL as a named host in Studio and select it before pulling. Keep its cache for the second pull. Stop this daemon after the unload check.

```bash
mkdir "$STUDIO_QA_DIR/cold-models"
OLLAMA_MODELS="$STUDIO_QA_DIR/cold-models" OLLAMA_HOST=127.0.0.1:19486 ollama serve
```

## Phase 2 — Chat Playground

| ID | Action | Expected observation |
|---|---|---|
| 2.1 | Create two chats. Ask for a one-word color, rename, search, pin, switch, restart using the same profile and reopen. Delete a disposable chat. | Messages, names, pin and history survive restart. Selection and search find the correct conversation. |
| 2.2 | Branch from a message, use Jump to parent, edit an earlier prompt and regenerate. Stop during streaming, then send again. Export Markdown and JSON. | Branch and parent are navigable and have the expected history. Editing replaces the intended turn. Stop releases the stream. Both exports include the expected roles, text and attachment metadata. |
| 2.3 | Attach a text file containing only GREEN and ask for its color. With a vision model, attach a solid-color image and ask for its color. Request a table, fenced code and math. Expand thinking, copy code, change inference parameters and compare metrics. | The answer uses the attachment. Markdown, math and code are readable, copy returns the code, and reasoning is separate from the answer. Token counts, TTFT and generation rate appear when supplied. |
| 2.4 | Repeat streaming on a named Ollama host and an OpenAI-compatible endpoint. Exercise OpenAI, OpenRouter, Anthropic and Gemini adapters with local SSE fixtures or disposable credentials. Split a UTF-8 emoji between network chunks, return an error after partial text, end an Ollama response before `done`, and cancel a slow response. | The exact Unicode text survives. Errors retain the provider's message and release the composer. Partial output is retained where applicable. A fresh send works. The native SSE unit tests cover deterministic framing. |

## Phase 3 — Projects and agent harnesses

| ID | Action | Expected observation |
|---|---|---|
| 3.1 | Create Code and Work projects, edit their names/default harnesses, open the inspector and navigate directories. Compare a disposable Git fixture with `git status --short` and check the non-Git sample separately. Remove the project entry. | Tree, branch, changed files and project kind match the chosen root. Removing an entry preserves files on disk. |
| 3.2 | Refresh harness health. Preview Shell, OpenCode, Hermes, Claude Code, Aider and a custom harness. Launch Shell, run `pwd`, then a custom harness with `/usr/bin/pwd`. Test a missing binary. Close and relaunch a session. | Working directory, args, model and host match the preview. Secrets are masked. PTY input, output, exit and session status work. Missing tools show an install hint or actionable launch error. |
| 3.3 | Launch an installed coding agent and ask it to inspect only top-level filenames and name the build tool. Compare directory contents afterward. Preview project config sync, cancel, then apply in a disposable project containing an existing supported config. | The Maven fixture yields Maven. Ordinary launch leaves project configuration alone. The diff matches what is written, unrelated supported settings survive, and no launch-only MCP credentials, bridge ports or temporary skill paths are persisted. |

## Phase 4 — Tuning, proxy, activity and terminal layout

| ID | Action | Expected observation |
|---|---|---|
| 4.1 | Set context, temperature, GPU layers and keep-alive on a QA model. Save a tuned alias, inspect its baked parameters, load it from Server & Proxy, select it in the header, then unload from My Models. | Inspector and running inventory show the correct alias on the correct host. Header, library and server state converge after refresh. |
| 4.2 | Start the inspecting proxy on an unused loopback port. GET `/api/tags` and `/v1/models` through it. Stream a chat through the proxy and route a harness through it. Inspect entries, clear them and stop the listener. | Responses and streaming reach the selected upstream. Request path, response status, model, latency and available usage are visible. The harness preview uses the proxy URL. |
| 4.3 | Open Activity, expand a request/response payload, filter by severity, tail host service logs, then stop tailing. Repeat on a host without readable service logs. | Structured payloads display. Missing journal access produces a recoverable state. Starting or stopping the tail never kills Studio. |
| 4.4 | Launch two terminals, split horizontally and vertically, drag or resize a divider, switch workspaces and return. Copy and paste harmless text, resize the window, then close a pane. | Pane arrangement, active terminal, scrollback and input stay attached to the right sessions. Text refits, clipboard content matches, and closing one session leaves the other usable. |

## Phase 5 — Settings, runtime and daemon management

| ID | Action | Expected observation |
|---|---|---|
| 5.1 | Visit every Settings section. Change a General value, a chat default and a model default. Reopen and inspect their effect in a new chat. Reset the test profile's settings. | Values persist and affect new work as described. Reset restores defaults. Provider and host lists remain usable. |
| 5.2 | Try light and dark presets, create and apply a custom theme, export and reimport its JSON, delete it, and try invalid JSON. Change UI/mono fonts, radius, all four nav positions and minimum/default/maximum UI scale. Try keyboard zoom/reset. | Active controls, menus, text and selection retain contrast. State survives navigation. Invalid input reports an error. At each scale check the viewport in 6.2. |
| 5.3 | Refresh official Linux releases, choose the standard asset for the host architecture, download, install and select it. Launch it with an empty model directory and separate bind port. Query its version, stop it, restore the prior runtime and uninstall the QA runtime. Use a compatible ROCm machine for the ROCm asset. | Download, extraction and activation reach distinct terminal states. The selected binary answers on the test port. Uninstall removes just that installation. |
| 5.4 | Cancel during transfer. On a loopback HTTP fixture, advertise a longer body than is sent, retry the same runtime ID with a valid small archive, then attempt replacement with a corrupt archive. Repeat the Rust runtime replacement regression. | Failure/cancellation is visible, retry is accepted, the installed binary survives a bad replacement, and partial archives are cleaned up. |
| 5.5 | Inspect system service state. Configure Studio-managed Ollama on a spare port and apply the supported queue, timeout, history, GPU and scheduling settings. Inspect the generated override, start, ping and stop. Check auto-start/stop-on-quit by restarting the isolated app. On a **disposable systemd host** also test PolicyKit cancel, start/stop/restart, enable/disable at boot and restoration of original state. | Only the intended daemon changes. Generated environment matches the settings. Status follows the process. A denied service action is recoverable. |

## Phase 6 — Tauri native parity and upgrades

| ID | Action | Expected observation |
|---|---|---|
| 6.1 | Run phases 1–5 using `pnpm tauri:dev`. In particular start a download, stream a chat, run a PTY and tail service logs in one process. Watch the launching terminal. | Native callbacks continue after navigation. No missing Tokio runtime, panic, stale running job or frozen terminal. |
| 6.2 | Maximize, restore, drag-resize and move the native window between available displays. At minimum/default/maximum scale visit all six workspaces with both sidebars open and closed. Inspect the terminal, footer, dropdowns and bottom of long inspectors. | The UI fills the physical client area in both dimensions. No black unused band at the right or bottom, clipped footer, unreadable select options, or unreachable actions. Inspect the **native window** at least once because DOM dimensions alone cannot detect compositor gaps. |
| 6.3 | Close the Electron baseline, copy a **disposable** populated baseline profile, then open the copy with Tauri. Check settings, themes, hosts, projects, daemon config, SQLite chat history/branches and keyring-backed test credentials. Restart again. | Existing data remains usable without re-entry or duplicate records. Repeat using the target package/desktop keyring before an upgrade release. |
| 6.4 | Compare host resolution natively and through Flatpak. Run the Rust host-spawn, hardware, database, PTY, chat and proxy suites. Run `cargo clippy --workspace --all-targets` and `cargo fmt --all -- --check` as separate diagnostics. | Rust behavioral checks pass. Record formatting and lint findings independently from runtime failures. The CI commands are listed in 0.1. |

## Phase 7 — MCP servers, agent skills and tool calls

### Reusable test data

Import this Markdown under **Settings → Agent Skills**. Keep the marker out of every test prompt so a correct response demonstrates skill delivery.

```markdown
---
name: Article QA
description: Identify the source used for a regression check
category: research
---
When asked for the article QA marker, answer COBALT-17.
```

Use the [Game Informer interview](https://gameinformer.com/exclusive-interview/2026/11/19/exclusive-behind-the-romance-rockstar-talks-gtavis-jason-and-lucia) for live web checks. Ask for a web search using the title, then supply the exact URL and ask the model to call the Studio fetch tool and return the byline and the article QA marker. Search ranking may change. Confirm an actual tool execution and independently check the fetched page for **Matt Miller**. A plausible answer alone does not prove that a tool was called.

| ID | Action | Expected observation |
|---|---|---|
| 7.1 | Import a known stdio server in `mcpServers` format and add a Streamable HTTP server. Inspect tools, edit, toggle, export, reopen and delete. Try invalid JSON, a missing executable, an unavailable endpoint and a dummy bearer token. Repeat with a strict HTTP server that requires initialization and the negotiated session/version headers. | Tool names and schemas are discoverable on both transports. A 202 notification response is accepted. SSE events with unrelated IDs are skipped and the matching result is consumed before EOF. Failures are visible and leave other servers usable. Secrets are excluded from export. |
| 7.2 | Import the skill above, create/edit another skill, toggle each, and inspect the launch bundle. Launch before and after disabling one skill. Attempt to delete a starter skill, then delete the custom one. | Enabled skill text reaches the new session. A disabled skill disappears from its prompt and skill directory. Earlier sessions retain their own inputs. Starter skills support disabling. Generated inputs live under an owner-only directory. |
| 7.3 | Enable built-in Web, Filesystem and Git. In the project call search/fetch, list_directory, read_file and search_files. In a disposable Git fixture compare status, diff, staged diff and log with Git. Repeat diff/log in the non-Git sample. | The article can be found and read. File output comes from the chosen workspace. Git output agrees with the CLI. A Git command failure produces a tool error. Run the checked-in filesystem boundary test as well. |
| 7.4 | Set a test server to Always approve. Trigger a tool call, inspect its arguments, click **Deny**, repeat and click **Approve & Run**. Try auto-run and a mutating tool on a harmless fixture with approval set to mutating. Stop a pending approval. Open the saved chat and inspect tool cards and results. | Denial does not execute the tool. Approval executes it once and feeds its output back to the model. Cancellation releases the stream. Status and result survive reloading the chat. |
| 7.5 | Mute a server and skill in one chat, open a second chat, return to the first, then reload. Send once with everything muted and once with the selected server and skill enabled. | Toggles stay with their chat. Muted tools are absent from the model request. The enabled tool is callable and its skill influences the answer. |
| 7.6 | Run the article prompt in Chat Playground, OpenCode, Claude Code and Hermes against local Gemma. Use Studio's launch configuration, project directory and selected host. Test with a tuned 32K alias for OpenCode and a 64K or larger context for a Hermes version requiring it. Inspect the tool record and final answer. | Each supported client retrieves the byline through Studio MCP and returns the independent skill marker. OpenCode 2 uses `mcp.servers`. Hermes uses the selected local endpoint. Record CLI version, context and any managed-profile restrictions. |
| 7.7 | Launch Aider with the same skill and ask only for the marker. In Project Shell run `pwd`, inspect the nonsecret skill file and call `tools/list` at the exported bridge URL. Compare launch and opt-in project-sync previews. | Aider receives the read-only skill and returns the marker. Shell receives `OLLAMA_STUDIO_SKILLS_FILE` and a workspace-scoped `OLLAMA_STUDIO_MCP_BRIDGE_URL`. Aider and custom clients receive the MCP config path. Record native MCP execution only for a client that actually calls a tool. Project-sync output excludes temporary launch data. |

For a deterministic transport check run `cargo test --workspace http_mcp_initializes_session_and_reads_matching_sse_before_eof`. For GUI approvals, a local model may choose another tool. Limit the chat to one fixture tool that returns a known token. Compare the approved response with that token and check the fixture's call count after denial. The server below needs only Python 3. Save it under the QA directory as `echo_mcp.py` and configure a stdio server with command `python3` and the **absolute** script path as its only argument.

```python
import json
import sys

ready = False
for line in sys.stdin:
    req = json.loads(line)
    method = req.get("method")
    if "id" not in req:
        if method == "notifications/initialized":
            ready = True
        continue
    response = {"jsonrpc": "2.0", "id": req["id"]}
    if method == "initialize":
        response["result"] = {
            "protocolVersion": req["params"]["protocolVersion"],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "regression-echo", "version": "1"},
        }
    elif ready and method == "tools/list":
        response["result"] = {"tools": [{
            "name": "qa_echo", "description": "Return a fixed test token",
            "inputSchema": {"type": "object", "properties": {}},
        }]}
    elif ready and method == "tools/call" and req["params"]["name"] == "qa_echo":
        with open(__file__ + ".calls", "a", encoding="utf-8") as log:
            log.write("qa_echo\n")
        response["result"] = {"content": [{"type": "text", "text": "QA-STAMP-163"}]}
    else:
        response["error"] = {"code": -32601, "message": "Unsupported or uninitialized"}
    print(json.dumps(response), flush=True)
```

## Phase 8 — Smart Model Library and `ollama launch` harness suite

| ID | Action | Expected observation |
|---|---|---|
| 8.1 | Populate an Ollama host with at least one multimodal/vision model, one text-embedding model (e.g. `nomic-embed-text`), one standard or coding LLM, and one tuned alias (e.g. `-32k` or baked `num_ctx`). In **My Models**, switch between **By Type**, **By Family**, and **Flat** views, collapse and re-expand a group header, and click **Refresh**. | Models group under their expected LM Studio–style roles (**LLM**, **Vision / Multimodal**, **Reasoning / Thinking**, **Text Embedding**, **Reranker / Decision**, **Drafter / Speculative**) and normalized families. Group model counts and disk subtotals sum to the library total. Repeated refreshes reuse digest-cached `/api/show` metadata and stay responsive even if a single model inspection fails. |
| 8.2 | Compare inline capability tags (`Vision`, `Tools`, `Thinking`, `Reasoning`, `Embedding`, `Code`, `Completion`, `Tuned Variant`) on each row and in the right-hand **Model Inspector** against `ollama show MODEL`. Toggle single and combined multi-select filter pills (e.g. `Vision` + `Tools`, `Loaded Only`, `Fits in VRAM`, `Tuned Variants`) with and without text search, click **Clear**, then click **Use** on a model. | Displayed badges agree with `/api/show` and architecture heuristics. Multi-select filters apply AND semantics, pill counts match the installed list, impossible combinations show the recoverable empty-filter state, **Clear** restores the full list, and **Use** retains the model's resolved capabilities on the active selection. |
| 8.3 | Open **Projects & Harnesses** and refresh **Harness Health**. Inspect all built-in harnesses, including **Codex CLI**, **OpenClaw**, **DeepSeek Harness (`dsh`)**, **Factory Droid**, **Pi / Oh My Pi**, **Cline CLI**, and **Goose**. In **Direct** mode, inspect launch previews against a local Ollama model, an active inspecting proxy, and a Cloud provider. Test **Pi / Oh My Pi** detection when only `omp` (not `pi`) is on `PATH`. | All 12 built-in harnesses appear with accurate installed status, versions, and install hints. Each adapter injects its dedicated ephemeral environment variables (`CODEX_MODEL`, `OPENCLAW_MODEL`, `DSH_MODEL`, `DROID_MODEL`, `PI_MODEL`, `CLINE_MODEL`, `GOOSE_PROVIDER`/`GOOSE_MODEL`), proxy-aware endpoints, and masked secrets. Codex CLI passes local Ollama provider config overrides only for Ollama hosts. **Pi / Oh My Pi** resolves and launches `omp` when `pi` is absent. |
| 8.4 | With an Ollama model selected, choose a harness supporting `ollama launch` (e.g. OpenCode, Claude Code, Hermes, or Codex CLI), toggle **Direct** → **`ollama launch`** in the harness toolbar, and inspect **Launch Preview**. Switch to a Cloud provider model or **Project Shell**. Launch an installed harness (or a disposable `ollama` shim) in `ollama launch` mode with a tuned model alias and active MCP/Skills. | The `ollama launch` toggle appears only for compatible harnesses on an Ollama host and falls back to **Direct** for Cloud providers, Goose and Project Shell. Preview and PTY execution run `ollama launch <tool> --model <tag>` in the project root with proxy-aware `OLLAMA_HOST`, tuned `OLLAMA_CONTEXT_LENGTH`/`OLLAMA_NUM_CTX`, and `OLLAMA_STUDIO_MCP_*` / `OLLAMA_STUDIO_SKILLS_*` env vars, without writing project config files. |
| 8.5 | On a loopback Ollama fixture, serve two tags from the same Gemma family. Return `["completion"]` for one and `["completion","vision","tools"]` for the other. Give only the second tag a baked `num_ctx`, with no parent or naming hint. Apply Vision, Tools and Tuned Variants separately and together. Then combine Vision with an embedding-only model’s Embedding facet and clear. | The text-only tag stays under LLM. Each of the three positive filters reports one match and selects the multimodal tag. The impossible intersection returns zero. Clear restores all rows. |
| 8.6 | Count POSTs to `/api/show` across two inventory reads. Use one stable digest, one tag with no digest that gains Tools on the second read, and a third tag whose inspection fails. Then change the stable tag’s digest. | The stable tag is inspected once until its digest changes. The undigested and failed tags are retried on refresh. Tools updates, and all tags remain listed. |
| 8.7 | Compare passthrough names with the installed CLI’s `ollama launch --help`. Select Goose on Ollama 0.40.19. Launch Codex in **Direct** mode from the designated project, using a local Gemma alias with baked `num_ctx 32768`. Ask it to reply only PINE. | Goose offers Direct. Codex opens its terminal without a provider configuration error and returns PINE. Record the CLI version and actual context if inference fails. |

For deterministic unit coverage of Phase 8 classification, multi-facet filtering, and all `ollama launch` harness specs (direct and passthrough), run:

```bash
cargo test --workspace classifies_model_roles_and_capabilities
cargo test --workspace explicit_capabilities_override_family_and_baked_context_marks_a_variant
cargo test --workspace caches_show_only_for_tags_with_a_digest
cargo test --workspace builds_opencode_and_hermes_specs_properly
pnpm test src/renderer/src/features/library/modelClassification.test.ts
```

## Phase 9 — Linux desktop UX, live hardware telemetry and automation

| ID | Action | Expected observation |
|---|---|---|
| 9.1 | Press `Ctrl+K` (or click **Commands** in the top header). Filter by a model name, workspace tab, recent chat, project, and theme; navigate with `↑`/`↓` and press `Enter`, then test `Esc`. Trigger **Unload All Loaded Models** and **Start/Stop Inspecting HTTP Proxy** from the palette. | Palette opens instantly, filters across all categories, executes the selected command, closes cleanly, and leaves focus/inputs usable. |
| 9.2 | Verify the System Tray icon appears on your Linux desktop panel (GNOME AppIndicator / KDE StatusNotifier). Enable **Settings → General → Minimize to Tray on Window Close**, click the main window close button, then use Tray → **Open Ollama Studio**, **Unload All Loaded Models**, **Start / Stop Managed Ollama**, and **Quit Ollama Studio**. | Closing the window hides Studio to the tray while keeping background services alive. Tray actions reopen the window, unload models, toggle the managed daemon, and cleanly terminate on **Quit**. On desktop sessions without a StatusNotifier host, Studio logs a warning and continues running normally. |
| 9.3 | Open the **Quick-Chat Overlay** via the header bolt button, `Alt+Space`, `Ctrl+K → Open Quick-Chat Overlay`, or Tray → **Quick Chat Overlay**. Verify it pre-selects a loaded model, send a short prompt, copy the reply, and click **Open in Chat** (in-app) or inspect the saved session in **Chat Playground**. | Quick-Chat streams tokens live, saves the conversation to SQLite history, and hides cleanly when closed or dismissed with `Esc`. |
| 9.4 | Open **Server & Proxy → Loaded Models & Tuning** and inspect the **Live GPU Telemetry & Smart VRAM Guard** panel and the bottom status bar while loading a model and generating a response. Click **Sample** and **Unload All**. Test on both a GPU host and a CPU-only host if available. | Sparklines update live for GPU utilization, VRAM, temperature, and power draw; the status bar shows compact GPU telemetry; and CPU-only hosts degrade gracefully to System RAM telemetry without errors. |
| 9.5 | In **Settings → General**, enable **Game-Mode Auto-Unload** and **Desktop Idle Auto-Unload** (with a short threshold on a test profile). Confirm settings persist across restart, and run the Rust auto-unload policy and parser unit tests below. On a Linux desktop with `gamemoded`, start a `gamemoderun` session while a model is loaded. | Policy triggers eject loaded Ollama models, log an entry in **Activity** and **Last Auto-Unload**, and honor the cooldown window without repeated unload spam. |
| 9.6 | Configure a custom theme, a non-default host with an `Authorization` header, a custom MCP server with a keyring secret, a custom skill, and a custom harness. Click **Settings → General → Copy JSON / Download .json**, inspect the exported JSON, then import it into a fresh isolated profile (`STUDIO_QA_DIR`). | Exported JSON contains zero API keys, keyring tokens, or `Authorization` headers. Importing into a clean profile restores themes, settings, hosts, MCP servers, skills, custom harnesses, daemon config, and proxy config, displaying an accurate restore summary. Invalid JSON reports a clear error without corrupting existing config. |

For deterministic unit coverage of Phase 9 NVIDIA CSV telemetry parsing, Game-Mode / process detection, idle & Game-Mode auto-unload policy evaluation, and secret-free profile export/import round-trip, run:

```bash
cargo test --workspace telemetry::tests
cargo test --workspace profile::tests
```

## Finish the run

Follow the [single-window teardown](#run-one-studio-test-window-at-a-time), including on failure or interruption. Stop test streams, PTYs, fixtures, managed daemons and proxies. Uninstall the QA runtime and remove only the aliases created for this run. Compare the final `ollama list`, service state and project files with the initial inventory. Quit Studio and verify that configured stop-on-quit behavior took effect. Keep the pass/fail record and reproduction steps with the change being tested. Identify remaining platform, credential and hardware checks before calling a release verified.

## Verification record — 2026-11-30, Linux

| Area | Observed result |
|---|---|
| Build and test gates | TypeScript type checking, desktop and web builds, 65 frontend tests and 23 Rust tests passed. Cargo check and Clippy completed. Clippy emitted warnings. The workspace Rust formatting check failed in the same 12 files on both the candidate and the clean baseline at `64d38fd`. |
| Native workflows | The 24-scenario pass exercised navigation, model management, chat, projects, terminals, proxy, settings and runtime management. A subsequent 23-scenario smoke pass completed after fixes. Targeted checks confirmed inline and display math, fenced code, thinking expansion and the exact copied code on the native clipboard. |
| Downloads and inference | A separate daemon downloaded the 4.59 GB `gemma4:e2b` into an empty cache, reused it for a second pull, loaded it, identified a red image and unloaded it. The official Linux amd64 Ollama v0.40.19 runtime downloaded, installed, started, stopped and uninstalled. |
| Display and packaging | Tested all four navigation positions and 85%, 100% and 140% zoom. In a fullscreen native Projects view the screen, WebKit viewport and root measured 1920 × 1080, with the footer at the bottom-right pixel. A locally built Electron Flatpak reached the host daemon and opened a shell in the designated project. That package smoke preceded the final chat rendering and clipboard fixes. A copied Electron profile retained its navigation setting, host, project and chat after native startup. |
| Providers and harnesses | Local HTTP fixtures exercised all four cloud adapters, including fragmented and truncated streams. Chat Playground, OpenCode, Claude Code and Hermes used the supplied article and returned the imported skill marker with local Gemma. Aider returned the skill marker. Project Shell received its scoped configuration, and the Git fixture matched the host CLI. Native approval and denial, HTTP authentication failure, missing stdio executable and redacted export were also exercised. |

Outstanding release checks include credentialed cloud and private-registry access, system-wide service and boot changes on a disposable host, historical packaged upgrades with keyring data, alternate GPU/CPU configurations, and moving between physical monitors. The Flatpak check above covered launch and host integration. Full Electron workflow parity and a packaged rerun of the final chat fixes remain open.

## Phase 8 verification — 2026-11-30, Linux

Tested with `pnpm tauri:dev`, Ollama 0.40.19, Codex CLI 0.172.0 and the project at `~/repos/some-test-repo`.

- **My Models.** Exercised grouping, collapse/expand, inspector selection, Use, Refresh, search, combined filters and Clear against local Gemma. A six-model loopback fixture produced six type groups, four family groups and one flat table. Vision selected only the multimodal Gemma variant. A separate fixture verified digest reuse, refresh with missing digests, and continued inventory access after a failed inspection.
- **Harnesses.** Checked health and both requested launch modes for all 12 built-ins. Verified local proxy routing, 32K context propagation and cloud direct-mode fallback in previews for all seven new adapters. A real Codex PTY reached its prompt. A separate ephemeral Codex invocation using the same provider settings returned PINE with a local 32K Gemma alias. The base model’s 4K context was too small for this Codex request.
- **Process execution.** Disposable executables verified the actual passthrough argument order, selected model, host and working directory, and the direct Pi fallback to `omp`. Live inference with the other six new harness clients and paid cloud providers remains unverified.
- **Automated gates.** All 68 frontend tests and 26 Rust tests passed. Type checking and the desktop and web builds passed.

## Full run — 2026-11-30, Phase 8 working tree

Tested on Linux/COSMIC at `54ad84e` with the working-tree fixes. The native shell used `pnpm tauri:dev`. Electron and a locally built Electron Flatpak were also exercised. Hardware included a Radeon RX 7900-series GPU and three 1920 × 1080 displays. A disposable Ubuntu systemd VM provided a CPU-only environment and service control. The host service stayed active. This record includes failed and partial cases.

| ID | Result | Fresh observation |
|---|---|---|
| 0.1 | Pass | Frozen install, type checking, both bundles, Cargo check, 70 frontend tests, 26 Rust tests and the diff whitespace check passed. |
| 0.2 | Pass | Opened all six workspaces, quit and reopened the isolated profile. The final scoped launcher exited on window close. |
| 0.3 | Partial | Electron ran the phase 0–5 scenario suite. Tuned model loading and chat editing passed on targeted reruns. The candidate Flatpak reached Ollama and opened a host shell in the Maven project. A separate cold Electron download was started; its complete pull/load cycle was verified only in Tauri. |
| 1.1 | Pass | Gemma inventory, quantization, running state and hardware fit were checked. The hardware backend also ran inside the VM and returned zero GPUs and CPU fit. |
| 1.2 | Pass | The online, offline, edit, delete and named-host selection checks passed. |
| 1.3 | Pass | Gemma catalog search recovered from an empty result. Hugging Face GGUF variants resolved. A keyed loopback provider authenticated after reloading its native profile. |
| 1.4 | Pass | A fresh daemon pulled the 4.59 GB Gemma model, reused the cache on retry, loaded it, answered “Red” for a solid red image and unloaded. |
| 1.5 | Pass | Two distinct jobs, duplicate suppression, cancellation, retry, active-job preservation, layer accounting and error-only/premature termination were exercised. |
| 1.6 | Pass | A disposable alias could be copied, inspected, selected and removed. Exercised both confirmation outcomes using controlled dialog responses. |
| 2.1 | Pass | The renamed, pinned chat was searchable after reload; the disposable chats could be deleted. |
| 2.2 | Pass | Streamed, branched, jumped to parent, edited, regenerated, exported Markdown/JSON and stopped a stream. The Electron attachment/edit check passed on rerun. |
| 2.3 | Pass | The attached text yielded GREEN and the image yielded red. Rendering checks covered a table, code, inline/display math, expandable thinking, copied code and completion metrics. |
| 2.4 | Partial | Checked local cloud-adapter fixtures, fragmented Unicode, provider errors, premature EOF, cancellation and a subsequent send. Retention of already-rendered text after a mid-response provider error was not independently asserted. |
| 3.1 | Pass | Code/Work creation and edits, directory listing, Git status and non-Git behavior passed. Deleting the project entry preserved its directory. |
| 3.2 | Pass | Checked harness health, custom `pwd`, Shell, the launch previews and a missing executable. Closing an interactive Electron shell had left the PTY bridge alive; the bridge now exits and has an automated regression test. |
| 3.3 | Pass | Local Codex identified Maven from the designated project. The sync preview left the existing fixture config alone. Apply matched the preview and preserved an unrelated setting. |
| 4.1 | Pass | Baked context, temperature and GPU-layer count were inspected on a temporary alias. The alias loaded, appeared in the header and was ejected from My Models. |
| 4.2 | Pass | Both inventory endpoints and a streaming chat traversed the proxy. A harness preview used the proxy URL; traffic entries could be cleared and the listener stopped. |
| 4.3 | Pass | Exercised activity payload expansion, severity filtering and service-log tail start/stop. A simulated unreadable journal returned control without terminating Studio. |
| 4.4 | Partial | Both split directions, divider dragging, workspace switching and pane close passed. On the final terminal clipboard check, Copy All Output did not reproduce the pasted token after the clipboard was independently cleared. Code-block copying passed separately. |
| 5.1 | Pass | General, chat and model defaults persisted. A new chat received the saved system prompt, context and temperature. Reset restored defaults. |
| 5.2 | Partial | Checked fonts/radius persistence, theme creation, import/export, invalid JSON, four nav positions and three scale values. Readability of every menu in both light and dark presets was not individually verified. |
| 5.3 | Pass | Installed, started, queried, stopped and uninstalled the official amd64 runtime. ROCm initially failed because its archive contained libraries only. After pairing it with the same release’s base archive, the ROCm runtime passed in both Tauri and Electron. |
| 5.4 | Pass | Exercised truncated transfer, cancellation and retry. A corrupt replacement preserved the existing executable in both desktop backends. |
| 5.5 | Pass | Verified nondefault daemon environment and copied override. Auto-start on a spare port originally depended on the active model host; after correction the managed daemon started and stopped on window close. Studio exercised denied authorization, stop/start/restart and boot enable/disable against the guest service; the original guest state was restored. |
| 6.1 | Pass | Ran overlapping pulls, a real chat, a project shell and the journal tail in one Tauri process while switching workspaces. |
| 6.2 | Pass | Checked all six workspaces at 85%, 100% and 140% with sidebar toggles. Moved the native fullscreen surface across physical output origins 0, 1920 and 3840. An X11 native-window capture also showed the rendered app filling the maximized area. |
| 6.3 | **Fail** | The copied Electron profile preserved its host, navigation, project, daemon config, system prompt, pinned chat and branch. The keyed provider authenticated in Electron; the same provider in the copied Tauri profile returned HTTP 401. Credential continuity across a packaged upgrade remains unverified. |
| 6.4 | Partial | Native and Flatpak host integration and the Rust suites passed. Clippy completed with four warnings. The workspace formatting check still reports differences in 12 Rust files. |
| 7.1 | Pass | Tested stdio, strict session-based HTTP, authenticated/unauthenticated HTTP, malformed imports, missing binaries and redacted export. The checked-in SSE transport regression passed. |
| 7.2 | Pass | Imported, edited, disabled and deleted a skill; verified a disabled skill disappeared from the next bundle and remained in the earlier one. The bundle root had mode 0700. Starter-skill deletion was rejected. |
| 7.3 | Pass | Search and fetch reached the supplied interview. File operations used the project root. Git status, both diffs and log matched the disposable fixture; non-Git errors were surfaced. |
| 7.4 | Pass | Native approval and denial controls worked. A mutating fixture recorded zero calls after denial, exactly one after approval, and no additional call after stopping a pending approval. Stored tool status was read back. |
| 7.5 | Pass | The original chat retained its tool/skill mutes across switching and reload. A second chat had its own defaults. Fixture requests distinguished muted and enabled capabilities. |
| 7.6 | Partial | Playground, Claude Code and Hermes returned Matt Miller and COBALT-17. OpenCode fetched the article but missed the skill marker with the original prompt; it returned both when directed to the supplied skill file. The original prompt is not a consistent pass. |
| 7.7 | Pass | Aider returned the skill marker. Shell received the workspace-scoped bridge and skill file. Project sync excluded session-only configuration. |
| 8.1 | Pass | The six-role fixture produced six type groups, four family groups and one flat table. Navigation, refresh, collapse and recovery from a failed inspection were exercised. |
| 8.2 | Pass | Checked single and combined facets, counts, tuned and text-only classifications, empty-state recovery, inspector selection and Use. |
| 8.3 | Pass | Verified all 12 definitions and health results, direct previews for all seven new adapters, proxy and cloud routing, plus an actual PTY using an `omp` fixture. |
| 8.4 | Pass | Checked the Codex toolbar preview and direct-only Shell/Goose behavior. An instrumented passthrough executable observed the expected arguments, model, host and working directory. Cloud fallback was exercised through the native preview. |
| 8.5 | Pass | Explicit completion-only metadata kept the text-only model out of Vision. The baked-context model counted once. An impossible filter intersection cleared correctly. |
| 8.6 | Pass | Verified stable digest reuse, retry without a digest, refreshed capabilities, continued inventory after inspection failure and invalidation after a digest change. |
| 8.7 | Pass | Compared passthrough availability with Ollama 0.40.19. Codex CLI 0.172.0 opened successfully and returned PINE with a 32K local alias. |

At teardown the test scope was inactive, the QA Flatpak instances and listeners were gone, and the system daemon had only the original `gemma4:e2b` installed with no models loaded.
