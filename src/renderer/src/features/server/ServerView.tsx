import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  Loader2,
  Play,
  Power,
  Radio,
  RefreshCw,
  RotateCw,
  Search,
  Server,
  Sliders,
  Square,
  Terminal,
  Trash2,
  Zap
} from 'lucide-react';
import type { OllamaPingResult } from '@shared/types/ipc';
import type {
  OllamaHostProfile,
  InstalledOllamaModel,
  LocalOllamaStatus,
  RunningOllamaModel
} from '@shared/types/ollama';
import {
  buildSystemdOverrideContent,
  type OllamaDaemonConfig,
  type OllamaDaemonState,
  type OllamaKvCacheType,
  type ProxyConfig,
  type ProxyStatus,
  type SystemdOllamaAction,
  type SystemdOllamaStatus,
  type TrafficLogEntry
} from '@shared/types/server';
import { ModelTuningPanel } from '@renderer/components/common/ModelTuningPanel';
import { cn } from '@renderer/lib/cn';
import { formatBytes } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';
import { GpuTelemetryPanel } from './GpuTelemetryPanel';
import { ModelActivityConsole } from './ModelActivityConsole';

interface ServerViewProps {
  activeHost?: OllamaHostProfile;
  pingResult?: OllamaPingResult;
  localStatus?: LocalOllamaStatus;
  installedModels: InstalledOllamaModel[];
  runningModels: RunningOllamaModel[];
  proxyStatus: ProxyStatus | null;
  trafficLogs: TrafficLogEntry[];
  daemonState?: OllamaDaemonState;
  onRefreshModels: () => void;
  onLoadModel: (modelName: string) => Promise<void>;
  onUnloadModel: (modelName: string) => Promise<void>;
  onStartProxy: () => Promise<void>;
  onStopProxy: () => Promise<void>;
  onUpdateProxyConfig: (patch: Partial<ProxyConfig>) => Promise<void>;
  onClearTrafficLogs: () => Promise<void>;
  onSaveDaemonConfig: (patch: Partial<OllamaDaemonConfig>) => Promise<void>;
  onStartManagedOllama: () => Promise<{ started: boolean; message: string }>;
  onStopManagedOllama: () => Promise<{ stopped: boolean; message: string }>;
}

const CTX_SLIDER_STEPS = [4096, 8192, 16384, 32768, 65536, 131072, 262144];
const GPU_OVERHEAD_PRESETS_MB = [
  { mb: 0, label: '0 MB' },
  { mb: 256, label: '256 MB' },
  { mb: 512, label: '512 MB' },
  { mb: 1024, label: '1 GB' },
  { mb: 2048, label: '2 GB' }
];

function formatTimeOnly(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour12: false });
}

export function ServerView({
  activeHost,
  pingResult,
  localStatus,
  installedModels,
  runningModels,
  proxyStatus,
  trafficLogs,
  daemonState,
  onRefreshModels,
  onLoadModel,
  onUnloadModel,
  onStartProxy,
  onStopProxy,
  onUpdateProxyConfig,
  onClearTrafficLogs,
  onSaveDaemonConfig,
  onStartManagedOllama,
  onStopManagedOllama
}: ServerViewProps) {
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const serverSubTab = useAppStore((s) => s.serverSubTab);
  const setServerSubTab = useAppStore((s) => s.setServerSubTab);
  const selectedTrafficId = useAppStore((s) => s.selectedTrafficId);
  const setSelectedTrafficId = useAppStore((s) => s.setSelectedTrafficId);
  const activeHostId = useAppStore((s) => s.activeHostId);
  const activeHostUrl = useAppStore((s) => s.activeHostUrl);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const setSelectedModel = useAppStore((s) => s.setSelectedModel);
  const activityState = useAppStore((s) => s.activityState);
  const telemetryState = useAppStore((s) => s.telemetryState);
  const setTelemetryState = useAppStore((s) => s.setTelemetryState);
  const appSettings = useAppStore((s) => s.appSettings);

  // Collapsible section toggles + per-model pill shrink/expand state
  const [loadedSectionOpen, setLoadedSectionOpen] = useState(true);
  const [loadModelsSectionOpen, setLoadModelsSectionOpen] = useState(true);
  const [activityDrawerOpen, setActivityDrawerOpen] = useState(true);
  const [shrunkLoadedModels, setShrunkLoadedModels] = useState<Record<string, boolean>>({});

  // Loaded & tuning state
  const [tuningModelName, setTuningModelName] = useState<string | null>(null);
  const [busyUnload, setBusyUnload] = useState<string | null>(null);
  const [busyQuickLoad, setBusyQuickLoad] = useState(false);
  const [quickLoadNotice, setQuickLoadNotice] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [preloadModelName, setPreloadModelName] = useState<string>('');

  // Initialize preloadModelName once when empty or if the previously chosen model was deleted.
  // Never overwrite a user's explicit dropdown choice with the header's selectedModel.
  useEffect(() => {
    const stillExists =
      preloadModelName !== '' &&
      installedModels.some((m) => m.name === preloadModelName);
    if (stillExists) return;

    if (
      selectedModel?.providerType === 'ollama-host' &&
      installedModels.some((m) => m.name === selectedModel.id)
    ) {
      setPreloadModelName(selectedModel.id);
    } else if (installedModels.length > 0) {
      setPreloadModelName(installedModels[0].name);
    } else {
      setPreloadModelName('');
    }
  }, [installedModels, preloadModelName, selectedModel]);

  const [proxyBusy, setProxyBusy] = useState(false);
  const [proxyErr, setProxyErr] = useState<string | null>(null);
  const [portDraft, setPortDraft] = useState<string>(
    String(proxyStatus?.config.port ?? 11435)
  );
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  // Traffic filter state
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'ollama' | 'openai' | 'errors'>('all');

  // Daemon & systemd boot control state
  const [daemonBusy, setDaemonBusy] = useState(false);
  const [daemonNotice, setDaemonNotice] = useState<string | null>(null);
  const [systemdStatus, setSystemdStatus] = useState<SystemdOllamaStatus | null>(null);
  const [systemdBusy, setSystemdBusy] = useState<SystemdOllamaAction | 'refresh' | null>(null);
  const [overridePreviewOpen, setOverridePreviewOpen] = useState(false);

  useEffect(() => {
    if (serverSubTab !== 'daemon') return;
    let cancelled = false;
    void window.ollamaStudio.getSystemdOllamaStatus().then((status) => {
      if (!cancelled) setSystemdStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, [serverSubTab]);

  const handleRefreshSystemd = async () => {
    setSystemdBusy('refresh');
    try {
      const status = await window.ollamaStudio.getSystemdOllamaStatus();
      setSystemdStatus(status);
    } finally {
      setSystemdBusy(null);
    }
  };

  const handleControlSystemd = async (action: SystemdOllamaAction) => {
    setSystemdBusy(action);
    setDaemonNotice(null);
    try {
      const result = await window.ollamaStudio.controlSystemdOllama(action);
      setSystemdStatus(result.status);
      setDaemonNotice(result.message);
      if (result.ok && (action === 'start' || action === 'stop' || action === 'restart')) {
        onRefreshModels();
      }
    } finally {
      setSystemdBusy(null);
    }
  };

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trafficLogs.filter((entry) => {
      if (kindFilter === 'ollama' && entry.endpointKind !== 'ollama') return false;
      if (kindFilter === 'openai' && entry.endpointKind !== 'openai') return false;
      if (kindFilter === 'errors' && entry.status !== 'error') return false;
      if (!q) return true;
      return (
        entry.path.toLowerCase().includes(q) ||
        entry.method.toLowerCase().includes(q) ||
        (entry.model?.toLowerCase().includes(q) ?? false) ||
        String(entry.statusCode ?? '').includes(q)
      );
    });
  }, [kindFilter, search, trafficLogs]);

  const handleToggleProxy = async () => {
    setProxyBusy(true);
    setProxyErr(null);
    try {
      if (proxyStatus?.running) {
        await onStopProxy();
      } else {
        const parsedPort = Number(portDraft);
        if (Number.isFinite(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535) {
          await onUpdateProxyConfig({ port: Math.round(parsedPort) });
        }
        await onStartProxy();
      }
    } catch (err) {
      setProxyErr(err instanceof Error ? err.message : 'Failed to toggle proxy');
    } finally {
      setProxyBusy(false);
    }
  };

  const handleCopy = (label: string, text: string) => {
    void window.ollamaStudio.writeClipboardText(text);
    setCopiedUrl(label);
    setTimeout(() => setCopiedUrl((cur) => (cur === label ? null : cur)), 1500);
  };

  const daemonConfig = daemonState?.config;
  const ctxSliderIndex = daemonConfig
    ? Math.max(
        0,
        CTX_SLIDER_STEPS.findIndex((step) => step >= daemonConfig.contextLength)
      )
    : 3;

  const totalLoadedVramBytes = useMemo(
    () => runningModels.reduce((sum, item) => sum + item.size_vram, 0),
    [runningModels]
  );

  const allLoadedShrunk =
    runningModels.length > 0 &&
    runningModels.every((m) => Boolean(shrunkLoadedModels[m.name]));

  const toggleAllLoadedPills = () => {
    const nextShrunk = !allLoadedShrunk;
    const nextMap: Record<string, boolean> = {};
    for (const item of runningModels) {
      nextMap[item.name] = nextShrunk;
    }
    setShrunkLoadedModels(nextMap);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-1">
          <button
            type="button"
            onClick={() => setServerSubTab('loaded')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors',
              serverSubTab === 'loaded'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            <Zap className="h-3.5 w-3.5" />
            Loaded Models & Tuning ({runningModels.length})
          </button>
          <button
            type="button"
            onClick={() => setServerSubTab('activity')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors',
              serverSubTab === 'activity'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            <Terminal className="h-3.5 w-3.5" />
            Model Activity ({activityState.entries.length})
          </button>
          <button
            type="button"
            onClick={() => setServerSubTab('traffic')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors',
              serverSubTab === 'traffic'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            <Activity className="h-3.5 w-3.5" />
            Proxy & Traffic ({trafficLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setServerSubTab('daemon')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors',
              serverSubTab === 'daemon'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            <Server className="h-3.5 w-3.5" />
            Local Daemon & Tuning
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <span>
            Upstream:{' '}
            <code className="font-mono text-[var(--text-primary)]">
              {pingResult?.hostUrl ?? activeHostUrl}
            </code>
          </span>
        </div>
      </div>

      {/* Sub-tab 0: Dedicated Loaded Models & Model Tuning Hub */}
      {serverSubTab === 'loaded' && (
        <div className="space-y-4">
          {/* Live GPU Telemetry & VRAM Sparklines */}
          <GpuTelemetryPanel
            telemetry={telemetryState}
            runningCount={runningModels.length}
            onSampleNow={async () => {
              await window.ollamaStudio.sampleTelemetryNow();
              const next = await window.ollamaStudio.getTelemetryState();
              setTelemetryState(next);
            }}
            onUnloadAll={async () => {
              await window.ollamaStudio.unloadAllModels(activeHostUrl);
              onRefreshModels();
            }}
          />

          {/* Collapsible Section 1: Loaded Models in Memory */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <button
                type="button"
                onClick={() => setLoadedSectionOpen((prev) => !prev)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                {loadedSectionOpen ? (
                  <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                )}
                <Zap className="h-4 w-4 shrink-0 text-emerald-400" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                      Loaded Models in Memory
                    </h2>
                    <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                      {runningModels.length} loaded
                    </span>
                    {totalLoadedVramBytes > 0 && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                        {formatBytes(totalLoadedVramBytes)} VRAM
                      </span>
                    )}
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-1.5">
                {loadedSectionOpen && runningModels.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleAllLoadedPills}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {allLoadedShrunk ? 'Expand All' : 'Shrink All'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onRefreshModels}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </button>
              </div>
            </div>

            {loadedSectionOpen && (
              <div className="border-t border-[var(--border-subtle)] p-4">
                {runningModels.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)]/40 p-6 text-center">
                    <Zap className="mx-auto h-6 w-6 text-[var(--text-muted)]" />
                    <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                      No models are currently loaded in VRAM/RAM
                    </p>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">
                      {installedModels.length > 0 ? (
                        <>
                          Expand <strong>Load &amp; Tune Models</strong> below to load a model
                          with defaults or tune its context length.
                        </>
                      ) : (
                        <>
                          Pull a model from{' '}
                          <button
                            type="button"
                            className="text-[var(--accent)] underline"
                            onClick={() => setActiveTab('discover')}
                          >
                            Discover
                          </button>{' '}
                          to load it here.
                        </>
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {runningModels.map((item) => {
                      const vramPct =
                        item.size > 0
                          ? Math.min(100, Math.round((item.size_vram / item.size) * 100))
                          : 0;
                      const isShrunk = Boolean(shrunkLoadedModels[item.name]);
                      const isTuning = tuningModelName === item.name;
                      const isSelected =
                        selectedModel?.providerId === `ollama-host:${activeHostId}` &&
                        selectedModel?.id === item.name;

                      return (
                        <div
                          key={item.name}
                          className={cn(
                            'rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 transition-colors',
                            isShrunk ? 'px-3 py-2' : 'space-y-3 p-3.5'
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setShrunkLoadedModels((prev) => ({
                                  ...prev,
                                  [item.name]: !prev[item.name]
                                }))
                              }
                              title={isShrunk ? 'Expand model details' : 'Shrink to compact pill'}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              {isShrunk ? (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                              )}
                              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="truncate font-mono text-xs font-semibold text-[var(--text-primary)]">
                                    {item.name}
                                  </span>
                                  {item.context_length ? (
                                    <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--accent)]">
                                      {item.context_length.toLocaleString()} ctx
                                    </span>
                                  ) : null}
                                  {isShrunk && (
                                    <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                      {formatBytes(item.size_vram)} VRAM · {vramPct}% GPU
                                    </span>
                                  )}
                                </div>
                                {!isShrunk && (
                                  <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                                    Total: {formatBytes(item.size)} · VRAM:{' '}
                                    {formatBytes(item.size_vram)} ({vramPct}% GPU /{' '}
                                    {100 - vramPct}% CPU)
                                  </div>
                                )}
                              </div>
                            </button>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedModel({
                                    id: item.name,
                                    providerId: `ollama-host:${activeHostId}`,
                                    providerName: activeHost?.name ?? activeHostId,
                                    providerType: 'ollama-host',
                                    displayName: item.name,
                                    isLocal: activeHost?.isLocal ?? (activeHostId === 'local-default'),
                                    capabilities: [],
                                    sizeBytes: item.size,
                                    contextLength: item.context_length,
                                    hostId: activeHostId
                                  })
                                }
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                                  isSelected
                                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                                    : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:border-emerald-500/40 hover:text-emerald-400'
                                )}
                              >
                                {isSelected ? (
                                  <>
                                    <Check className="h-3 w-3" />
                                    Active
                                  </>
                                ) : (
                                  'Use'
                                )}
                              </button>
                              {!isShrunk && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTuningModelName(isTuning ? null : item.name)
                                  }
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                                    isTuning
                                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                      : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                                  )}
                                >
                                  <Sliders className="h-3 w-3" />
                                  {isTuning ? 'Hide Tuning' : 'Tune'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyUnload === item.name}
                                onClick={async () => {
                                  setBusyUnload(item.name);
                                  try {
                                    await onUnloadModel(item.name);
                                  } finally {
                                    setBusyUnload(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-red-500/30 bg-red-500/10 px-2 py-1 text-[11px] font-medium text-red-400 hover:bg-red-500/20 disabled:opacity-50"
                              >
                                <Power className="h-3 w-3" />
                                {busyUnload === item.name ? 'Ejecting...' : 'Eject'}
                              </button>
                            </div>
                          </div>

                          {!isShrunk && (
                            <>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-panel)]">
                                <div
                                  className="h-full bg-emerald-500 transition-all"
                                  style={{ width: `${vramPct}%` }}
                                />
                              </div>

                              {isTuning && (
                                <ModelTuningPanel
                                  modelName={item.name}
                                  hostUrl={activeHostUrl}
                                  initialTuning={{
                                    numCtx: item.context_length ?? 4096,
                                    keepAlive: '15m'
                                  }}
                                  onReloaded={onRefreshModels}
                                  onAliasCreated={(newModelName) => {
                                    onRefreshModels();
                                    setSelectedModel({
                                      id: newModelName,
                                      providerId: `ollama-host:${activeHostId}`,
                                      providerName: activeHost?.name ?? activeHostId,
                                      providerType: 'ollama-host',
                                      displayName: newModelName,
                                      isLocal: activeHost?.isLocal ?? (activeHostId === 'local-default'),
                                      capabilities: [],
                                      hostId: activeHostId
                                    });
                                  }}
                                />
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Collapsible Section 2: Load & Tune Models */}
          {installedModels.length > 0 && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setLoadModelsSectionOpen((prev) => !prev)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  {loadModelsSectionOpen ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <Sliders className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      Load &amp; Tune Models
                    </h3>
                    <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                      {installedModels.length} installed
                    </span>
                    {!loadModelsSectionOpen && preloadModelName && (
                      <span className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                        · {preloadModelName}
                      </span>
                    )}
                  </div>
                </button>
              </div>

              {loadModelsSectionOpen && (
                <div className="space-y-3 border-t border-[var(--border-subtle)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Pick any local Ollama model to load with its defaults, tune context
                      length, or save a zero-copy tuned variant.
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value={preloadModelName}
                        onChange={(e) => {
                          setPreloadModelName(e.target.value);
                          setQuickLoadNotice(null);
                        }}
                        className="max-w-sm rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        {installedModels.map((m) => (
                          <option key={m.name} value={m.name}>
                            {m.name} ({formatBytes(m.size)})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!preloadModelName || busyQuickLoad}
                        onClick={async () => {
                          if (!preloadModelName) return;
                          setBusyQuickLoad(true);
                          setQuickLoadNotice(null);
                          try {
                            await onLoadModel(preloadModelName);
                            setQuickLoadNotice({
                              kind: 'ok',
                              text: `Loaded "${preloadModelName}" into memory with its default parameters.`
                            });
                          } catch (err) {
                            setQuickLoadNotice({
                              kind: 'err',
                              text:
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to load model into memory'
                            });
                          } finally {
                            setBusyQuickLoad(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-emerald-500/50 hover:text-emerald-400 disabled:opacity-40"
                      >
                        {busyQuickLoad ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5 text-emerald-400" />
                        )}
                        {busyQuickLoad ? 'Loading...' : 'Load with Defaults'}
                      </button>
                    </div>
                  </div>

                  {quickLoadNotice && (
                    <div
                      className={cn(
                        'rounded-md border px-2.5 py-1.5 text-[11px]',
                        quickLoadNotice.kind === 'ok'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                          : 'border-red-500/30 bg-red-500/10 text-red-400'
                      )}
                    >
                      {quickLoadNotice.text}
                    </div>
                  )}

                  {preloadModelName && (
                    <ModelTuningPanel
                      key={preloadModelName}
                      modelName={preloadModelName}
                      hostUrl={activeHostUrl}
                      initialTuning={(() => {
                        const running = runningModels.find((r) => r.name === preloadModelName);
                        return running?.context_length
                          ? { numCtx: running.context_length, keepAlive: '15m' }
                          : undefined;
                      })()}
                      onReloaded={onRefreshModels}
                      onAliasCreated={(newModelName) => {
                        onRefreshModels();
                        setPreloadModelName(newModelName);
                        setSelectedModel({
                          id: newModelName,
                          providerId: `ollama-host:${activeHostId}`,
                          providerName: activeHost?.name ?? activeHostId,
                          providerType: 'ollama-host',
                          displayName: newModelName,
                          isLocal: activeHost?.isLocal ?? (activeHostId === 'local-default'),
                          capabilities: [],
                          hostId: activeHostId
                        });
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Section 3: Live Model Activity Console */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
            <button
              type="button"
              onClick={() => setActivityDrawerOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
            >
              <div className="flex items-center gap-2">
                {activityDrawerOpen ? (
                  <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
                )}
                <Terminal className="h-4 w-4 text-[var(--accent)]" />
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  Live Model Activity
                </span>
                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                  {activityState.entries.length} events
                </span>
              </div>
              <span className="text-[11px] text-[var(--text-muted)]">
                {activityDrawerOpen ? 'Collapse' : 'Expand'}
              </span>
            </button>

            {activityDrawerOpen && (
              <div className="border-t border-[var(--border-subtle)] p-4">
                <ModelActivityConsole
                  compact
                  onOpenFull={() => setServerSubTab('activity')}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-tab 1: Full-Size Live Model Activity Console */}
      {serverSubTab === 'activity' && (
        <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Live Model Activity &amp; Server Console
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Real-time printout of model loads, context tuning, Chat inference metrics,
              proxied harness requests, and live Ollama server logs.
            </p>
          </div>
          <ModelActivityConsole />
        </div>
      )}

      {/* Sub-tab 1: Inspecting Proxy & Live Traffic Inspector */}
      {serverSubTab === 'traffic' && (
        <div className="space-y-4">
          {/* Proxy Control Card */}
          <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Radio
                  className={cn(
                    'h-4 w-4',
                    proxyStatus?.running
                      ? 'animate-pulse text-[var(--success)]'
                      : 'text-[var(--text-muted)]'
                  )}
                />
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                    <span>Local Inspecting HTTP Proxy</span>
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-medium',
                        proxyStatus?.running
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                      )}
                    >
                      {proxyStatus?.running ? 'Listening' : 'Stopped'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    Forwards native <code className="font-mono">/api/*</code> and
                    OpenAI-compatible <code className="font-mono">/v1/*</code> requests to
                    your active Ollama host while capturing live streaming payloads & token
                    metrics.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={proxyBusy}
                onClick={() => void handleToggleProxy()}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50',
                  proxyStatus?.running ? 'bg-red-500/90' : 'bg-[var(--accent)]'
                )}
              >
                {proxyBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : proxyStatus?.running ? (
                  <Square className="h-3 w-3 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                {proxyStatus?.running ? 'Stop Proxy' : 'Start Proxy'}
              </button>
            </div>

            {proxyErr && (
              <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-400">
                {proxyErr}
              </div>
            )}

            {/* Proxy Endpoints + Controls */}
            <div className="grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-3 md:grid-cols-2">
              <div className="space-y-1.5 text-xs">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  Proxy Endpoints
                </div>
                {[
                  {
                    label: 'Ollama Native',
                    url: proxyStatus?.listenUrl ?? `http://127.0.0.1:${portDraft}`
                  },
                  {
                    label: 'OpenAI-Compat',
                    url: `${proxyStatus?.listenUrl ?? `http://127.0.0.1:${portDraft}`}/v1`
                  }
                ].map((ep) => (
                  <div
                    key={ep.label}
                    className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5"
                  >
                    <span className="text-[11px] text-[var(--text-muted)]">{ep.label}</span>
                    <div className="flex items-center gap-1.5">
                      <code className="font-mono text-[11px] text-[var(--text-primary)]">
                        {ep.url}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(ep.label, ep.url)}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        {copiedUrl === ep.label ? (
                          <Check className="h-3 w-3 text-[var(--success)]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                    <span>Port</span>
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={portDraft}
                      onChange={(e) => setPortDraft(e.target.value)}
                      onBlur={() => {
                        const p = Number(portDraft);
                        if (Number.isFinite(p) && p >= 1024 && p <= 65535) {
                          void onUpdateProxyConfig({ port: Math.round(p) });
                        }
                      }}
                      className="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </label>

                  <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                    <span>Inject Default num_ctx</span>
                    <select
                      value={proxyStatus?.config.injectDefaultNumCtx ?? ''}
                      onChange={(e) =>
                        void onUpdateProxyConfig({
                          injectDefaultNumCtx: e.target.value
                            ? Number(e.target.value)
                            : null
                        })
                      }
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      <option value="">Off</option>
                      <option value="8192">8K</option>
                      <option value="16384">16K</option>
                      <option value="32768">32K</option>
                      <option value="65536">64K</option>
                      <option value="131072">128K</option>
                    </select>
                  </label>
                </div>

                <label className="flex cursor-pointer items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
                  <span className="text-[11px] text-[var(--text-primary)]">
                    Route Agent Harnesses (OpenCode, Hermes, etc.) Through Proxy
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(proxyStatus?.config.routeHarnessesThroughProxy)}
                    onChange={(e) =>
                      void onUpdateProxyConfig({
                        routeHarnessesThroughProxy: e.target.checked
                      })
                    }
                    className="accent-[var(--accent)]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    Enable Permissive CORS Headers (<code className="font-mono">*</code>)
                  </span>
                  <input
                    type="checkbox"
                    checked={proxyStatus?.config.enableCors ?? true}
                    onChange={(e) =>
                      void onUpdateProxyConfig({ enableCors: e.target.checked })
                    }
                    className="accent-[var(--accent)]"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Live Traffic Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-56 flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1.5">
              <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter traffic by path, model, or status..."
                className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'ollama', label: '/api/*' },
                  { id: 'openai', label: '/v1/*' },
                  { id: 'errors', label: 'Errors' }
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setKindFilter(pill.id)}
                  className={cn(
                    'rounded-md border px-2 py-1 text-[11px] transition-colors',
                    kindFilter === pill.id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {pill.label}
                </button>
              ))}

              <button
                type="button"
                disabled={trafficLogs.length === 0}
                onClick={() => {
                  setSelectedTrafficId(null);
                  void onClearTrafficLogs();
                }}
                className="ml-1 inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-red-500/40 hover:text-red-400 disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            </div>
          </div>

          {/* Live Traffic Table */}
          {filteredLogs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-panel)] p-10 text-center">
              <Activity className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                No captured traffic yet
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Start the proxy above, enable{' '}
                <strong>Route Agent Harnesses Through Proxy</strong>, and launch OpenCode or
                Hermes (or send requests to <code className="font-mono">127.0.0.1:11435</code>)
                to inspect every prompt, tool call, and streaming response in real time.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] text-[var(--text-muted)]">
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Method / Path</th>
                    <th className="px-3 py-2 font-medium">Model</th>
                    <th className="px-3 py-2 font-medium">TTFT / Latency</th>
                    <th className="px-3 py-2 font-medium">Tokens</th>
                    <th className="px-3 py-2 text-right font-medium">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLogs.map((entry) => {
                    const isSelected = selectedTrafficId === entry.id;
                    return (
                      <tr
                        key={entry.id}
                        onClick={() => setSelectedTrafficId(entry.id)}
                        className={cn(
                          'cursor-pointer border-b border-[var(--border-subtle)] last:border-b-0 transition-colors',
                          isSelected
                            ? 'bg-[var(--accent-soft)]'
                            : 'hover:bg-[var(--bg-hover)]'
                        )}
                      >
                        <td className="px-3 py-2">
                          {entry.status === 'in-flight' ? (
                            <span className="inline-flex items-center gap-1 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              LIVE
                            </span>
                          ) : (
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 font-mono text-[10px] font-medium',
                                entry.status === 'completed'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-red-500/15 text-red-400'
                              )}
                            >
                              {entry.statusCode ?? 'ERR'}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px]">
                          <span className="mr-1.5 font-semibold text-[var(--accent)]">
                            {entry.method}
                          </span>
                          <span className="text-[var(--text-primary)]">{entry.path}</span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[var(--text-secondary)]">
                          {entry.model ?? '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[var(--text-secondary)]">
                          {entry.ttftMs !== null ? `${entry.ttftMs}ms / ` : ''}
                          {entry.latencyMs !== null ? `${entry.latencyMs}ms` : '…'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[var(--text-muted)]">
                          {entry.promptTokens !== null || entry.completionTokens !== null
                            ? `${entry.promptTokens ?? 0} → ${entry.completionTokens ?? 0}`
                            : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[11px] text-[var(--text-muted)]">
                          {formatTimeOnly(entry.timestamp)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Sub-tab 2: Local Ollama Daemon & Server-Wide Tuning */}
      {serverSubTab === 'daemon' && daemonConfig && (
        <div className="space-y-4">
          {/* Card 1: System Boot & Startup Lifecycle */}
          <div className="space-y-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                  <Power className="h-4 w-4 text-[var(--accent)]" />
                  System Boot &amp; Startup Lifecycle
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Control whether the system Ollama daemon starts automatically when your PC
                  boots, or let Ollama Studio start and stop its own managed instance on
                  demand.
                </p>
              </div>
              <button
                type="button"
                disabled={systemdBusy !== null}
                onClick={() => void handleRefreshSystemd()}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                <RefreshCw
                  className={cn('h-3.5 w-3.5', systemdBusy === 'refresh' && 'animate-spin')}
                />
                Refresh Status
              </button>
            </div>

            {daemonNotice && (
              <div className="rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text-primary)]">
                {daemonNotice}
              </div>
            )}

            {/* Host systemd ollama.service Controls */}
            <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      System Service (<code className="font-mono">ollama.service</code>)
                    </span>
                    {systemdStatus?.available ? (
                      systemdStatus.unitFound ? (
                        <>
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10px] font-medium',
                              systemdStatus.isActive
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : 'bg-[var(--bg-panel)] text-[var(--text-muted)]'
                            )}
                          >
                            {systemdStatus.isActive ? 'Running' : systemdStatus.activeState}
                          </span>
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10px] font-medium',
                              systemdStatus.startOnBoot
                                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                : 'bg-amber-500/15 text-amber-400'
                            )}
                          >
                            {systemdStatus.startOnBoot ? 'Starts on Boot' : 'Off on Boot'}
                          </span>
                        </>
                      ) : (
                        <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                          Unit not installed
                        </span>
                      )
                    ) : (
                      <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        {localStatus?.systemdState ?? 'systemd unavailable'}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Toggle boot startup or control the system daemon (uses your desktop
                    PolicyKit prompt — no root password stored).
                  </p>
                </div>

                {systemdStatus?.available && systemdStatus.unitFound && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={systemdBusy !== null}
                      onClick={() =>
                        void handleControlSystemd(
                          systemdStatus.startOnBoot ? 'disable' : 'enable'
                        )
                      }
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50',
                        systemdStatus.startOnBoot
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'
                          : 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-90'
                      )}
                    >
                      {systemdBusy === 'enable' || systemdBusy === 'disable' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Power className="h-3.5 w-3.5" />
                      )}
                      {systemdStatus.startOnBoot ? 'Disable on Boot' : 'Enable on Boot'}
                    </button>

                    {systemdStatus.isActive ? (
                      <>
                        <button
                          type="button"
                          disabled={systemdBusy !== null}
                          onClick={() => void handleControlSystemd('restart')}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-50"
                        >
                          {systemdBusy === 'restart' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <RotateCw className="h-3 w-3" />
                          )}
                          Restart
                        </button>
                        <button
                          type="button"
                          disabled={systemdBusy !== null}
                          onClick={() => void handleControlSystemd('stop')}
                          className="inline-flex items-center gap-1 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20 disabled:opacity-50"
                        >
                          {systemdBusy === 'stop' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Square className="h-3 w-3 fill-current" />
                          )}
                          Stop Service
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={systemdBusy !== null}
                        onClick={() => void handleControlSystemd('start')}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {systemdBusy === 'start' ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                        Start Service
                      </button>
                    )}
                  </div>
                )}
              </div>

              {systemdStatus?.isActive && (
                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
                  Tip: While system <code className="font-mono">ollama.service</code> is
                  active on port 11434, stop it first if you want to launch a Studio-managed
                  runtime below with custom tuning variables — or apply the{' '}
                  <code className="font-mono">override.conf</code> snippet below to{' '}
                  <code className="font-mono">ollama.service</code>.
                </div>
              )}
            </div>

            {/* Studio-Managed Lifecycle Toggles */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 text-xs">
                <div>
                  <div className="font-medium text-[var(--text-primary)]">
                    Auto-Start Managed Ollama on App Launch
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Automatically start Studio-managed <code className="font-mono">ollama serve</code>{' '}
                    when Ollama Studio opens (if Ollama isn&apos;t already running).
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(daemonConfig.autoStartWithStudio)}
                  onChange={(e) =>
                    void onSaveDaemonConfig({ autoStartWithStudio: e.target.checked })
                  }
                  className="shrink-0 accent-[var(--accent)]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 text-xs">
                <div>
                  <div className="font-medium text-[var(--text-primary)]">
                    Stop Managed Ollama When Studio Closes
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Uncheck to leave your Studio-managed <code className="font-mono">ollama serve</code>{' '}
                    running in the background after quitting Ollama Studio.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={daemonConfig.stopOnStudioQuit ?? true}
                  onChange={(e) =>
                    void onSaveDaemonConfig({ stopOnStudioQuit: e.target.checked })
                  }
                  className="shrink-0 accent-[var(--accent)]"
                />
              </label>
            </div>
          </div>

          {/* Card 2: Local Ollama Server Configuration & Power-User Tuning */}
          <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Local Ollama Server Configuration &amp; Tuning
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Configure server-wide Ollama defaults (context length, Flash Attention, KV
                  cache quantization, VRAM headroom, multi-GPU spread, queue &amp; timeouts)
                  and launch a Studio-managed <code className="font-mono">ollama serve</code>{' '}
                  process.
                </p>
              </div>

              <div className="flex items-center gap-2">
                {daemonState?.managedByStudio ? (
                  <button
                    type="button"
                    disabled={daemonBusy}
                    onClick={async () => {
                      setDaemonBusy(true);
                      try {
                        const res = await onStopManagedOllama();
                        setDaemonNotice(res.message);
                      } finally {
                        setDaemonBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-red-500/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-50"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    Stop Managed Daemon
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={daemonBusy}
                    onClick={async () => {
                      setDaemonBusy(true);
                      try {
                        const res = await onStartManagedOllama();
                        setDaemonNotice(res.message);
                      } finally {
                        setDaemonBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {daemonBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    Launch Managed Ollama
                  </button>
                )}
              </div>
            </div>

            {/* Host Status Strip */}
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs sm:grid-cols-3">
              <div>
                <div className="text-[10px] text-[var(--text-muted)] uppercase">
                  Ollama Binary
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-primary)]">
                  {localStatus?.binaryPath ?? 'Not detected'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)] uppercase">
                  systemd (ollama.service)
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[var(--text-primary)]">
                  {systemdStatus?.available && systemdStatus.unitFound
                    ? `${systemdStatus.activeState} · ${systemdStatus.startOnBoot ? 'boot enabled' : 'boot disabled'}`
                    : (localStatus?.systemdState ?? 'Not active / N/A')}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-muted)] uppercase">
                  Studio-Managed Process
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[var(--text-primary)]">
                  {daemonState?.managedByStudio
                    ? `Running (PID ${daemonState.managedPid})`
                    : 'Stopped'}
                </div>
              </div>
            </div>

            {/* Server-Wide Context Length Slider */}
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--text-primary)]">
                  Default Context Length (<code className="font-mono">OLLAMA_CONTEXT_LENGTH</code>)
                </span>
                <span className="font-mono font-semibold text-[var(--accent)]">
                  {daemonConfig.contextLength.toLocaleString()} tokens (
                  {Math.round(daemonConfig.contextLength / 1024)}K)
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={CTX_SLIDER_STEPS.length - 1}
                step={1}
                value={ctxSliderIndex}
                onChange={(e) => {
                  const nextVal = CTX_SLIDER_STEPS[Number(e.target.value)] ?? 32768;
                  void onSaveDaemonConfig({ contextLength: nextVal });
                }}
                className="w-full accent-[var(--accent)]"
              />
              <div className="flex justify-between font-mono text-[10px] text-[var(--text-muted)]">
                {CTX_SLIDER_STEPS.map((step) => (
                  <button
                    key={step}
                    type="button"
                    onClick={() => void onSaveDaemonConfig({ contextLength: step })}
                    className={cn(
                      'hover:text-[var(--text-primary)]',
                      daemonConfig.contextLength === step && 'font-bold text-[var(--accent)]'
                    )}
                  >
                    {step / 1024}K
                  </button>
                ))}
              </div>
            </div>

            {/* VRAM Overhead / Headroom Reserve */}
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-[var(--text-primary)]">
                    GPU VRAM Headroom Reserve (<code className="font-mono">OLLAMA_GPU_OVERHEAD</code>)
                  </span>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    Reserve VRAM per GPU for your desktop compositor, browser, or other apps
                    to prevent GPU out-of-memory stalls.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={32768}
                    step={128}
                    value={daemonConfig.gpuOverheadMb ?? 0}
                    onChange={(e) =>
                      void onSaveDaemonConfig({
                        gpuOverheadMb: Math.max(0, Math.round(Number(e.target.value) || 0))
                      })
                    }
                    className="w-24 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-right font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">MB</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {GPU_OVERHEAD_PRESETS_MB.map((preset) => {
                  const active = (daemonConfig.gpuOverheadMb ?? 0) === preset.mb;
                  return (
                    <button
                      key={preset.mb}
                      type="button"
                      onClick={() => void onSaveDaemonConfig({ gpuOverheadMb: preset.mb })}
                      className={cn(
                        'rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors',
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Additional Runtime Variables */}
            <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Bind Address (<code className="font-mono">OLLAMA_HOST</code>)
                </span>
                <select
                  value={daemonConfig.hostBind}
                  onChange={(e) => void onSaveDaemonConfig({ hostBind: e.target.value })}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="127.0.0.1:11434">127.0.0.1:11434 (Local Only)</option>
                  <option value="0.0.0.0:11434">0.0.0.0:11434 (Expose on LAN)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  KV Cache Quantization (<code className="font-mono">OLLAMA_KV_CACHE_TYPE</code>)
                </span>
                <select
                  value={daemonConfig.kvCacheType}
                  onChange={(e) =>
                    void onSaveDaemonConfig({
                      kvCacheType: e.target.value as OllamaKvCacheType
                    })
                  }
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="f16">f16 (Full precision, highest VRAM)</option>
                  <option value="q8_0">q8_0 (~50% KV VRAM savings, recommended)</option>
                  <option value="q4_0">q4_0 (~75% KV VRAM savings for huge ctx)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Default Keep-Alive (<code className="font-mono">OLLAMA_KEEP_ALIVE</code>)
                </span>
                <select
                  value={daemonConfig.keepAlive || '5m'}
                  onChange={(e) => void onSaveDaemonConfig({ keepAlive: e.target.value })}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="5m">5m (Ollama Default)</option>
                  <option value="15m">15m</option>
                  <option value="30m">30m</option>
                  <option value="1h">1h</option>
                  <option value="-1">-1 (Keep Loaded Indefinitely)</option>
                  <option value="0">0 (Unload Immediately)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Max Loaded Models (<code className="font-mono">OLLAMA_MAX_LOADED_MODELS</code>)
                </span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={daemonConfig.maxLoadedModels}
                  onChange={(e) =>
                    void onSaveDaemonConfig({
                      maxLoadedModels: Math.max(1, Number(e.target.value) || 1)
                    })
                  }
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Parallel Requests (<code className="font-mono">OLLAMA_NUM_PARALLEL</code>)
                </span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={daemonConfig.numParallel}
                  onChange={(e) =>
                    void onSaveDaemonConfig({
                      numParallel: Math.max(1, Number(e.target.value) || 1)
                    })
                  }
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Model Load Timeout (<code className="font-mono">OLLAMA_LOAD_TIMEOUT</code>)
                </span>
                <select
                  value={daemonConfig.loadTimeout || '5m'}
                  onChange={(e) => void onSaveDaemonConfig({ loadTimeout: e.target.value })}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="2m">2m (Fast Fail)</option>
                  <option value="5m">5m (Default)</option>
                  <option value="10m">10m (Large Models)</option>
                  <option value="15m">15m (Huge / HDD Models)</option>
                  <option value="30m">30m (Extreme Cold Load)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Max Queued Requests (<code className="font-mono">OLLAMA_MAX_QUEUE</code>)
                </span>
                <input
                  type="number"
                  min={1}
                  max={4096}
                  value={daemonConfig.maxQueue ?? 512}
                  onChange={(e) =>
                    void onSaveDaemonConfig({
                      maxQueue: Math.max(1, Math.round(Number(e.target.value) || 512))
                    })
                  }
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>
            </div>

            {/* Boolean Power-User Switches */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                <div>
                  <div className="text-[var(--text-primary)]">
                    Flash Attention (<code className="font-mono">OLLAMA_FLASH_ATTENTION</code>)
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    Faster attention &amp; lower KV VRAM usage (required for quantized KV cache)
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={daemonConfig.flashAttention}
                  onChange={(e) =>
                    void onSaveDaemonConfig({ flashAttention: e.target.checked })
                  }
                  className="shrink-0 accent-[var(--accent)]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                <div>
                  <div className="text-[var(--text-primary)]">
                    Allow All CORS Origins (<code className="font-mono">OLLAMA_ORIGINS=*</code>)
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    Allows local web apps, Open WebUI, and browser extensions to call Ollama
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={daemonConfig.allowCors}
                  onChange={(e) =>
                    void onSaveDaemonConfig({ allowCors: e.target.checked })
                  }
                  className="shrink-0 accent-[var(--accent)]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                <div>
                  <div className="text-[var(--text-primary)]">
                    Multi-GPU Layer Spread (<code className="font-mono">OLLAMA_SCHED_SPREAD</code>)
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    Distribute model layers evenly across all GPUs instead of packing GPU 0 first
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(daemonConfig.schedSpread)}
                  onChange={(e) =>
                    void onSaveDaemonConfig({ schedSpread: e.target.checked })
                  }
                  className="shrink-0 accent-[var(--accent)]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                <div>
                  <div className="text-[var(--text-primary)]">
                    Disable CLI History (<code className="font-mono">OLLAMA_NOHISTORY</code>)
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    Prevent Ollama CLI from saving prompt history to <code className="font-mono">~/.ollama/history</code>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(daemonConfig.noHistory)}
                  onChange={(e) =>
                    void onSaveDaemonConfig({ noHistory: e.target.checked })
                  }
                  className="shrink-0 accent-[var(--accent)]"
                />
              </label>
            </div>

            {/* Collapsible Systemd Drop-in Override Preview */}
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setOverridePreviewOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]"
                >
                  {overridePreviewOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  )}
                  <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Systemd <code className="font-mono">override.conf</code> Snippet (Apply to{' '}
                  <code className="font-mono">ollama.service</code>)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(
                      'systemd-override',
                      buildSystemdOverrideContent(daemonConfig, appSettings.ollama)
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                >
                  {copiedUrl === 'systemd-override' ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy override.conf
                    </>
                  )}
                </button>
              </div>
              {overridePreviewOpen && (
                <div className="space-y-2 border-t border-[var(--border-subtle)] p-3">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Run <code className="font-mono">sudo systemctl edit ollama</code>, paste
                    the snippet below, then restart <code className="font-mono">ollama.service</code>{' '}
                    above so your boot service uses the exact same tuning variables.
                  </p>
                  <pre className="max-h-56 overflow-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-rail)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {buildSystemdOverrideContent(daemonConfig, appSettings.ollama)}
                  </pre>
                </div>
              )}
            </div>
          </div>

          {/* Managed Daemon Logs */}
          {daemonState && daemonState.recentLogs.length > 0 && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Managed Daemon Output
              </h3>
              <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-rail)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {daemonState.recentLogs.join('\n')}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
