# Ollama Studio

An open-source, Linux-first (Flatpak-ready) desktop application that brings an **LM Studio–class experience** to **Ollama**, paired with a **harness-agnostic agent workspace** inspired by LM Studio Bionic.

> **Status:** Phase 5 Complete (Phases 0–5 implemented; Phases 6–12 planned) — see [docs/SPEC.md](docs/SPEC.md) for the full specification, architecture, and roadmap.

## Key Features (Phases 0–5)

- **Zero-Import Ollama Integration:** Automatically discovers and interacts with your existing Ollama installation and already-installed models (`/api/tags`, `/api/show`, `/api/ps`), plus supports remote Ollama hosts and quick Load/Unload controls across the app.
- **Pluggable Model Discovery & Cloud AI Providers:** Search and pull from **Ollama Library (`ollama.com`)** and **Hugging Face (`hf.co` GGUF)** with hardware VRAM/RAM fit badges, plus custom registries, OpenAI-compatible endpoints, and Cloud AI API keys (**OpenAI**, **Anthropic**, **Google Gemini**, **OpenRouter**) encrypted via `safeStorage`.
- **Unified Model Selection & Loaded Models:** Pick any loaded, installed local Ollama, remote Ollama, or Cloud AI model anywhere across the Chat Playground and Projects & Harnesses.
- **Chat Playground:** SQLite-backed multi-session chat with conversation branching, collapsible thinking/reasoning blocks, multimodal/file attachments, tok/s & TTFT telemetry, and Markdown/JSON export.
- **Projects & Harnesses Workspace:** Bionic-style **Code** and **Work** project workspaces supporting **OpenCode**, **Hermes**, **Claude Code**, **Codex**, **Aider**, and custom CLI harnesses with embedded `xterm.js` + `node-pty` terminals, drag-and-drop recursive split panes, clipboard copy/paste, ephemeral env/flag injection, and opt-in project config sync.
- **Server & Proxy, Model Tuning & Developer Activity Console:** Dedicated **Loaded Models & Tuning** workspace (per-model `num_ctx`, KV/temp tuning, and saving tuned variants), inspecting `/api/*` + `/v1/*` HTTP proxy, LM Studio–style `[DEBUG]`/`[INFO]`/`[OK]`/`[WARN]`/`[ERROR]` Activity Console with expandable JSON payloads and `journalctl -u ollama` tailing, plus **Local Daemon & Tuning** (`systemd` boot enable/disable & service controls, Studio-managed auto-start/quit lifecycle, `OLLAMA_GPU_OVERHEAD`, `OLLAMA_SCHED_SPREAD`, `OLLAMA_LOAD_TIMEOUT`, `OLLAMA_MAX_QUEUE`, `OLLAMA_KEEP_ALIVE`, and `override.conf` export).
- **Application Settings, Appearance Studio & Ollama Runtime Manager:** 16 balanced Dark/Light color themes + live Custom Theme Editor (with JSON import/export), UI & monospace font controls, global UI Element Scaling (`85%`–`140%` + `Ctrl +/-/0`), corner radius presets & slider, 4-way navigation bar placement, Chat/Model Defaults/Developer settings, and built-in GitHub Ollama Linux runtime downloader (Standard & ROCm).
- **First-Class Flatpak Support:** Packaged as `io.github.jemraider21.OllamaStudio` with automatic `flatpak-spawn --host` bridging for host CLI harnesses and `systemd` checks.

## Roadmap

- **Phases 0–5 (Completed):** Bootstrap (`phase-0`), Library & Discovery (`phase-1`), Chat Playground (`phase-2`), Projects & Harnesses (`phase-3`), Server/Proxy, Tiling Panes & Activity Console (`phase-4` / `v1.0.0`), and Settings, Appearance Studio, Runtime Manager & Daemon Tuning (`phase-5`).
- **Phase 6 (Planned) — MCP Servers, Agent Skills & Built-in Defaults:** Add, configure, and toggle MCP servers (stdio & HTTP/SSE) and reusable Agent Skills (`SKILL.md`) in Settings, shipping with ready-to-use defaults (Internet Web Search & Fetch, Filesystem, Git, and starter skills) plus native tool-calling cards & approval controls in Chat and optional harness sync.
- **Phase 7 (Planned) — Smart Model Library & Full `ollama launch` Harness Suite:** LM Studio–style model groupings (**LLM**, **Vision/Multimodal**, **Reasoning/Thinking**, **Text Embedding**, **Reranker/Decision**, **Drafter/Speculative**), capability badges (`Vision`, `Tools`, `Thinking`, `Embedding`, `Code`, `Tuned Variant`), and multi-facet capability filters in **My Models**; plus expanding built-in harnesses with dedicated ephemeral launch variables to cover all `ollama launch` integrations (**Codex CLI**, **OpenClaw**, **DeepSeek Harness**, **Factory Droid**, **Pi / Oh My Pi**, **Cline CLI**, **Goose**, and optional `ollama launch` passthrough).
- **Phase 8 (Planned) — Linux Desktop UX, Live Telemetry & Automation:** Command Palette (`Ctrl+K`), System Tray & Minimize-to-Tray, Global Quick-Chat Overlay (hotkey-summoned floating mini-chat), Live GPU/VRAM/Thermal sparkline graphs, Smart GPU Idle & Linux Game-Mode Auto-Unload, and Settings Profile Export/Import.
- **Phase 9 (Planned) — Ollama-Native Power Tools, Modelfile Studio & Remote Fleet:** Visual Modelfile Editor & Builder, drag-and-drop local `.gguf` importer, Check for Model Updates + Registry Push (`/api/push`) & `:cloud` support, one-click PolicyKit `override.conf` apply to `ollama.service`, Model Disk/Blob Cache Manager, and Remote SSH Tunnel Manager (`ssh -L`) with Multi-Host Failover.
- **Phase 10 (Planned) — Chat Evaluation, Structured Outputs, Local RAG & Voice:** Side-by-Side Model Compare ("Arena"), Built-in Benchmark Suite, Batch Prompt / Dataset Runner (CSV/JSONL), Visual Structured Output / JSON Schema Builder, Local RAG Document/Folder Chat via `/api/embed`, Offline Voice Input (STT) & TTS, and Reusable Prompt/Persona Library.
- **Phase 11 (Planned) — Packaging & Release Pipeline:** End-to-end Flatpak verification, AppImage / `.deb` / `.rpm` Linux packages, desktop icon & AppStream polish, and automated GitHub Actions releases.
- **Phase 12 (Planned) — Rust-Based Native Implementation:** Port the backend core (Ollama client, inspecting proxy, SQLite store, PTY harness manager, MCP/skills runtime, GPU telemetry, keyring secrets) to Rust and transition the desktop shell (Tauri v2 or native Rust UI) for minimal memory footprint, faster startup, and smaller Linux/Flatpak bundles while maintaining full XDG/SQLite compatibility.

## Development

```bash
pnpm install
pnpm dev
```

### Build, Typecheck & Test

```bash
pnpm typecheck
pnpm test
pnpm build
```

### Build & Install Flatpak

See [docs/FLATPAK.md](docs/FLATPAK.md) for prerequisites and sandbox details:

```bash
pnpm flatpak:build
flatpak run io.github.jemraider21.OllamaStudio
```

## License

Licensed under the [GNU General Public License v3.0 (GPL-3.0)](LICENSE).
