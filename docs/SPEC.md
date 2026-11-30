# Ollama Studio — Software Specification

> **Status:** Phase 5 Complete (Phases 0–5 implemented; Phases 6–12 planned)  
> **License:** GPL-3.0  
> **Target Platform:** Linux (Flatpak-first — `io.github.jemraider21.OllamaStudio`, Electron desktop application)  
> **Stack:** Electron · React · TypeScript · Vite · Tailwind CSS · SQLite · xterm.js / node-pty  
> **Repository:** Public GitHub repository (`jemraider21/ollama-studio`)

---

## 1. Vision & Goals

**Ollama Studio** is an open-source, Linux-first desktop application that brings an **LM Studio–class experience** to **Ollama**, paired with a **harness-agnostic agent workspace** inspired by **LM Studio Bionic**.

### Core Pillars

1. **Ollama-Native, Zero Duplication** — Operates directly against your local or remote Ollama instances without maintaining a separate model store or conflicting inference runtime.
2. **Pluggable Model Discovery** — Ships with first-class search and one-click pulling from **Ollama Library (`ollama.com`)** and **Hugging Face (`hf.co` GGUF)**, built on an extensible provider architecture so users can add custom registries or OpenAI-compatible remote providers.
3. **Harness-Agnostic Agent Workspace** — Provides Bionic-style **Code** and **Work** project workspaces that work with *any* AI agent harness (**OpenCode**, **Hermes**, Aider, Claude Code, OpenClaw, or user-defined harnesses) via a **hybrid** embedded-terminal + structured-protocol UI.
4. **First-Class Linux & Flatpak Packaging** — Designed from day one to run cleanly as a **Flatpak** (as well as native Linux builds), with explicit support for communicating with the host Ollama daemon and launching host-installed CLI harnesses.

---

## 2. Target Platform & Tech Stack

### 2.1 Application Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Desktop Shell** | Electron (LTS) | Matches LM Studio's ecosystem, mature Linux/Wayland/X11 support, strong Flatpak BaseApp (`org.electronjs.Electron2.BaseApp`). |
| **Frontend UI** | React + TypeScript + Vite | Fast HMR, strong typing across IPC boundaries, rich component ecosystem. |
| **Styling & Components** | Tailwind CSS + Radix UI / shadcn/ui | Clean, dense desktop UI matching developer tool aesthetics with accessible primitives. |
| **State & Data** | Zustand + TanStack Query | Lightweight local UI state + caching/polling for Ollama API endpoints. |
| **Local Persistence** | SQLite (`better-sqlite3`) | Fast, single-file local storage for chat sessions, messages, project metadata, and traffic logs. |
| **Embedded Terminal** | `xterm.js` + `node-pty` | Full interactive PTY support for TUI/CLI agent harnesses (OpenCode, Hermes, etc.). |
| **Packaging** | Flatpak (`flatpak-builder` + `zypak`) | Primary Linux distribution format; optional AppImage / `.deb` / `.tar.gz` via `electron-builder`. |

### 2.2 Linux & Flatpak Sandbox Architecture

Running an Electron app inside a Flatpak sandbox while interacting with host-level Ollama and CLI harnesses requires explicit design from the start:

- **BaseApp & Runtime:** `org.freedesktop.Platform` + `org.electronjs.Electron2.BaseApp` using `zypak-wrapper` for Chromium sandbox compatibility.
- **Network Access (`--share=network`):** Required to reach local Ollama (`http://127.0.0.1:11434`), remote LAN Ollama hosts, Ollama Library, and Hugging Face APIs.
- **Project Directory Access:** Uses XDG Desktop Portals for folder picking (with optional `--filesystem=home` or user-granted paths for smooth developer workflows in Code/Work projects).
- **Host Binary & Harness Execution (`--talk-name=org.freedesktop.Flatpak`):**
  - When `FLATPAK_ID` is detected in the environment, the Main Process routes PTY harness spawning and optional `ollama` CLI checks through `flatpak-spawn --host` so host-installed tools (`opencode`, `hermes`, `git`, `ollama`, user shells) work seamlessly.
  - When running outside Flatpak (native dev/AppImage), processes spawn directly via `node-pty` / `child_process`.
  - A clear indicator in Settings shows sandbox mode (Flatpak vs. Native) and verifies host bridge availability.
- **XDG Directories:** Config, database, and cache files strictly follow XDG Base Directory specs (`$XDG_CONFIG_HOME/ollama-studio`, `$XDG_DATA_HOME/ollama-studio`, `$XDG_CACHE_HOME/ollama-studio`), mapping cleanly to `~/.var/app/io.github.jemraider21.OllamaStudio/...` under Flatpak.

### 2.3 UI Layout & Visual Design

- **Desktop-First Aesthetic:** Dense, high-contrast developer interface inspired by LM Studio, featuring a **customizable navigation rail** (dockable on the left, right, top, or bottom edge for Discover, Library, Chat, Projects & Harnesses, Server & Proxy, and Settings), **collapsible sidebars** (session/project lists on the left, model/inference parameters on the right), and a toggleable **bottom status bar** (active host/provider, loaded model, VRAM/RAM indicator, proxy status).
- **Appearance Studio & Theming:** Ships with **16 balanced built-in themes** (8 Dark + 8 Light), a live **Custom Theme Editor** (with JSON import/export), UI & monospace font selection, **global UI element scaling** (`85%`–`140%` via Electron zoom factor + `Ctrl +/-/0`), workspace density, and **corner radius controls** (Square, Slightly Rounded, Rounded, or Custom `0–20px` slider).

---

## 3. Core Feature Modules (v1.0)

### 3.1 Model Discovery & Library

#### A. Pluggable Model Provider Architecture
All model search and pull sources implement a unified `ModelProvider` interface:

```ts
export interface ModelProvider {
  id: string;
  name: string;
  type:
    | 'ollama-registry'
    | 'huggingface'
    | 'oci-registry'
    | 'openai-compatible'
    | 'anthropic'
    | 'google-gemini';
  enabled: boolean;
  supportsSearch: boolean;
  supportsPull: boolean;      // true for local/Ollama pull sources; false for cloud inference APIs
  supportsInference: boolean; // true for Ollama hosts & cloud/remote API providers
  config: Record<string, unknown>; // baseUrl, custom headers (API keys stored in safeStorage)
  search?(query: ModelSearchQuery): Promise<ModelSearchResult[]>;
  getVariants?(modelId: string): Promise<ModelVariant[]>; // tags, quants, sizes
  resolvePullRef?(modelId: string, variantId: string): string; // e.g. "qwen2.5-coder:14b" or "hf.co/..."
  listModels?(): Promise<InferenceModel[]>; // for inference-capable providers
}
```

- **Built-in Pull Provider 1 — Ollama Library (`ollama.com`):**
  - Search and browse models with filters (capabilities: `tools`, `vision`, `thinking`, `embedding`; parameter size; recency) via a cached search adapter with direct `model:tag` pull fallback.
  - View available tags, parameter counts, quantization, and disk size.
  - One-click pull via `POST /api/pull`.
- **Built-in Pull Provider 2 — Hugging Face (`huggingface.co`):**
  - Search GGUF repositories via the Hugging Face Hub API.
  - Inspect individual GGUF files/quantizations (`Q4_K_M`, `Q5_K_M`, `Q8_0`, `IQ4_XS`, etc.) with exact file sizes and VRAM estimates.
  - Pull directly into Ollama using Ollama's native `hf.co/<owner>/<repo>:<quant>` reference.
  - Optional Hugging Face access token stored securely via `safeStorage` for gated models.
- **Built-in & Custom Cloud AI / Remote Inference Providers:**
  - First-class API-key configuration for major cloud providers (**OpenAI**, **Anthropic**, **Google Gemini**, **OpenRouter**) plus any custom **OpenAI-compatible** endpoint (vLLM, LM Studio, llama.cpp server, Together, Groq, etc.) and custom **OCI/Ollama-compatible registries**.
  - API keys are encrypted at rest via Electron's `safeStorage` (Linux Secret Service / `libsecret`) and never written in plaintext to SQLite or JSON configs.
  - **Unified Model Picker:** Models from all enabled providers (local Ollama, remote Ollama hosts, and configured cloud/OpenAI-compatible providers) are selectable **anywhere** in the app—both in the **Chat Playground** and in **Agent Harness Workspaces**—clearly badged by provider and local vs. cloud execution.

#### B. Local Model Library, Existing-Ollama Auto-Discovery & Hardware Fit Estimator
- **Zero-Import Discovery of Existing Ollama Installations:** If the user already has Ollama installed with existing models (standard Ollama library models, `hf.co/...` pulls, or custom `Modelfile` builds), Ollama Studio automatically detects and loads them immediately on startup via `GET /api/tags`, `POST /api/show`, and `GET /api/ps` with zero re-downloading or manual importing. If the local Ollama daemon is stopped, Ollama Studio detects the existing host installation / `OLLAMA_MODELS` path and offers a one-click prompt to start it.
- **Installed Models (`GET /api/tags`):** Sortable/filterable table showing model name, provider origin, quantization, parameter size, disk size, capabilities, and last modified date.
- **Model Inspector (`POST /api/show`):** View architecture, context length, license, chat template, system prompt, and default parameters. Actions: Copy/Rename, Delete, Launch in Chat, Assign to Harness.
- **Active / Loaded Models (`GET /api/ps`):** Shows currently loaded models in memory, VRAM vs. RAM split, expiration (`keep_alive`) countdown, and one-click **Eject / Unload**.
- **Download / Pull Queue:** Concurrent/queued pulls with streaming progress bars, layer digest status, download speed, and cancel support.
- **VRAM / RAM Fit Estimator:** Detects local GPU VRAM (`nvidia-smi`, `rocm-smi`, `/sys/class/drm`) and system RAM (`os.totalmem()`) to display fit badges on every model variant:
  - `Fits in VRAM` (green)
  - `Partial GPU Offload` (yellow)
  - `CPU Only` (orange)
  - `Exceeds Memory` (red)

---

### 3.2 Chat Playground

- **Multi-Session Management:** Persistent chat threads stored in SQLite, organized by recency, searchable, pin-able, and exportable (Markdown / JSON).
- **Model & Host Switching:** Pick any installed Ollama model (or configured remote provider model) per session; compare or branch responses from any message turn.
- **Inference Parameters Panel:**
  - System prompt editor with reusable presets.
  - Tunable Ollama options: `temperature`, `top_p`, `top_k`, `num_ctx`, `repeat_penalty`, `num_predict`, `seed`, `keep_alive`.
  - Structured output (JSON mode / JSON schema) toggle.
  - Collapsible **Thinking / Reasoning** blocks for reasoning models (`thinking` field / `<think>` tags).
- **Multimodal & File Attachments:**
  - Drag-and-drop image attachments for vision-capable models.
  - Text, code, and document attachments injected as structured context with token usage preview.
- **Rich Message Rendering & Telemetry:**
  - GitHub-flavored Markdown, syntax-highlighted code blocks with copy buttons, LaTeX math rendering.
  - Per-message stats: Time to First Token (TTFT), generation speed (`tok/s`), prompt/completion token counts, and a live context window usage bar.
  - Message actions: edit & re-run, regenerate, branch conversation, copy raw Markdown.

---

### 3.3 Agent Harness Workspace (Bionic-Style, Harness-Agnostic)

Inspired by LM Studio Bionic's project-centric agent workflows, but **completely open to any harness**.

#### A. Project Workspaces
- **Code Projects:** Bound to a local repository/directory. Shows git branch/status summary, quick file-tree sidebar, and per-project default harness + model binding.
- **Work Projects:** Bound to a local folder for research, writing, data analysis, and general autonomous workflows.
- Each project stores its preferred **Harness**, **Ollama Host + Model**, **Environment Overrides**, and **Session History**.

#### B. Pluggable Harness Adapter System
Harnesses are defined via a `HarnessAdapter` interface (built-in TypeScript adapters + user-editable JSON/YAML custom harness definitions):

```ts
export interface HarnessAdapter {
  id: string;                          // e.g. "opencode", "hermes", "custom-aider"
  name: string;
  description: string;
  modes: ('pty' | 'structured')[];     // Hybrid support
  binary: string;                      // Host executable name or path
  detectCommand: string[];             // e.g. ["opencode", "--version"]
  buildLaunchSpec(ctx: HarnessLaunchContext): {
    command: string;
    args: string[];
    env: Record<string, string>;       // Injects OLLAMA_HOST / OPENAI_BASE_URL / model
    cwd: string;
    protocol?: {
      type: 'acp' | 'http-sse' | 'mcp';
      endpoint?: string;
    };
  };
}
```

- **Built-in Adapters (v1.0):**
  1. **OpenCode** — Auto-configures the selected provider (local/remote Ollama via `/v1` or local proxy, or a configured Cloud AI provider) and model; supports embedded PTY mode and structured HTTP/ACP mode where available.
  2. **Hermes** — Auto-configures the selected Ollama or Cloud AI backend and model for autonomous/persistent workflows; supports embedded PTY mode and status/log monitoring.
  3. **Custom / Generic CLI Harness** — UI form & JSON editor allowing users to register *any* CLI harness (e.g., Aider, Claude Code, OpenClaw, Goose, Codex CLI) by specifying command, argument templates (`{{model}}`, `{{baseUrl}}`, `{{apiKey}}`, `{{projectDir}}`), and environment variables.
- **Configuration Injection Modes (Dual Support):**
  - **Ephemeral Injection (Default, Non-Destructive):** Ollama Studio passes provider URLs, model selection, and API keys strictly via child-process environment variables and CLI flags without modifying files in the user's repository.
  - **Opt-In Project Config Sync:** For harnesses that support project-level config files (e.g., `opencode.json`), users can click an explicit **"Write to Project Config"** action (with a diff preview) to persist the current provider/model setup into the workspace.

#### C. Hybrid Interaction Experience
- **Embedded PTY View:** Full-fidelity `xterm.js` terminal backed by `node-pty` (and `flatpak-spawn --host` when sandboxed). Supports multiple harness tabs per project, terminal themes, resize handling, and quick "Switch Model & Restart" controls.
- **Structured UI View (When Supported by Adapter):** For harnesses exposing structured protocols (ACP, HTTP/SSE APIs, or MCP), renders native chat turns, collapsible tool-call cards, file diff previews, and interactive approval controls alongside the workspace file tree.
- **Harness Health & Setup Panel:** Auto-detects installed harnesses on the host, displays version info, and provides one-click copyable install instructions if a harness is missing.

---

### 3.4 Local Server, Host Manager & Traffic Inspector

- **Ollama Host Profiles:**
  - Default local profile (`http://127.0.0.1:11434`).
  - Add unlimited remote Ollama hosts (LAN GPU servers, homelab boxes, SSH tunnels) with optional auth headers and live latency/health status.
- **Local Daemon Management (Linux):**
  - Detect whether local Ollama is running via `systemd` (`ollama.service`), standalone process, or stopped.
  - Surface key Ollama runtime settings (`OLLAMA_HOST`, `OLLAMA_FLASH_ATTENTION`, `OLLAMA_KV_CACHE_TYPE`, `OLLAMA_MAX_LOADED_MODELS`) and provide start/stop/restart controls when managed by Ollama Studio.
- **Optional Inspecting Local Proxy:**
  - Lightweight local HTTP proxy (e.g., `127.0.0.1:11435`) forwarding both native Ollama (`/api/*`) and OpenAI-compatible (`/v1/*`) endpoints to the active Ollama host.
  - **Live Traffic Inspector:** Real-time log of requests from Chat Playground, Agent Harnesses (OpenCode/Hermes), or external apps—showing method, endpoint, model, streaming tokens, tool calls, latency, and raw JSON request/response payloads.
  - One-click option to route Harness Workspace traffic through the inspecting proxy for easy agent debugging.

---

## 4. System Architecture

```mermaid
flowchart LR
  subgraph Renderer["Renderer Process (React + TypeScript)"]
    UI_Discover["Discover & Library"]
    UI_Chat["Chat Playground"]
    UI_Harness["Agent Harnesses (PTY + Structured)"]
    UI_Server["Server & Traffic Inspector"]
  end

  subgraph Preload["Preload (Typed contextBridge)"]
    IPC["window.ollamaStudio API"]
  end

  subgraph Main["Main Process (Electron / Node.js)"]
    OllamaClient["Ollama Host Client"]
    Providers["Provider Registry (Ollama.com, HF, Custom)"]
    HarnessMgr["Harness Manager (node-pty / flatpak-spawn)"]
    Proxy["Inspecting HTTP Proxy (/api, /v1)"]
    DB["SQLite Store"]
    HW["GPU / RAM Detector"]
  end

  subgraph Host["Host System & Network"]
    OllamaDaemon["Ollama Daemon (Local / Remote)"]
    CLIs["Host Harnesses (OpenCode, Hermes, Custom)"]
    RemoteAPIs["Ollama.com / Hugging Face / Custom APIs"]
  end

  Renderer <--> IPC <--> Main
  OllamaClient <--> OllamaDaemon
  Proxy <--> OllamaDaemon
  Providers <--> RemoteAPIs
  HarnessMgr <--> CLIs
  CLIs -. "Optional Proxy" .-> Proxy
```

### Security Principles
- `contextIsolation: true`, `nodeIntegration: false`, strict IPC channel allowlist.
- Sensitive tokens (Hugging Face tokens, custom provider API keys) stored using Electron's `safeStorage` (backed by Secret Service / libsecret on Linux).
- Clear user confirmation before spawning host commands or modifying harness configuration files.

---

## 5. Proposed Repository Layout

```text
ollama-studio/
├── docs/
│   ├── SPEC.md                 # This specification
│   └── FLATPAK.md              # Flatpak build & sandbox notes
├── packaging/
│   └── flatpak/
│       ├── io.github.jemraider21.OllamaStudio.yml
│       ├── io.github.jemraider21.OllamaStudio.desktop
│       └── io.github.jemraider21.OllamaStudio.metainfo.xml
├── src/
│   ├── main/                   # Electron main process
│   │   ├── ollama/             # Ollama API client & host manager
│   │   ├── providers/          # ModelProvider registry (ollama.com, huggingface, custom)
│   │   ├── harnesses/          # HarnessAdapter registry, PTY & flatpak-spawn bridge
│   │   ├── proxy/              # Local inspecting HTTP proxy
│   │   ├── db/                 # SQLite schema & migrations
│   │   └── hardware/           # Linux GPU/VRAM & RAM detection
│   ├── preload/                # Typed IPC bridge
│   ├── renderer/               # React + TypeScript UI
│   │   ├── features/
│   │   │   ├── discover/
│   │   │   ├── library/
│   │   │   ├── chat/
│   │   │   ├── harnesses/
│   │   │   └── server/
│   │   └── components/
│   └── shared/                 # Shared TypeScript types & IPC contracts
├── package.json
└── README.md
```

---

## 6. Development Roadmap

### Completed Phases
- **Phase 0 — Project Bootstrap & GitHub Setup (`phase-0`)**
  - Initialized git repo, pushed to public GitHub repo (`ollama-studio`), scaffolded Electron + React + TypeScript (`electron-vite`), configured TypeScript/Vitest, and added the Flatpak manifest skeleton.
- **Phase 1 — Ollama Core, Library & Model Discovery (`phase-1`)**
  - Host connection manager, local model library (`tags`, `show`, `ps`, load/unload/delete/copy), VRAM/RAM fit estimator, pull queue, built-in Ollama Library + Hugging Face GGUF providers, and Cloud AI / custom provider framework with `safeStorage` encryption.
- **Phase 2 — Chat Playground (`phase-2`)**
  - SQLite persistence, multi-session UI with conversation branching, streaming Markdown/LaTeX/thinking blocks, inference parameter controls, vision/file attachments, and tok/s + TTFT telemetry.
- **Phase 3 — Projects & Harnesses Workspace (`phase-3`)**
  - Code & Work project workspaces, Harness Adapter registry (OpenCode, Hermes, Claude Code, Codex, Aider, custom CLI harness builder), embedded `xterm.js` + `node-pty` with Flatpak `flatpak-spawn --host` bridge, ephemeral env/flag injection, and opt-in project config sync.
- **Phase 4 — Server & Proxy, Loaded Model Tuning, Developer Activity Console & Recursive Tiling Panes (`phase-4` / `v1.0.0`)**
  - Dedicated **Loaded Models & Tuning** section (per-model tuning, default-value resolution, saving tuned variants, collapsible sections/pills), local inspecting HTTP proxy (`/api/*` + `/v1/*`) + live traffic inspector, LM Studio–style Developer Activity Console (`[DEBUG]`/`[INFO]`/`[OK]`/`[WARN]`/`[ERROR]` with expandable JSON payloads & `journalctl -u ollama` tailing), and drag-and-drop recursive binary split panes with clipboard copy/paste in Projects & Harnesses.
- **Phase 5 — Application Settings, Appearance Studio, Ollama Runtime Manager & Linux Daemon Controls (`phase-5`)**
  - Comprehensive Settings suite (**General**, **Appearance & Themes**, **Chat**, **Model Defaults**, **Ollama Runtime**, **Providers & API Keys**, **Ollama Hosts**, **Developer**, **Hardware & Environment**).
  - Appearance Studio with 16 balanced Dark/Light themes, live Custom Theme Editor + JSON import/export, UI/mono font pickers, 4-way navigation bar placement, corner radius presets & slider, and global UI element scaling (`85%`–`140%` + `Ctrl +/-/0`).
  - Built-in Linux Ollama Runtime Manager (download, extract, switch, and uninstall official Standard & ROCm releases from GitHub).
  - Expanded **Local Daemon & Tuning**: Linux `systemd` (`ollama.service`) boot enable/disable & start/stop/restart controls via PolicyKit, Studio-managed auto-start/quit lifecycle toggles, power-user Ollama server tuning (`OLLAMA_GPU_OVERHEAD`, `OLLAMA_SCHED_SPREAD`, `OLLAMA_MAX_QUEUE`, `OLLAMA_LOAD_TIMEOUT`, `OLLAMA_KEEP_ALIVE`, `OLLAMA_NOHISTORY`), and a collapsible `systemd` `override.conf` generator.

### Planned Phases
- **Phase 6 — MCP Servers, Agent Skills & Built-in Defaults**
  - **MCP Server Manager (Settings & Runtime)**: Add, edit, enable/disable, and health-check Model Context Protocol (MCP) servers over **stdio** (Flatpak `flatpak-spawn --host` aware) and **Streamable HTTP / SSE**, with `safeStorage`-encrypted auth headers/env secrets and one-click `mcp.json` import.
  - **Agent Skills Manager**: Create, import (`SKILL.md` / Markdown skill folders), and toggle modular skills that inject specialized instructions, workflows, and tool usage guidance into conversations.
  - **Built-in Default Capabilities & Starter Skills**: Ship ready-to-enable defaults so models immediately gain practical superpowers out of the box — including **Web Search & URL Fetch** (Internet access), **Workspace Filesystem Reader**, **Git Status/Diff Inspector**, and curated starter skills (research, code review, summarization, structured extraction).
  - **Native Tool Calling & Approval UX in Chat (and Harness Sharing)**: Execute MCP tool calls natively during Chat Playground streaming with collapsible tool-call/result cards, configurable approval gates for write/mutating tools, per-session MCP/skill toggles, and optional export/sync of configured MCP servers to agent harnesses.
- **Phase 7 — Smart Model Library (Groupings & Capability Tags) & Full `ollama launch` Harness Suite**
  - **My Models Groupings (LM Studio–Style)**: Categorize downloaded models by role/architecture — **LLM**, **Vision / Multimodal (VLM)**, **Reasoning / Thinking**, **Text Embedding**, **Reranker / Decision**, and **Drafter / Speculative** — with view toggles to group by Model Type, Model Family (`qwen`, `gemma`, `llama`, `deepseek`, etc.), or Flat List.
  - **Capability Badges & Multi-Facet Filters**: Automatically inspect `/api/show` capabilities and metadata to display inline tags (`Vision`, `Tools`, `Thinking`, `Reasoning`, `Embedding`, `Code`, `Completion`, `Tuned Variant`) on every model in **My Models**, paired with multi-select filter pills (capability tags, Loaded Only, Fits in VRAM, Tuned Variants).
  - **Full `ollama launch` Harness Coverage**: Expand the built-in harness registry beyond OpenCode, Hermes Agent, Aider, and Claude Code to support all harnesses offered by `ollama launch` — including **Codex CLI (`codex`)**, **OpenClaw (`openclaw`)**, **DeepSeek Harness (`dsh`)**, **Factory Droid (`droid`)**, **Pi / Oh My Pi (`pi` / `omp`)**, **Cline CLI (`cline`)**, and **Goose (`goose`)** — each with dedicated ephemeral launch environment variables, CLI argument templates, binary health detection, and install hints (plus an optional direct `ollama launch <tool> --model <tag>` passthrough mode).
- **Phase 8 — Linux Desktop UX, Live Hardware Telemetry & Automation**
  - **Command Palette (`Ctrl+K`)**: Instant keyboard launcher to load/unload models, switch tabs/projects/chats, toggle proxy/daemon, or switch themes.
  - **System Tray & Minimize-to-Tray**: Background tray icon with quick actions (loaded models list, Unload All, Start/Stop Daemon, Open Studio, Quit).
  - **Global Quick-Chat Overlay**: Spotlight/Raycast-style floating mini-chat window summoned from anywhere on the Linux desktop via a configurable global shortcut using your active/loaded model.
  - **Live GPU Telemetry & VRAM Graphs**: Real-time sparklines for GPU utilization, VRAM consumption, temperature, and power draw (`nvidia-smi` / `rocm-smi` / `/sys/class/drm`) in Server & Proxy and the status bar.
  - **Smart GPU Idle & Game-Mode Auto-Unload**: Automatically unload models after desktop idle or when launching fullscreen games / Linux `gamemode` so VRAM is freed immediately without manual intervention.
  - **Settings Profile Export / Import**: Backup and restore appearance themes, model defaults, MCP/skill definitions, custom harnesses, hosts, and daemon configuration as a portable JSON profile (excluding encrypted secrets).
- **Phase 9 — Ollama-Native Power Tools, Modelfile Studio & Remote Fleet**
  - **Visual Modelfile Editor & Builder**: Inspect and edit any installed model's Modelfile (`SYSTEM`, `TEMPLATE`, `PARAMETER`, `ADAPTER` LoRAs) with live `/api/create` build progress.
  - **Local GGUF / Safetensors Importer**: Drag-and-drop local `.gguf` files directly into Ollama without manual CLI Modelfile authoring.
  - **Model Update Checker, Registry Push & Ollama Cloud**: Detect upstream updates for installed models ("Update Available" badge), push custom Modelfile builds to `ollama.com` or private OCI registries (`POST /api/push`), and first-class handling of `:cloud` models.
  - **One-Click Apply to `ollama.service`**: Write `/etc/systemd/system/ollama.service.d/override.conf`, run `systemctl daemon-reload`, and restart `ollama.service` in a single PolicyKit-authenticated action.
  - **Model Disk & Cache Manager**: Inspect `OLLAMA_MODELS` blob storage usage, identify orphaned/duplicate layers, and assist with migrating model storage directories.
  - **Remote SSH Tunnel Manager & Multi-Host Failover**: Built-in `ssh -L` tunnel helper for connecting securely to remote GPU/homelab Ollama servers plus configurable automatic fallback rules (e.g., local GPU → homelab host → cloud API).
- **Phase 10 — Chat Evaluation, Structured Outputs, Local RAG & Voice**
  - **Side-by-Side Model Compare ("Arena" Mode)**: Send a single prompt to two models simultaneously to compare output quality, TTFT, and tok/s side by side.
  - **Built-in Model Benchmark Suite**: Standardized local benchmarks (coding, reasoning, JSON adherence, long-context recall) with saved hardware leaderboards.
  - **Batch Prompt / Dataset Runner**: Run CSV or JSONL prompt datasets through selected models with concurrency control and export structured results for evaluation and regression testing.
  - **Structured Output / JSON Schema Builder**: Visual JSON Schema editor backed by Ollama's native `format` JSON-grammar constraint to test, validate, and export guaranteed structured outputs.
  - **Local RAG / Document & Folder Chat**: Attach PDFs, Markdown, or local code folders indexed with Ollama `/api/embed` (`nomic-embed-text`, `bge-m3`, etc.) and local SQLite vector search.
  - **Local Voice Input (STT) & TTS**: Fully offline speech-to-text dictation (`whisper.cpp` / Faster-Whisper) and text-to-speech playback (`Piper` / `Kokoro`) right inside Chat Playground.
  - **Prompt & Persona Library**: Reusable system prompts and prompt templates shared across Chat Playground and Modelfile Studio.
- **Phase 11 — Packaging, Distribution & Automated Linux Releases**
  - Finalize and verify the **Flatpak** bundle (`io.github.jemraider21.OllamaStudio`), custom application icon, `.desktop` file, and AppStream metadata.
  - Add native Linux distribution targets (**AppImage**, **`.deb`**, **`.rpm`**, **`.tar.gz`**) via `electron-builder`.
  - Set up automated GitHub Actions CI/CD release workflows and Flathub submission readiness.
- **Phase 12 — Rust-Based Native Implementation**
  - **Rust Backend Core (`ollama-studio-core`)**: Rewrite Main Process subsystems in Rust — async Ollama/Cloud streaming engine (`reqwest`/`tokio`), inspecting HTTP proxy (`axum`/`hyper`), SQLite persistence (`rusqlite`/`sqlx`), MCP/skills runtime, embedded PTY harness manager (`portable-pty` + `flatpak-spawn --host` bridge), Linux hardware/GPU telemetry, `systemd`/PolicyKit daemon control, and Secret Service keyring storage.
  - **Desktop Shell Migration**: Transition away from Electron to **Tauri v2** (reusing the React + TypeScript + Tailwind frontend with dramatically lower RAM usage and smaller bundles) or a fully native GPU-accelerated Rust UI (e.g., **GPUI**, **Iced**, or **Slint**).
  - **Seamless Upgrade Path**: Maintain 100% compatibility with existing XDG config files, SQLite chat/project databases, custom themes, MCP/skills configs, and the `io.github.jemraider21.OllamaStudio` Flatpak ID.

---

## 7. Finalized Project Decisions

| Topic | Decision |
| :--- | :--- |
| **License** | GNU General Public License v3.0 (`GPL-3.0`) |
| **Flatpak App ID** | `io.github.jemraider21.OllamaStudio` |
| **UI Aesthetic** | Dense LM Studio–style developer layout (4-way dockable navigation rail, collapsible sidebars, toggleable status bar) with 16 built-in dark/light themes, custom theme editor, corner radius controls, and global UI scaling |
| **Model Providers** | Ollama Library + Hugging Face GGUF built-in; extensible to custom OCI registries, OpenAI-compatible servers, and Cloud AI APIs (OpenAI, Anthropic, Google Gemini, OpenRouter) with `safeStorage`-encrypted keys |
| **Unified Model Selection** | All configured local, remote Ollama, and Cloud AI models are selectable anywhere (Chat Playground & Agent Harnesses) |
| **Harness Configuration** | Ephemeral env var / CLI flag injection by default, plus opt-in "Write to Project Config" with preview |

