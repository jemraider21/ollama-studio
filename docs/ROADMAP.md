# Ollama Studio — Development Roadmap

> **Progress:** **6 of 17 phases completed** (Phases 0–5 shipped on the Electron baseline — tagged `phase-5-last-electron-impl-commit`; Phases 6–16 planned, starting with the Rust native migration)  
> See [SPEC.md](SPEC.md) for the software architecture and technical specification.

---

## Completed Phases (Electron Baseline)

### Phase 0 — Project Bootstrap & GitHub Setup (`phase-0`)
- [x] Initialize repository and push to public GitHub (`jemraider21/ollama-studio`)
- [x] Scaffold Electron + React 19 + TypeScript + Vite (`electron-vite`) + Tailwind CSS v4 desktop shell
- [x] Configure TypeScript strict typechecking, Vitest test suite, and baseline GitHub Actions CI (`.github/workflows/ci.yml`)
- [x] Add initial Flatpak manifest skeleton (`io.github.jemraider21.OllamaStudio`) and XDG directory support

### Phase 1 — Ollama Core, Model Library & Discovery (`phase-1`)
- [x] Zero-import auto-discovery of existing local Ollama installations and installed models (`/api/tags`, `/api/show`, `/api/ps`)
- [x] Multi-host Ollama profile manager (local + remote LAN/homelab hosts) with live ping/version checks
- [x] Local Model Library (`My Models`) with Load, Unload, Delete, Copy, and Model Inspector
- [x] Linux GPU VRAM & system RAM hardware detection (`nvidia-smi`, `rocm-smi`, `/sys/class/drm`) with model fit badges
- [x] Concurrent Pull Queue with live progress bars, layer status, and cancellation
- [x] Pluggable Model Providers: built-in **Ollama Library (`ollama.com`)**, **Hugging Face GGUF (`hf.co`)**, custom registries, OpenAI-compatible endpoints, and Cloud AI APIs (**OpenAI**, **Anthropic**, **Google Gemini**, **OpenRouter**) with `safeStorage`-encrypted API keys

### Phase 2 — Chat Playground (`phase-2`)
- [x] SQLite-backed multi-session chat persistence with search, pinning, renaming, and deletion
- [x] Conversation branching, message editing/re-running, regeneration, and Markdown/JSON export
- [x] Unified streaming engine across local Ollama, remote Ollama, and Cloud AI models
- [x] Collapsible Thinking / Reasoning blocks, GitHub-flavored Markdown, code copy buttons, and LaTeX math rendering
- [x] Multimodal image and text/code file attachments
- [x] Per-message telemetry (TTFT, generation tok/s, token counts) and inference parameter controls

### Phase 3 — Projects & Harnesses Workspace (`phase-3`)
- [x] Bionic-style **Code** and **Work** project workspaces with Git status & file-tree inspection
- [x] Pluggable Harness Adapter registry with built-in **OpenCode**, **Hermes Agent**, **Aider**, **Claude Code**, **Project Shell**, and custom CLI harness builder
- [x] Embedded `xterm.js` + `node-pty` terminal sessions with automatic Flatpak `flatpak-spawn --host` host-binary bridging
- [x] Ephemeral env/flag configuration injection by default plus opt-in **Write to Project Config** with diff preview
- [x] Harness binary health detection, version probing, and install hints

### Phase 4 — Server & Proxy, Model Tuning, Activity Console & Tiling Panes (`phase-4` / `v1.0.0`)
- [x] Dedicated **Loaded Models & Tuning** workspace in **Server & Proxy** with per-model parameter tuning, model-default resolution, and saving tuned model variants
- [x] **Loaded on Server** section in the unified model picker + Load/Unload actions across Header, My Models, and Server views
- [x] Local inspecting HTTP proxy (`/api/*` and `/v1/*`) with live Traffic Inspector, token/latency metrics, and one-click harness routing
- [x] LM Studio–style **Developer Activity Console** (`[DEBUG]`/`[INFO]`/`[OK]`/`[WARN]`/`[ERROR]`) with expandable inline JSON request/response payloads and live host `journalctl -u ollama` tailing
- [x] Drag-and-drop **recursive binary tiling split panes** in **Projects & Harnesses** with resizable dividers and native Linux/Wayland clipboard copy/paste

### Phase 5 — Application Settings, Appearance Studio, Runtime Manager & Daemon Controls (`phase-5` / `phase-5-last-electron-impl-commit`)
- [x] Full LM Studio–style Settings suite (**General**, **Appearance & Themes**, **Chat**, **Model Defaults**, **Ollama Runtime**, **Providers & API Keys**, **Ollama Hosts**, **Developer**, **Hardware & Environment**)
- [x] **Appearance Studio**: 16 balanced built-in themes (8 Dark + 8 Light), live Custom Theme Editor with JSON import/export, UI & monospace font controls, 4-way dockable navigation rail (`left`/`right`/`top`/`bottom`), corner radius presets & `0–20px` slider, and global **UI Element Scaling** (`85%`–`140%` via Electron zoom factor + `Ctrl +/-/0`)
- [x] **Ollama Runtime Manager**: browse, download, extract, switch, and uninstall official Linux Ollama releases (Standard & ROCm) directly from GitHub
- [x] Expanded **Local Daemon & Tuning**: Linux `systemd` (`ollama.service`) boot enable/disable & start/stop/restart controls via PolicyKit, Studio-managed auto-start/quit lifecycle toggles, power-user server tuning (`OLLAMA_GPU_OVERHEAD`, `OLLAMA_SCHED_SPREAD`, `OLLAMA_MAX_QUEUE`, `OLLAMA_LOAD_TIMEOUT`, `OLLAMA_KEEP_ALIVE`, `OLLAMA_NOHISTORY`), and a collapsible `systemd` `override.conf` generator

---

## Planned Phases (Rust-Native Architecture)

### Phase 6 — Rust-Based Native Implementation
- [x] **Rust Backend Core (`ollama-studio-core`):** Rewrite Main Process subsystems in Rust — async Ollama/Cloud streaming engine (`reqwest`/`tokio`), inspecting HTTP proxy (`axum`/`hyper`), SQLite persistence (`rusqlite`/`sqlx`), embedded PTY harness manager (`portable-pty` + Linux `flatpak-spawn --host` bridge), hardware/GPU telemetry, OS daemon/boot controllers (`systemd`/PolicyKit), Ollama runtime downloader, and OS keyring secret storage (`secret-service` / `keyring`)
- [x] **Desktop Shell Migration:** Transition away from Electron to **Tauri v2** (reusing the React 19 + TypeScript + Tailwind CSS v4 frontend with dramatically lower RAM footprint, faster startup, and much smaller binaries) or a fully native GPU-accelerated Rust UI, maintaining full feature parity with Phases 0–5
- [x] **Zero-Friction Upgrade Compatibility:** Preserve 100% compatibility with existing XDG config files (`settings.json`, `daemon.json`, `config.json`), SQLite chat/project databases, custom themes, and the `io.github.jemraider21.OllamaStudio` Flatpak App ID
- [x] **Rust Test & CI Integration:** Add `cargo test`, `cargo clippy`, and `cargo fmt --check` alongside frontend typecheck/Vitest checks in GitHub Actions CI

### Phase 7 — MCP Servers, Agent Skills & Built-in Defaults
- [x] **MCP Server Manager (Settings & Runtime):** Add, edit, toggle, and health-check Model Context Protocol (MCP) servers over **stdio** (Flatpak `flatpak-spawn --host` aware) and **Streamable HTTP / SSE**, with keyring-encrypted credentials and one-click `mcp.json` import/export
- [x] **Agent Skills Manager:** Create, toggle, edit, and import `SKILL.md` / Markdown skill bundles that inject specialized instructions, workflows, and tool guidance
- [x] **Built-in Default Tools & Starter Skills:** Ship ready-to-enable defaults so models immediately gain Internet access and practical tools out of the box — **Web Search & URL Fetch**, **Workspace Filesystem Reader**, **Git Status/Diff Inspector**, and curated starter skills (research, code review, summarization, structured extraction)
- [x] **Native Tool Calling, Approvals & Harness Bridge:** Execute MCP tool calls natively during Chat Playground streaming with collapsible tool-call/result cards, inline Approve/Deny prompts, per-chat MCP/skill toggles, AND automatically pass enabled MCP servers (including a localhost Streamable HTTP MCP bridge for built-in tools) and Agent Skills into launched agent harnesses (Claude Code, OpenCode, Aider, Hermes & Shell)

### Phase 8 — Smart Model Library & Full `ollama launch` Harness Suite *(Next Up)*
- [ ] **My Models Role Groupings (LM Studio–Style):** Group downloaded models by role/architecture (**LLM**, **Vision / Multimodal**, **Reasoning / Thinking**, **Text Embedding**, **Reranker / Decision**, **Drafter / Speculative**), with toggles for Group by Type, Group by Family (`qwen`, `gemma`, `llama`, `deepseek`, etc.), or Flat List
- [ ] **Capability Badges & Multi-Facet Filters:** Automatically inspect `/api/show` capabilities and metadata to display inline tags (`Vision`, `Tools`, `Thinking`, `Reasoning`, `Embedding`, `Code`, `Completion`, `Tuned Variant`) with multi-select capability filter pills (`Vision`, `Tools`, `Thinking`, `Embedding`, `Loaded Only`, `Fits in VRAM`, `Tuned Variants`)
- [ ] **Full `ollama launch` Harness Coverage:** Add built-in adapters with dedicated ephemeral launch environment variables, CLI flags, health checks, and install hints for all remaining `ollama launch` integrations — **Codex CLI (`codex`)**, **OpenClaw (`openclaw`)**, **DeepSeek Harness (`dsh`)**, **Factory Droid (`droid`)**, **Pi / Oh My Pi (`pi` / `omp`)**, **Cline CLI (`cline`)**, and **Goose (`goose`)** — plus an optional direct `ollama launch <tool> --model <tag>` passthrough mode

### Phase 9 — Linux Desktop UX, Live Hardware Telemetry & Automation
- [ ] **Command Palette (`Ctrl+K`):** Instant keyboard launcher to load/unload models, switch tabs/projects/chats, toggle proxy/daemon, or apply themes
- [ ] **System Tray & Minimize-to-Tray:** Background tray icon keeping Ollama Studio, proxy, and managed daemon accessible with quick actions (loaded models list, Unload All, Start/Stop Daemon, Open Studio, Quit)
- [ ] **Global Quick-Chat Overlay:** Spotlight/Raycast-style floating mini-chat summoned from anywhere on the Linux desktop via a configurable global hotkey using your loaded model
- [ ] **Live GPU Telemetry & VRAM Graphs:** Real-time sparklines for GPU utilization, VRAM consumption, temperature, and power draw (`nvidia-smi` / `rocm-smi` / `/sys/class/drm`) in **Server & Proxy** and the status bar
- [ ] **Smart GPU Idle & Game-Mode Auto-Unload:** Automatically eject loaded models after desktop idle or when launching fullscreen games / Linux `gamemode` so VRAM is freed immediately
- [ ] **Settings Profile Export / Import:** Portable JSON backup & restore of themes, model defaults, MCP/skill definitions, custom harnesses, hosts, and daemon tuning (excluding encrypted secrets)

### Phase 10 — Ollama-Native Power Tools, Modelfile Studio & Remote Fleet
- [ ] **Visual Modelfile Editor & Builder:** Inspect and edit any installed model's Modelfile (`SYSTEM`, `TEMPLATE`, `PARAMETER`, `ADAPTER` LoRAs) with live `/api/create` build progress
- [ ] **Local GGUF / Safetensors Importer:** Drag-and-drop local `.gguf` files directly into Ollama without manual CLI Modelfile authoring
- [ ] **Model Update Checker, Registry Push & Ollama Cloud:** Detect upstream updates for installed models ("Update Available" badge), push custom Modelfile builds via `POST /api/push`, and first-class handling of `:cloud` tags
- [ ] **One-Click Apply to `ollama.service`:** Write `/etc/systemd/system/ollama.service.d/override.conf`, run `systemctl daemon-reload`, and restart `ollama.service` in a single PolicyKit-authenticated step
- [ ] **Model Disk & Cache Manager:** Inspect `OLLAMA_MODELS` blob storage usage, clean orphaned/duplicate layers, and assist with migrating model storage directories
- [ ] **Remote SSH Tunnel Manager & Multi-Host Failover:** Built-in `ssh -L` tunnel profiles for connecting securely to remote homelab GPU servers plus automatic fallback rules (e.g. local GPU → homelab host → cloud API)

### Phase 11 — Chat Evaluation, Structured Outputs, Local RAG & Voice
- [ ] **Side-by-Side Model Compare ("Arena" Mode):** Send a single prompt to two models simultaneously to compare response quality, TTFT, and tok/s side by side
- [ ] **Built-in Model Benchmark Suite:** Standardized local benchmarks (coding, reasoning, JSON adherence, long-context recall) with saved hardware leaderboards
- [ ] **Batch Prompt / Dataset Runner:** Run CSV or JSONL prompt datasets through models with concurrency controls and export structured results for evaluation and regression testing
- [ ] **Structured Output / JSON Schema Builder:** Visual JSON Schema editor backed by Ollama's native `format` JSON-grammar constraint to author, validate, and export guaranteed structured outputs
- [ ] **Local RAG / Document & Folder Chat:** Attach PDFs, Markdown, or local code folders indexed with Ollama `/api/embed` (`nomic-embed-text`, `bge-m3`, etc.) and local SQLite vector search
- [ ] **Local Voice Input (STT) & TTS:** Offline speech-to-text dictation (`whisper.cpp` / Faster-Whisper) and text-to-speech playback (`Piper` / `Kokoro`) right inside Chat Playground
- [ ] **Prompt & Persona Library:** Reusable system prompts and prompt templates shared across Chat Playground and Modelfile Studio

### Phase 12 — Linux Packaging, Distribution & Enhanced GitHub CI/CD
- [ ] **Linux Package Verification & Desktop Metadata:** Finalize and test **Flatpak** (`io.github.jemraider21.OllamaStudio`), **AppImage**, **`.deb`**, **`.rpm`**, and **`.tar.gz`** builds along with custom app icon, `.desktop` entry, and AppStream metadata
- [ ] **Enhanced `main` CI Pipeline:** Keep fast verification jobs on pushes/PRs to `main` and expand them with Rust (`cargo fmt`, `cargo clippy`, `cargo test`), frontend lint/typecheck/tests, Flatpak manifest validation, and smoke tests
- [ ] **Strict Version-Tag / `latest`-Tag Artifact Gating:** Restrict all release artifact build jobs so they run **only** on semantic version tags (e.g. `v1.0.0`, `1.0.0`, `v1.0.0-prerelease`, `v1.0.0-rc.1`) or the `latest` tag as appropriate — never on branch pushes or milestone tags
- [ ] **`latest` Tag Automation Job:** Add a GitHub Actions job that detects stable version tags (e.g. `v1.0.0`, excluding prereleases) and creates or re-points the `latest` git tag to that release commit
- [ ] **Automated GitHub Release Job:** Add a dedicated release job that creates/updates the GitHub Release for the tag (automatically marking prerelease tags as pre-releases), generates release notes, and attaches all platform artifacts + SHA-256 checksums
- [ ] **Flathub Submission Readiness:** Prepare Flathub-compliant offline manifest sources and metadata validation

### Phase 13 — Auto-Updates & Session-Preserving Hot Reload
- [ ] **Multi-Source Update Checker:** Check for new Ollama Studio versions from **GitHub Releases** as well as distribution-aware channels (Flatpak/Flathub update notice, AppImage/Tauri updater, Windows/macOS installers, Docker image tags) with Stable / Pre-release channel selection and background download progress
- [ ] **Session-Preserving Hot Reload & Seamless Continuity:**
  - Support live hot-reloading of verified frontend/UI update bundles without closing the app or interrupting running PTY harnesses, active managed Ollama daemons, or the inspecting proxy
  - When a full native binary update requires a process restart, persist and seamlessly restore open tabs, split-pane layouts, active chat threads, and PTY session snapshots/reconnect hooks so users can resume right where they left off

### Phase 14 — Windows Support & Tag-Triggered Windows CI Builds
- [ ] **Windows Platform Adaptation:** Detect Windows Ollama installations (`%LOCALAPPDATA%\Programs\Ollama` / Windows Ollama tray/service), add Windows startup/boot toggles (Startup registry / Task Scheduler), support Windows ConPTY harnesses (PowerShell, Git Bash, WSL bridge), adapt GPU telemetry (`nvidia-smi`, AMD/DirectML), integrate Windows Credential Manager, and enable Windows Ollama `.zip` runtime downloads
- [ ] **Windows VM Testing Guide (`docs/WINDOWS_TESTING.md`):** Provide a step-by-step Linux host setup guide (KVM/QEMU + `virt-manager` or Quickemu with VirtIO/Spice) to test Windows installers, harnesses, auto-updates, and local/LAN Ollama connections in a VM
- [ ] **Independent Version-Tag Windows CI Job (`build-windows`):** Add a standalone `windows-latest` job triggered only on version tags (or `latest`) to build Windows installers (`.exe` / `.msi`), portable `.zip` archives, and SHA-256 checksums independently and feed them into the GitHub Release job

### Phase 15 — macOS Support & Tag-Triggered macOS CI Builds
- [ ] **macOS Platform Adaptation:** Detect macOS Ollama (`/Applications/Ollama.app` & CLI), add `launchd` LaunchAgent login/boot controls, detect Apple Silicon Unified Memory & Metal GPU info (`sysctl` / `ioreg`), integrate macOS Keychain, polish macOS `Cmd` shortcuts & native titlebar behavior, and support macOS Ollama runtime downloads
- [ ] **CI-Driven Verification & Community Testing Strategy (`docs/MACOS_TESTING.md`):** Run automated unit + headless smoke/launch tests on GitHub's `macos-latest` (Apple Silicon) runners, document ad-hoc vs. Developer ID code-signing/notarization, and provide a structured tester verification checklist for validating builds without local Mac hardware
- [ ] **Independent Version-Tag macOS CI Job (`build-macos`):** Add a standalone `macos-latest` job triggered only on version tags (or `latest`) to build `.dmg` and `.tar.gz`/`.zip` artifacts (Apple Silicon `arm64` + optional `x64`/universal) independently and feed them into the GitHub Release job

### Phase 16 — Docker / Podman Container Distribution & Docker Hub CI Builds
- [ ] **Containerized Web/Server Distribution (`Dockerfile` & `compose.yml`):** Package Ollama Studio's Rust server + web frontend as a lightweight OCI container image tested with both **Docker** (`docker compose`) and **Podman** (`podman-compose` / Docker CLI compatibility), supporting persistent config/SQLite volumes, host Ollama connectivity (`host.containers.internal` / `host.docker.internal`), and optional bundled Ollama sidecar compose profiles
- [ ] **Container & Podman Setup Guide (`docs/DOCKER.md`):** Document rootless Podman & Docker usage, SELinux `:Z` volume mounts, LAN reverse-proxy/auth recommendations, and connecting to local or remote GPU Ollama daemons
- [ ] **Independent Version-Tag Docker Hub CI Job (`build-docker`):** Add a standalone GitHub Actions job triggered only on version tags (e.g. `v1.0.0`, `v1.0.0-prerelease`) or `latest` that builds multi-arch (`linux/amd64`, `linux/arm64`) OCI images and pushes version tags (plus `latest` on stable releases) to **Docker Hub**
