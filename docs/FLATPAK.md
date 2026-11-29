# Flatpak Build & Sandbox Guide

Ollama Studio targets **Linux** with **Flatpak** (`io.github.jemraider21.OllamaStudio`) as a first-class packaging format.

## Prerequisites (Arch Linux)

```bash
sudo pacman -S flatpak flatpak-builder pnpm

flatpak remote-add --if-not-exists --user flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user flathub \
  org.freedesktop.Platform//25.08 \
  org.freedesktop.Sdk//25.08 \
  org.electronjs.Electron2.BaseApp//25.08 \
  org.freedesktop.Sdk.Extension.node22//25.08
```

## Building & Installing Locally

```bash
pnpm install
pnpm flatpak:build
```

Run the installed Flatpak:

```bash
flatpak run io.github.jemraider21.OllamaStudio
```

## Sandbox Permissions Overview

| Permission | Purpose |
| :--- | :--- |
| `--share=network` | Communicate with local (`127.0.0.1:11434`) & remote Ollama instances, Ollama Library, Hugging Face, and Cloud AI APIs. |
| `--talk-name=org.freedesktop.Flatpak` | Enables `flatpak-spawn --host` so the Agent Harness workspace can spawn host-installed CLI tools (`opencode`, `hermes`, `git`, `ollama`). |
| `--talk-name=org.freedesktop.secrets` | Enables Electron `safeStorage` backed by Linux Secret Service (`libsecret`) for encrypted API keys. |
| `--filesystem=home` | Allows opening and editing Code and Work project directories seamlessly. |
| `--socket=wayland` / `--socket=fallback-x11` / `--device=dri` | Native Wayland (with X11 fallback) and GPU acceleration via `zypak-wrapper`. |

## Host Binary Bridging

At runtime, Ollama Studio inspects `process.env.FLATPAK_ID` (see `src/main/env/runtime.ts`):
- **Inside Flatpak:** Commands targeting host binaries are wrapped with `flatpak-spawn --host --directory=<cwd> --env=...`.
- **Outside Flatpak (Native):** Commands execute directly on the host.
