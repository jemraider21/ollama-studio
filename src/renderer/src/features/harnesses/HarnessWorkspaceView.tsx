import { useEffect, useRef, useState } from 'react';
import {
  Briefcase,
  Check,
  Code2,
  Columns2,
  Copy,
  FileCode2,
  FolderOpen,
  GitBranch,
  GripVertical,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows2,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X
} from 'lucide-react';
import type {
  HarnessDefinition,
  HarnessHealthInfo,
  ProjectConfigPreview,
  ProjectGitStatus,
  ProjectKind,
  ProjectWorkspace,
  PtySessionInfo
} from '@shared/types/harnesses';
import { cn } from '@renderer/lib/cn';
import { useAppStore } from '@renderer/store/useAppStore';
import { AgentStatusDot, AgentStatusPill } from './AgentStatusBadge';
import { clearPtyBuffer } from './ptyBuffer';
import { TerminalPane } from './TerminalPane';

interface HarnessWorkspaceViewProps {
  project: ProjectWorkspace | null;
  gitStatus?: ProjectGitStatus;
  harnesses: HarnessDefinition[];
  healthMap: Map<string, HarnessHealthInfo>;
  ptySessions: PtySessionInfo[];
  onCreateProject: (input: {
    name: string;
    kind: ProjectKind;
    rootPath: string;
  }) => Promise<void>;
  onHarnessesChanged: () => void;
  onRefreshHealth: () => void;
}

export function HarnessWorkspaceView({
  project,
  gitStatus,
  harnesses,
  healthMap,
  ptySessions,
  onCreateProject,
  onHarnessesChanged,
  onRefreshHealth
}: HarnessWorkspaceViewProps) {
  const selectedModel = useAppStore((s) => s.selectedModel);
  const selectedHarnessId = useAppStore((s) => s.selectedHarnessId);
  const setSelectedHarnessId = useAppStore((s) => s.setSelectedHarnessId);
  const activePtySessionId = useAppStore((s) => s.activePtySessionId);
  const setActivePtySessionId = useAppStore((s) => s.setActivePtySessionId);
  const addPtySession = useAppStore((s) => s.addPtySession);
  const removePtySession = useAppStore((s) => s.removePtySession);

  const [launchError, setLaunchError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);

  // Split-pane terminal layout & drag-and-drop state
  const [splitLayout, setSplitLayout] = useState<'single' | 'horizontal' | 'vertical'>('single');
  const [secondaryPtySessionId, setSecondaryPtySessionId] = useState<string | null>(null);
  const [focusedPane, setFocusedPane] = useState<'primary' | 'secondary'>('primary');
  const [draggingSessionId, setDraggingSessionId] = useState<string | null>(null);
  const [dropZone, setDropZone] = useState<
    'left' | 'right' | 'top' | 'bottom' | 'center' | null
  >(null);
  const stageRef = useRef<HTMLDivElement>(null);

  // Project Config Sync Modal state
  const [configPreview, setConfigPreview] = useState<ProjectConfigPreview | null>(null);
  const [configSyncMsg, setConfigSyncMsg] = useState<string | null>(null);

  // Custom Harness Builder Modal state
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customBinary, setCustomBinary] = useState('');
  const [customArgs, setCustomArgs] = useState('--model {{model}}');
  const [customDesc, setCustomDesc] = useState('');
  const [customEnvText, setCustomEnvText] = useState(
    'OLLAMA_HOST={{ollamaUrl}}\nOPENAI_BASE_URL={{baseUrl}}\nOPENAI_API_KEY={{apiKey}}'
  );
  const [copiedHint, setCopiedHint] = useState<string | null>(null);

  // Sync selected harness with project's default when switching projects
  useEffect(() => {
    if (project?.defaultHarnessId) {
      setSelectedHarnessId(project.defaultHarnessId);
    }
  }, [project?.id, project?.defaultHarnessId, setSelectedHarnessId]);

  const projectSessions = project
    ? ptySessions.filter((s) => s.projectId === project.id)
    : [];

  // Keep active & secondary PTY tabs aligned to current project
  useEffect(() => {
    if (!project) return;
    if (
      projectSessions.length > 0 &&
      !projectSessions.some((s) => s.sessionId === activePtySessionId)
    ) {
      setActivePtySessionId(projectSessions[projectSessions.length - 1].sessionId);
    }
    if (
      secondaryPtySessionId &&
      !projectSessions.some((s) => s.sessionId === secondaryPtySessionId)
    ) {
      const replacement = projectSessions.find((s) => s.sessionId !== activePtySessionId);
      if (replacement) {
        setSecondaryPtySessionId(replacement.sessionId);
      } else {
        setSecondaryPtySessionId(null);
        setSplitLayout('single');
        setFocusedPane('primary');
      }
    }
  }, [activePtySessionId, project, projectSessions, secondaryPtySessionId, setActivePtySessionId]);

  const activeHarness =
    harnesses.find((h) => h.id === selectedHarnessId) ?? harnesses[0];
  const activeHealth = activeHarness ? healthMap.get(activeHarness.id) : undefined;
  const activeTabSession = projectSessions.find(
    (s) => s.sessionId === activePtySessionId
  );

  const handleQuickCreateProject = async (kind: ProjectKind) => {
    const picked = await window.ollamaStudio.pickDirectory();
    if (!picked) return;
    const name = picked.split('/').filter(Boolean).pop() ?? 'Project';
    await onCreateProject({ name, kind, rootPath: picked });
  };

  const handleLaunchHarness = async (
    overrideHarnessId?: string,
    options?: { targetPane?: 'primary' | 'secondary' }
  ) => {
    if (!project) return;
    const targetHarnessId = overrideHarnessId ?? activeHarness?.id ?? 'shell';
    const providerId = selectedModel?.providerId ?? 'ollama-host:local-default';
    const modelId = selectedModel?.id ?? '';

    setLaunching(true);
    setLaunchError(null);
    try {
      const prevActiveId = activePtySessionId;
      const session = await window.ollamaStudio.launchHarnessPty({
        projectId: project.id,
        harnessId: targetHarnessId,
        providerId,
        modelId,
        hostId: selectedModel?.hostId
      });
      addPtySession(session);
      if (options?.targetPane === 'secondary') {
        if (prevActiveId) {
          setActivePtySessionId(prevActiveId);
        }
        setSecondaryPtySessionId(session.sessionId);
        setFocusedPane('secondary');
      } else {
        setFocusedPane('primary');
      }
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Failed to launch harness');
    } finally {
      setLaunching(false);
    }
  };

  const handleToggleSplitLayout = async (nextLayout: 'horizontal' | 'vertical') => {
    if (splitLayout === nextLayout) {
      setSplitLayout('single');
      setFocusedPane('primary');
      return;
    }

    setSplitLayout(nextLayout);
    const otherSession = projectSessions.find((s) => s.sessionId !== activePtySessionId);
    if (otherSession) {
      setSecondaryPtySessionId(otherSession.sessionId);
      return;
    }

    // Only one tab exists so far — auto-open a pre-configured Project Shell in the second pane
    await handleLaunchHarness('shell', { targetPane: 'secondary' });
  };

  const handleOpenInSplitPane = (sessionId: string) => {
    if (sessionId === activePtySessionId) {
      const other = projectSessions.find((s) => s.sessionId !== sessionId);
      if (other) {
        setActivePtySessionId(other.sessionId);
      }
    }
    setSecondaryPtySessionId(sessionId);
    if (splitLayout === 'single') {
      setSplitLayout('horizontal');
    }
    setFocusedPane('secondary');
  };

  const computeDropZone = (
    clientX: number,
    clientY: number
  ): 'left' | 'right' | 'top' | 'bottom' | 'center' => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return 'center';
    const rx = (clientX - rect.left) / rect.width;
    const ry = (clientY - rect.top) / rect.height;
    if (rx < 0.3) return 'left';
    if (rx > 0.7) return 'right';
    if (ry < 0.3) return 'top';
    if (ry > 0.7) return 'bottom';
    return 'center';
  };

  const handleDropToZone = async (
    sessionId: string,
    zone: 'left' | 'right' | 'top' | 'bottom' | 'center'
  ) => {
    if (!projectSessions.some((s) => s.sessionId === sessionId)) return;

    if (zone === 'center') {
      if (splitLayout !== 'single' && sessionId === secondaryPtySessionId) {
        setFocusedPane('secondary');
      } else {
        setActivePtySessionId(sessionId);
        setFocusedPane('primary');
      }
      return;
    }

    const nextLayout: 'horizontal' | 'vertical' =
      zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
    const otherSession =
      (activePtySessionId && activePtySessionId !== sessionId
        ? projectSessions.find((s) => s.sessionId === activePtySessionId)
        : undefined) ??
      (secondaryPtySessionId && secondaryPtySessionId !== sessionId
        ? projectSessions.find((s) => s.sessionId === secondaryPtySessionId)
        : undefined) ??
      projectSessions.find((s) => s.sessionId !== sessionId);

    setSplitLayout(nextLayout);

    if (!otherSession) {
      // Only 1 session exists: keep it in Pane 1 and open a fresh Project Shell in Pane 2
      setActivePtySessionId(sessionId);
      await handleLaunchHarness('shell', { targetPane: 'secondary' });
      return;
    }

    if (zone === 'left' || zone === 'top') {
      setActivePtySessionId(sessionId);
      setSecondaryPtySessionId(otherSession.sessionId);
      setFocusedPane('primary');
    } else {
      setActivePtySessionId(otherSession.sessionId);
      setSecondaryPtySessionId(sessionId);
      setFocusedPane('secondary');
    }
  };

  const handleCloseTab = async (sessionId: string) => {
    await window.ollamaStudio.killPtySession(sessionId);
    clearPtyBuffer(sessionId);
    removePtySession(sessionId);
  };

  const handleRelaunchActiveTab = async () => {
    if (!activeTabSession) {
      await handleLaunchHarness();
      return;
    }
    const harnessId = activeTabSession.harnessId;
    await handleCloseTab(activeTabSession.sessionId);
    await handleLaunchHarness(harnessId);
  };

  const handleOpenConfigPreview = async () => {
    if (!project || !activeHarness) return;
    setLaunchError(null);
    setConfigSyncMsg(null);
    try {
      const preview = await window.ollamaStudio.previewProjectConfigSync({
        projectId: project.id,
        harnessId: activeHarness.id,
        providerId: selectedModel?.providerId ?? 'ollama-host:local-default',
        modelId: selectedModel?.id ?? 'llama3.2:latest',
        hostId: selectedModel?.hostId
      });
      setConfigPreview(preview);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Config preview failed');
    }
  };

  const handleApplyConfigSync = async () => {
    if (!project || !activeHarness) return;
    try {
      const res = await window.ollamaStudio.applyProjectConfigSync({
        projectId: project.id,
        harnessId: activeHarness.id,
        providerId: selectedModel?.providerId ?? 'ollama-host:local-default',
        modelId: selectedModel?.id ?? 'llama3.2:latest',
        hostId: selectedModel?.hostId
      });
      setConfigPreview(null);
      setConfigSyncMsg(`Wrote project config to ${res.filePath}`);
      setTimeout(() => setConfigSyncMsg(null), 4000);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Failed to write config');
    }
  };

  const handleSaveCustomHarness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim() || !customBinary.trim()) return;

    const envTemplate: Record<string, string> = {};
    for (const rawLine of customEnvText.split('\n')) {
      const line = rawLine.trim();
      if (!line || !line.includes('=')) continue;
      const idx = line.indexOf('=');
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      if (k) envTemplate[k] = v;
    }

    const argsTemplate = customArgs
      .trim()
      .split(/\s+/)
      .filter((part) => part.length > 0);

    const saved = await window.ollamaStudio.saveCustomHarness({
      name: customName.trim(),
      binary: customBinary.trim(),
      description: customDesc.trim() || undefined,
      argsTemplate,
      envTemplate
    });

    setCustomName('');
    setCustomBinary('');
    setCustomDesc('');
    setCustomModalOpen(false);
    setSelectedHarnessId(saved.id);
    onHarnessesChanged();
  };

  // Empty state: no project selected
  if (!project) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-2xl space-y-5 text-center">
          <div>
            <h1 className="text-lg font-semibold text-[var(--text-primary)]">
              Projects &amp; Harnesses
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              Organize your autonomous workflows into Bionic-style <strong>Code</strong>{' '}
              and <strong>Work</strong> projects, powered by any local Ollama or Cloud AI
              model and any agent harness (OpenCode, Hermes, Aider, Claude Code, or your
              own CLI).
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void handleQuickCreateProject('code')}
              className="flex flex-col items-start rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <Code2 className="h-5 w-5" />
              </div>
              <div className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
                Open Code Project
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                Bind a local git repository with live branch tracking, file tree, and
                coding harnesses like OpenCode, Aider, or Claude Code.
              </p>
            </button>

            <button
              type="button"
              onClick={() => void handleQuickCreateProject('work')}
              className="flex flex-col items-start rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                <Briefcase className="h-5 w-5" />
              </div>
              <div className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
                Open Work Project
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                Bind a folder for research, notes, documents, or persistent autonomous
                assistants like Hermes Agent.
              </p>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col">
      {/* Top Project & Harness Launch Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
              project.kind === 'code'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'bg-emerald-500/15 text-emerald-400'
            )}
          >
            {project.kind === 'code' ? (
              <Code2 className="h-3 w-3" />
            ) : (
              <Briefcase className="h-3 w-3" />
            )}
            {project.kind}
          </span>
          <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
            {project.name}
          </span>
          <span
            title={project.rootPath}
            className="hidden max-w-60 truncate font-mono text-[11px] text-[var(--text-muted)] xl:inline"
          >
            {project.rootPath}
          </span>
          {gitStatus?.isGitRepo && gitStatus.branch && (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
              <GitBranch className="h-3 w-3 text-[var(--accent)]" />
              {gitStatus.branch}
              {gitStatus.dirtyCount > 0 && (
                <span className="text-amber-400">*{gitStatus.dirtyCount}</span>
              )}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Harness Selector */}
          <select
            value={activeHarness?.id ?? 'opencode'}
            onChange={(e) => setSelectedHarnessId(e.target.value)}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            {harnesses.map((h) => {
              const installed = healthMap.get(h.id)?.installed;
              return (
                <option key={h.id} value={h.id}>
                  {installed ? '● ' : '○ '}
                  {h.name}
                </option>
              );
            })}
          </select>

          <button
            type="button"
            disabled={launching}
            onClick={() => void handleLaunchHarness()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            Launch
          </button>

          {activeTabSession && (
            <button
              type="button"
              onClick={() => void handleRelaunchActiveTab()}
              title="Restart active tab with currently selected model"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Relaunch
            </button>
          )}

          {activeHarness?.supportsProjectConfigSync && (
            <button
              type="button"
              onClick={() => void handleOpenConfigPreview()}
              title={`Opt-in: write ${activeHarness.projectConfigFile} to project directory`}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Sync Config
            </button>
          )}

          <button
            type="button"
            onClick={() => setCustomModalOpen(true)}
            title="Add or manage custom CLI harnesses"
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
          >
            <Wrench className="h-3.5 w-3.5" />
            Custom
          </button>
        </div>
      </div>

      {/* Notices */}
      {launchError && (
        <div className="flex shrink-0 items-center justify-between border-b border-red-500/30 bg-red-500/10 px-4 py-1.5 text-xs text-red-400">
          <span>{launchError}</span>
          <button type="button" onClick={() => setLaunchError(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {configSyncMsg && (
        <div className="flex shrink-0 items-center justify-between border-b border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-xs text-emerald-400">
          <span>{configSyncMsg}</span>
          <button type="button" onClick={() => setConfigSyncMsg(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Multi-Tab Terminal Strip + Split Pane Controls */}
      {projectSessions.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-rail)] px-2 py-1">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {projectSessions.map((sess) => {
              const isPrimary = sess.sessionId === activePtySessionId;
              const isSecondary =
                splitLayout !== 'single' && sess.sessionId === secondaryPtySessionId;
              return (
                <div
                  key={sess.sessionId}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', sess.sessionId);
                    e.dataTransfer.effectAllowed = 'move';
                    setDraggingSessionId(sess.sessionId);
                  }}
                  onDragEnd={() => {
                    setDraggingSessionId(null);
                    setDropZone(null);
                  }}
                  title="Click to focus · Drag onto terminal edges to create a split pane"
                  onClick={() => {
                    if (splitLayout !== 'single' && focusedPane === 'secondary') {
                      if (sess.sessionId === activePtySessionId) {
                        setFocusedPane('primary');
                      } else {
                        setSecondaryPtySessionId(sess.sessionId);
                      }
                    } else {
                      if (splitLayout !== 'single' && sess.sessionId === secondaryPtySessionId) {
                        setFocusedPane('secondary');
                      } else {
                        setActivePtySessionId(sess.sessionId);
                        setFocusedPane('primary');
                      }
                    }
                  }}
                  className={cn(
                    'group flex cursor-grab items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors active:cursor-grabbing',
                    draggingSessionId === sess.sessionId && 'opacity-50',
                    isPrimary
                      ? 'border-[var(--accent)]/50 bg-[var(--bg-panel)] text-[var(--text-primary)]'
                      : isSecondary
                        ? 'border-emerald-500/50 bg-[var(--bg-panel)] text-[var(--text-primary)]'
                        : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  )}
                >
                  <GripVertical className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-50 group-hover:opacity-100" />
                  <AgentStatusDot
                    status={sess.activityStatus}
                    exitCode={sess.exitCode}
                    title={sess.statusReason}
                  />
                  <span className="font-medium">{sess.harnessName}</span>
                  {sess.modelId && (
                    <span className="max-w-32 truncate font-mono text-[10px] text-[var(--text-muted)]">
                      · {sess.modelId}
                    </span>
                  )}
                  {splitLayout !== 'single' && (isPrimary || isSecondary) && (
                    <span
                      className={cn(
                        'rounded px-1 py-0.2 font-mono text-[9px] font-semibold uppercase',
                        isPrimary
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'bg-emerald-500/15 text-emerald-400'
                      )}
                    >
                      {isPrimary ? '1' : '2'}
                    </span>
                  )}
                  {sess.activityStatus === 'needs-attention' && (
                    <AgentStatusPill
                      status={sess.activityStatus}
                      exitCode={sess.exitCode}
                      reason={sess.statusReason}
                    />
                  )}
                  {!isPrimary && projectSessions.length >= 2 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenInSplitPane(sess.sessionId);
                      }}
                      title="Open this tab in split pane"
                      className="rounded p-0.5 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
                    >
                      <Columns2 className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleCloseTab(sess.sessionId);
                    }}
                    title="Close & terminate session"
                    className="ml-0.5 rounded p-0.5 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              onClick={() => void handleLaunchHarness('shell')}
              title="Open pre-configured Project Shell tab"
              className="ml-1 inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Plus className="h-3 w-3" />
              Shell
            </button>
          </div>

          {/* Split-Pane Layout Controls */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-0.5">
            <button
              type="button"
              onClick={() => {
                setSplitLayout('single');
                setFocusedPane('primary');
              }}
              title="Single pane view"
              className={cn(
                'rounded p-1 transition-colors',
                splitLayout === 'single'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              )}
            >
              <Square className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => void handleToggleSplitLayout('horizontal')}
              title="Split side-by-side (e.g. OpenCode + Shell)"
              className={cn(
                'rounded p-1 transition-colors',
                splitLayout === 'horizontal'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              )}
            >
              <Columns2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => void handleToggleSplitLayout('vertical')}
              title="Split top & bottom"
              className={cn(
                'rounded p-1 transition-colors',
                splitLayout === 'vertical'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              )}
            >
              <Rows2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Embedded Terminal Stage (Single or Split Panes + Drag-and-Drop Overlay) or Ready-to-Launch Card */}
      <div ref={stageRef} className="relative min-h-0 flex-1 bg-[var(--bg-rail)]">
        {/* Visual Drag-and-Drop Split-Zone Overlay (active only while dragging a tab/pane) */}
        {draggingSessionId && projectSessions.length > 0 && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setDropZone(computeDropZone(e.clientX, e.clientY));
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropZone(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              const droppedId =
                draggingSessionId || e.dataTransfer.getData('text/plain');
              const zone = computeDropZone(e.clientX, e.clientY);
              setDraggingSessionId(null);
              setDropZone(null);
              if (droppedId) {
                void handleDropToZone(droppedId, zone);
              }
            }}
            className="absolute inset-0 z-30 bg-black/20"
          >
            {dropZone && (
              <div
                className={cn(
                  'pointer-events-none absolute flex items-center justify-center rounded-lg border-2 border-dashed border-[var(--accent)] bg-[var(--accent)]/20 text-xs font-semibold text-white shadow-xl backdrop-blur-[1px] transition-all',
                  dropZone === 'left' && 'inset-y-2 left-2 right-1/2 mr-1',
                  dropZone === 'right' && 'inset-y-2 left-1/2 right-2 ml-1',
                  dropZone === 'top' && 'inset-x-2 top-2 bottom-1/2 mb-1',
                  dropZone === 'bottom' && 'inset-x-2 top-1/2 bottom-2 mt-1',
                  dropZone === 'center' && 'inset-3'
                )}
              >
                <span className="rounded-md bg-[var(--bg-panel)]/90 px-3 py-1.5 text-[var(--text-primary)] shadow">
                  {dropZone === 'left' && 'Drop to Split Left'}
                  {dropZone === 'right' && 'Drop to Split Right'}
                  {dropZone === 'top' && 'Drop to Split Top'}
                  {dropZone === 'bottom' && 'Drop to Split Bottom'}
                  {dropZone === 'center' && 'Drop to Focus Main Pane'}
                </span>
              </div>
            )}
          </div>
        )}
        {projectSessions.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6">
            <div className="w-full max-w-xl space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Terminal className="h-4 w-4 text-[var(--accent)]" />
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                      {activeHarness?.name ?? 'Select a Harness'}
                    </h2>
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-medium',
                        activeHealth?.installed
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-amber-500/15 text-amber-400'
                      )}
                    >
                      {activeHealth?.installed ? 'Installed on Host' : 'Not Detected'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {activeHarness?.description}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onRefreshHealth}
                  title="Re-scan host harnesses"
                  className="rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Active Model</span>
                  <span className="font-mono text-[var(--text-primary)]">
                    {selectedModel
                      ? `${selectedModel.displayName} (${selectedModel.providerName})`
                      : 'None selected (choose in top bar)'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Config Mode</span>
                  <span className="text-[var(--text-primary)]">
                    Ephemeral env injection (non-destructive default)
                  </span>
                </div>
              </div>

              {!activeHealth?.installed && activeHarness && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs space-y-1.5">
                  <div className="font-medium text-amber-300">
                    <code>{activeHarness.binary}</code> was not found on your host PATH
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded bg-[var(--bg-rail)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)]">
                    <span className="truncate">{activeHarness.installHint}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(activeHarness.installHint);
                        setCopiedHint(activeHarness.id);
                        setTimeout(() => setCopiedHint(null), 1500);
                      }}
                      className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      {copiedHint === activeHarness.id ? (
                        <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={launching}
                  onClick={() => void handleLaunchHarness()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  Launch {activeHarness?.name}
                </button>
                <button
                  type="button"
                  disabled={launching}
                  onClick={() => void handleLaunchHarness('shell')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Open Project Shell
                </button>
              </div>
            </div>
          </div>
        ) : splitLayout === 'single' ? (
          projectSessions.map((sess) => (
            <TerminalPane
              key={sess.sessionId}
              sessionId={sess.sessionId}
              visible={sess.sessionId === activePtySessionId}
            />
          ))
        ) : (
          <div
            className={cn(
              'flex h-full w-full min-h-0 min-w-0',
              splitLayout === 'horizontal' ? 'flex-row' : 'flex-col'
            )}
          >
            {/* Primary Pane */}
            <div
              className={cn(
                'flex min-h-0 min-w-0 flex-1 flex-col',
                splitLayout === 'horizontal'
                  ? 'border-r border-[var(--border-strong)]'
                  : 'border-b border-[var(--border-strong)]',
                focusedPane === 'primary' && 'ring-1 ring-inset ring-[var(--accent)]/40'
              )}
            >
              <div
                draggable={Boolean(activeTabSession)}
                onDragStart={(e) => {
                  if (!activeTabSession) return;
                  e.dataTransfer.setData('text/plain', activeTabSession.sessionId);
                  e.dataTransfer.effectAllowed = 'move';
                  setDraggingSessionId(activeTabSession.sessionId);
                }}
                onDragEnd={() => {
                  setDraggingSessionId(null);
                  setDropZone(null);
                }}
                className="flex shrink-0 cursor-grab items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] active:cursor-grabbing"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <GripVertical className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  <span className="rounded bg-[var(--accent-soft)] px-1 py-0.2 font-mono text-[9px] font-semibold text-[var(--accent)]">
                    PANE 1
                  </span>
                  <select
                    value={activePtySessionId ?? ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId === secondaryPtySessionId) {
                        setSecondaryPtySessionId(activePtySessionId);
                      }
                      setActivePtySessionId(nextId);
                      setFocusedPane('primary');
                    }}
                    className="max-w-56 truncate rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {projectSessions.map((s) => (
                      <option key={s.sessionId} value={s.sessionId}>
                        {s.harnessName}
                        {s.modelId ? ` · ${s.modelId}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <span className="hidden text-[10px] text-[var(--text-muted)] xl:inline">
                  Right-click or Ctrl+Shift+C / V
                </span>
              </div>
              <div className="relative min-h-0 flex-1">
                {activeTabSession && (
                  <TerminalPane
                    key={activeTabSession.sessionId}
                    sessionId={activeTabSession.sessionId}
                    visible={true}
                    onFocusPane={() => setFocusedPane('primary')}
                  />
                )}
              </div>
            </div>

            {/* Secondary Pane */}
            <div
              className={cn(
                'flex min-h-0 min-w-0 flex-1 flex-col',
                focusedPane === 'secondary' && 'ring-1 ring-inset ring-emerald-500/40'
              )}
            >
              <div
                draggable={Boolean(secondaryPtySessionId)}
                onDragStart={(e) => {
                  if (!secondaryPtySessionId) return;
                  e.dataTransfer.setData('text/plain', secondaryPtySessionId);
                  e.dataTransfer.effectAllowed = 'move';
                  setDraggingSessionId(secondaryPtySessionId);
                }}
                onDragEnd={() => {
                  setDraggingSessionId(null);
                  setDropZone(null);
                }}
                className="flex shrink-0 cursor-grab items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] active:cursor-grabbing"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <GripVertical className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  <span className="rounded bg-emerald-500/15 px-1 py-0.2 font-mono text-[9px] font-semibold text-emerald-400">
                    PANE 2
                  </span>
                  <select
                    value={secondaryPtySessionId ?? ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId === activePtySessionId) {
                        setActivePtySessionId(secondaryPtySessionId);
                      }
                      setSecondaryPtySessionId(nextId);
                      setFocusedPane('secondary');
                    }}
                    className="max-w-56 truncate rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {projectSessions
                      .filter((s) => s.sessionId !== activePtySessionId)
                      .map((s) => (
                        <option key={s.sessionId} value={s.sessionId}>
                          {s.harnessName}
                          {s.modelId ? ` · ${s.modelId}` : ''}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      void handleLaunchHarness('shell', { targetPane: 'secondary' })
                    }
                    title="Launch a new Project Shell in Pane 2"
                    className="inline-flex items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                  >
                    <Plus className="h-2.5 w-2.5" />
                    Shell
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSplitLayout('single');
                      setFocusedPane('primary');
                    }}
                    title="Close split view (keeps tabs running)"
                    className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="relative min-h-0 flex-1">
                {secondaryPtySessionId && secondaryPtySessionId !== activePtySessionId ? (
                  <TerminalPane
                    key={secondaryPtySessionId}
                    sessionId={secondaryPtySessionId}
                    visible={true}
                    onFocusPane={() => setFocusedPane('secondary')}
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[var(--text-muted)]">
                    <span>No second session selected.</span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleLaunchHarness('shell', { targetPane: 'secondary' })
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Open Project Shell Here
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Opt-In Project Config Sync Preview Modal */}
      {configPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Write Project Config ({configPreview.relativePath})
                </h3>
                <p className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                  {configPreview.filePath}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfigPreview(null)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <div className="mb-1 text-[11px] font-medium text-[var(--text-muted)]">
                  Current File {configPreview.exists ? '' : '(Does not exist)'}
                </div>
                <pre className="max-h-64 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-rail)] p-3 font-mono text-[11px] text-[var(--text-secondary)]">
                  {configPreview.currentContent ?? '// New file will be created'}
                </pre>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-medium text-[var(--accent)]">
                  Proposed Content
                </div>
                <pre className="max-h-64 overflow-auto rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-rail)] p-3 font-mono text-[11px] text-[var(--text-primary)]">
                  {configPreview.nextContent}
                </pre>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfigPreview(null)}
                className="rounded-md border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleApplyConfigSync()}
                className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90"
              >
                Write {configPreview.relativePath}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom CLI Harness Builder Modal */}
      {customModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-xl rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Custom CLI Harness Builder
              </h3>
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveCustomHarness(e)} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">Display Name</span>
                  <input
                    type="text"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="e.g. Goose / OpenClaw / Codex"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">Host Binary</span>
                  <input
                    type="text"
                    value={customBinary}
                    onChange={(e) => setCustomBinary(e.target.value)}
                    placeholder="e.g. goose"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Arguments Template (placeholders: <code>{'{{model}}'}</code>,{' '}
                  <code>{'{{baseUrl}}'}</code>, <code>{'{{projectDir}}'}</code>)
                </span>
                <input
                  type="text"
                  value={customArgs}
                  onChange={(e) => setCustomArgs(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Ephemeral Environment Variables (one KEY=VALUE per line)
                </span>
                <textarea
                  rows={3}
                  value={customEnvText}
                  onChange={(e) => setCustomEnvText(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">Description</span>
                <input
                  type="text"
                  value={customDesc}
                  onChange={(e) => setCustomDesc(e.target.value)}
                  placeholder="Optional short description"
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCustomModalOpen(false)}
                  className="rounded-md border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!customName.trim() || !customBinary.trim()}
                  className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
                >
                  Save Custom Harness
                </button>
              </div>
            </form>

            {harnesses.some((h) => !h.builtIn) && (
              <div className="border-t border-[var(--border-subtle)] pt-3 space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                  Saved Custom Harnesses
                </div>
                {harnesses
                  .filter((h) => !h.builtIn)
                  .map((custom) => (
                    <div
                      key={custom.id}
                      className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs"
                    >
                      <div>
                        <span className="font-medium text-[var(--text-primary)]">
                          {custom.name}
                        </span>{' '}
                        <code className="font-mono text-[10px] text-[var(--text-muted)]">
                          ({custom.binary})
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await window.ollamaStudio.deleteCustomHarness(custom.id);
                          onHarnessesChanged();
                        }}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
