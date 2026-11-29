import type { AppRuntimeInfo, NavigationTab, OllamaPingResult } from '@shared/types/ipc';

interface ViewContextProps {
  activeTab: NavigationTab;
  runtimeInfo?: AppRuntimeInfo;
  pingResult?: OllamaPingResult;
}

const SECTION_DESCRIPTIONS: Record<
  NavigationTab,
  { title: string; subtitle: string; planned: string[]; phase: string }
> = {
  discover: {
    title: 'Model Discovery',
    subtitle:
      'Search and pull models from Ollama Library, Hugging Face GGUF repositories, and custom registries.',
    phase: 'Phase 1',
    planned: [
      'Ollama Library (ollama.com) search with capability filters (tools, vision, thinking)',
      'Hugging Face GGUF search with quantization breakdown and VRAM fit badges',
      'Pluggable OCI registries & Cloud AI providers (OpenAI, Anthropic, Google Gemini, OpenRouter)'
    ]
  },
  library: {
    title: 'Local Model Library',
    subtitle:
      'Inspect installed Ollama models, monitor loaded VRAM/RAM models, and manage pull queues.',
    phase: 'Phase 1',
    planned: [
      'Installed models table via /api/tags and /api/show metadata inspector',
      'Active / running models monitor (/api/ps) with one-click unload',
      'VRAM/RAM fit estimation from local Linux GPU and system memory detection'
    ]
  },
  chat: {
    title: 'Chat Playground',
    subtitle:
      'Multi-session local and cloud chat with full inference controls, attachments, and streaming telemetry.',
    phase: 'Phase 2',
    planned: [
      'SQLite-backed chat sessions with search, branching, and Markdown/JSON export',
      'Unified model selector across local Ollama, remote Ollama hosts, and Cloud AI APIs',
      'Collapsible thinking blocks, vision/file attachments, TTFT and tok/s telemetry'
    ]
  },
  harnesses: {
    title: 'Agent Harness Workspace',
    subtitle:
      'Bionic-style Code and Work project spaces supporting OpenCode, Hermes, and any custom CLI harness.',
    phase: 'Phase 3',
    planned: [
      'Code Projects & Work Projects bound to local directories with per-project model routing',
      'Built-in OpenCode & Hermes adapters plus Custom CLI Harness builder',
      'Hybrid embedded PTY terminal (with flatpak-spawn --host bridge) & structured ACP/HTTP UI',
      'Ephemeral env/flag injection by default + opt-in "Write to Project Config" preview'
    ]
  },
  server: {
    title: 'Local Server & Traffic Inspector',
    subtitle:
      'Manage local and remote Ollama hosts and inspect live /api/* and /v1/* agent traffic.',
    phase: 'Phase 4',
    planned: [
      'Local & remote Ollama host profiles with latency and version monitoring',
      'Linux daemon status detection (systemd ollama.service / standalone)',
      'Toggleable local inspecting HTTP proxy (127.0.0.1:11435) for debugging harness requests'
    ]
  },
  settings: {
    title: 'Settings & Runtime Environment',
    subtitle:
      'Configure providers, encrypted API keys, Flatpak host bridge status, and XDG data directories.',
    phase: 'Phase 0–4',
    planned: [
      'Encrypted Cloud AI & Hugging Face keys via Electron safeStorage (libsecret)',
      'Custom ModelProvider & HarnessAdapter JSON/UI definitions',
      'Dark/light theme and XDG directory inspection'
    ]
  }
};

export function LeftSidebarContent({ activeTab }: { activeTab: NavigationTab }) {
  const lists: Record<NavigationTab, string[]> = {
    discover: ['Ollama Library', 'Hugging Face (GGUF)', 'Cloud AI Providers', 'Custom Registries'],
    library: ['Installed Models', 'Loaded in Memory', 'Pull Queue'],
    chat: ['New Session (Phase 2)', 'System Prompt Presets'],
    harnesses: ['Code Projects', 'Work Projects', 'Installed Harnesses (OpenCode, Hermes)'],
    server: ['Local Ollama (127.0.0.1:11434)', 'Remote Hosts', 'Traffic Inspector Proxy'],
    settings: ['General & Appearance', 'Providers & API Keys', 'Flatpak & Host Bridge']
  };

  return (
    <div className="space-y-1">
      {lists[activeTab].map((entry) => (
        <div
          key={entry}
          className="rounded-md px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {entry}
        </div>
      ))}
    </div>
  );
}

export function MainWorkspaceContent({
  activeTab,
  runtimeInfo,
  pingResult
}: ViewContextProps) {
  const section = SECTION_DESCRIPTIONS[activeTab];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold text-[var(--text-primary)]">
              {section.title}
            </h1>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {section.subtitle}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)]">
            {section.phase}
          </span>
        </div>

        <ul className="mt-4 space-y-2 border-t border-[var(--border-subtle)] pt-4 text-xs text-[var(--text-secondary)]">
          {section.planned.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Live Environment Diagnostics Card */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
          <h2 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Runtime Environment
          </h2>
          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-muted)]">App ID</dt>
              <dd className="font-mono text-[var(--text-primary)]">
                {runtimeInfo?.appId ?? '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Execution Mode</dt>
              <dd className="text-[var(--text-primary)]">
                {runtimeInfo?.isFlatpak
                  ? `Flatpak (${runtimeInfo.flatpakId})`
                  : 'Native Host'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Platform / Arch</dt>
              <dd className="font-mono text-[var(--text-primary)]">
                {runtimeInfo ? `${runtimeInfo.platform} (${runtimeInfo.arch})` : '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Electron / Node</dt>
              <dd className="font-mono text-[var(--text-primary)]">
                {runtimeInfo
                  ? `${runtimeInfo.electronVersion} / ${runtimeInfo.nodeVersion}`
                  : '—'}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
          <h2 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Host Ollama Connection
          </h2>
          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Endpoint</dt>
              <dd className="font-mono text-[var(--text-primary)]">
                {pingResult?.hostUrl ?? 'http://127.0.0.1:11434'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Status</dt>
              <dd
                className={
                  pingResult?.connected
                    ? 'font-medium text-[var(--success)]'
                    : 'font-medium text-[var(--warning)]'
                }
              >
                {pingResult?.connected ? 'Connected' : 'Not Connected'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Server Version</dt>
              <dd className="font-mono text-[var(--text-primary)]">
                {pingResult?.version ?? '—'}
              </dd>
            </div>
            {pingResult?.error && (
              <div className="pt-1 text-[11px] text-[var(--text-muted)]">
                {pingResult.error}
              </div>
            )}
          </dl>
        </div>
      </div>
    </div>
  );
}

export function RightInspectorContent({
  runtimeInfo
}: {
  runtimeInfo?: AppRuntimeInfo;
}) {
  return (
    <div className="space-y-4 text-xs">
      <div>
        <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          XDG Paths
        </h3>
        <div className="mt-2 space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 font-mono text-[11px] break-all text-[var(--text-secondary)]">
          <div>
            <span className="text-[var(--text-muted)]">config: </span>
            {runtimeInfo?.paths.configDir ?? '—'}
          </div>
          <div>
            <span className="text-[var(--text-muted)]">data: </span>
            {runtimeInfo?.paths.dataDir ?? '—'}
          </div>
          <div>
            <span className="text-[var(--text-muted)]">cache: </span>
            {runtimeInfo?.paths.cacheDir ?? '—'}
          </div>
        </div>
      </div>

      <div>
        <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Phase 0 Status
        </h3>
        <p className="mt-1.5 leading-relaxed text-[var(--text-secondary)]">
          Desktop shell, typed IPC bridge, Flatpak runtime detection, and LM
          Studio–style layout are active. Model providers and Ollama library
          controls land in Phase 1.
        </p>
      </div>
    </div>
  );
}
