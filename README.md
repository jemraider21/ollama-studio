# Ollama Studio

An open-source, Linux-first (Flatpak-ready) desktop application that brings an **LM Studio–class experience** to **Ollama**, paired with a **harness-agnostic agent workspace** inspired by LM Studio Bionic.

> **Status:** Phase 5 Complete (Phases 0–5 shipped on Electron baseline `phase-5-last-electron-impl-commit`; Phases 6–16 planned, starting with the Rust migration) — see [docs/ROADMAP.md](docs/ROADMAP.md) for the full phase checklist and [docs/SPEC.md](docs/SPEC.md) for architecture & technical specs.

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

See **[docs/ROADMAP.md](docs/ROADMAP.md)** for the full task-by-task breakdown of every milestone.

- [x] **Phase 0 (`phase-0`) — Project Bootstrap & GitHub Setup:** Electron + React + TypeScript + Vite + Tailwind CSS v4 shell, Vitest, CI baseline, and Flatpak manifest skeleton.
- [x] **Phase 1 (`phase-1`) — Ollama Core, Model Library & Discovery:** Zero-import local Ollama discovery, multi-host profiles, My Models, VRAM/RAM fit badges, Pull Queue, and pluggable Ollama Library / Hugging Face / Cloud AI providers.
- [x] **Phase 2 (`phase-2`) — Chat Playground:** SQLite multi-session persistence, conversation branching, streaming Markdown/LaTeX/thinking blocks, attachments, and TTFT/tok/s telemetry.
- [x] **Phase 3 (`phase-3`) — Projects & Harnesses Workspace:** Code & Work workspaces, embedded `xterm.js` + `node-pty` terminals with Flatpak host bridge, OpenCode / Hermes / Aider / Claude Code / custom harnesses, and ephemeral config injection.
- [x] **Phase 4 (`phase-4` / `v1.0.0`) — Server & Proxy, Model Tuning, Activity Console & Tiling Panes:** Dedicated Loaded Models & Tuning view, inspecting `/api/*` + `/v1/*` proxy, LM Studio–style Developer Activity Console (`journalctl` tailing + JSON payloads), and drag-and-drop recursive split panes.
- [x] **Phase 5 (`phase-5` / `phase-5-last-electron-impl-commit`) — Application Settings, Appearance Studio, Runtime Manager & Daemon Controls:** 16 Dark/Light themes + live Custom Theme Editor, fonts, corner radius, global UI scaling (`85%`–`140%` + `Ctrl +/-/0`), 4-way nav rail, GitHub Ollama Linux runtime downloader, and `systemd` boot/service + power-user daemon tuning.
- [ ] **Phase 6 *(Next)* — Rust-Based Native Implementation:** Port backend subsystems to Rust (`ollama-studio-core`) and migrate the desktop shell (Tauri v2 or native Rust UI) with full Phase 0–5 parity and zero-friction XDG/SQLite/Flatpak compatibility.
- [ ] **Phase 7 — MCP Servers, Agent Skills & Built-in Defaults:** Settings-managed MCP servers (stdio & HTTP/SSE) and `SKILL.md` skills with built-in Web Search/Fetch, Filesystem, Git, starter skills, and native tool calling in Chat.
- [ ] **Phase 8 — Smart Model Library & Full `ollama launch` Harness Suite:** LM Studio–style model groupings (LLM, Vision, Reasoning, Embedding, Reranker/Decision, Drafter), capability badges & multi-facet filters in My Models, plus built-in adapters for all `ollama launch` harnesses (Codex, OpenClaw, DeepSeek Harness, Droid, Pi/OMP, Cline, Goose).
- [ ] **Phase 9 — Linux Desktop UX, Live Hardware Telemetry & Automation:** Command Palette (`Ctrl+K`), System Tray, Global Quick-Chat Overlay, live GPU/VRAM/thermal sparklines, Smart GPU Idle & Game-Mode Auto-Unload, and Profile Export/Import.
- [ ] **Phase 10 — Ollama-Native Power Tools, Modelfile Studio & Remote Fleet:** Visual Modelfile Editor & Builder, local `.gguf` importer, Model Update Checker & `/api/push`, one-click PolicyKit `override.conf` apply, Disk/Cache Manager, and Remote SSH Tunnel Manager (`ssh -L`) with Multi-Host Failover.
- [ ] **Phase 11 — Chat Evaluation, Structured Outputs, Local RAG & Voice:** Side-by-Side Model Compare ("Arena"), Benchmarks, Batch Prompt Runner (CSV/JSONL), Visual JSON Schema Builder, Local RAG via `/api/embed`, Offline Voice (STT/TTS), and Prompt Library.
- [ ] **Phase 12 — Linux Packaging, Distribution & Enhanced GitHub CI/CD:** Enhanced `main` verification CI, strict version-tag/`latest`-gated Linux artifact builds (Flatpak, AppImage, `.deb`, `.rpm`, `.tar.gz`), automatic `latest` tag pointer job, and automated GitHub Releases job.
- [ ] **Phase 13 — Auto-Updates & Session-Preserving Hot Reload:** Multi-source update checks (GitHub Releases & distribution channels) with UI hot-reload and seamless session/pane restoration so active workflows aren't interrupted.
- [ ] **Phase 14 — Windows Support & Tag-Triggered Windows CI Builds:** Native Windows Ollama/ConPTY/GPU/startup integration, Linux-host Windows VM testing guide, and independent version-tag `windows-latest` installer/portable builds.
- [ ] **Phase 15 — macOS Support & Tag-Triggered macOS CI Builds:** Native macOS Ollama/`launchd`/Apple Silicon Metal/Keychain integration, CI-driven verification & community testing guide, and independent version-tag `macos-latest` `.dmg`/`.zip` builds.
- [ ] **Phase 16 — Docker / Podman Container Distribution & Docker Hub CI Builds:** Containerized server + web UI (`Dockerfile` & `compose.yml`) compatible with Docker and rootless Podman (`podman-compose`), plus independent version-tag/`latest` multi-arch builds pushed to Docker Hub.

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
