# Ollama Studio

An open-source, Linux-first (Flatpak-ready) desktop application that brings an **LM Studio–class experience** to **Ollama**, paired with a **harness-agnostic agent workspace** inspired by LM Studio Bionic.

> **Status:** Phase 3 Complete (Model Library, Discovery + Filters, Unified Providers, SQLite Chat Playground & Bionic-Style Agent Harness Workspace) — see [docs/SPEC.md](docs/SPEC.md) for the full v1.0 specification and roadmap.

## Key Features (v1.0 Roadmap)

- **Zero-Import Ollama Integration:** Automatically discovers and interacts with your existing Ollama installation and already-installed models (`/api/tags`, `/api/show`, `/api/ps`), plus supports remote Ollama hosts.
- **Pluggable Model Discovery & Cloud AI Providers:** Search and pull from **Ollama Library (`ollama.com`)** and **Hugging Face (`hf.co` GGUF)** out of the box, with extensible support for custom registries, OpenAI-compatible endpoints, and Cloud AI API keys (**OpenAI**, **Anthropic**, **Google Gemini**, **OpenRouter**) encrypted via `safeStorage`.
- **Unified Model Selection:** Use any local Ollama, remote Ollama, or Cloud AI model anywhere across the Chat Playground and Agent Harnesses.
- **Harness-Agnostic Agent Workspace:** Bionic-style **Code** and **Work** project workspaces supporting **OpenCode**, **Hermes**, and custom CLI harnesses via a hybrid embedded PTY terminal + structured protocol UI, with ephemeral env/flag injection by default and opt-in project config sync.
- **Local Server & Traffic Inspector:** Monitor local/remote Ollama hosts and inspect live `/api/*` and `/v1/*` requests through an optional local proxy.
- **First-Class Flatpak Support:** Packaged as `io.github.jemraider21.OllamaStudio` with automatic `flatpak-spawn --host` bridging for host CLI harnesses.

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
