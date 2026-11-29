#!/usr/bin/env bash
set -euo pipefail

export TMPDIR="${XDG_RUNTIME_DIR}/app/${FLATPAK_ID:-io.github.jemraider21.OllamaStudio}"
mkdir -p "${TMPDIR}"

exec zypak-wrapper /app/main/ollama-studio --ozone-platform-hint=auto "$@"
