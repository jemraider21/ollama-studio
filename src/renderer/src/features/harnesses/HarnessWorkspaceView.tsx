import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { useQuery } from '@tanstack/react-query';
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
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows2,
  Sparkles,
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
import {
  assignSessionToLeaf,
  collectLeaves,
  createLeafPane,
  dropSessionOntoLeaf,
  findLeafById,
  findLeafBySession,
  reconcilePaneTree,
  removeLeafPane,
  splitLeafPane,
  updateSplitRatio,
  type PaneDropZone,
  type PaneNode,
  type SplitDirection
} from './paneTree';
import { clearPtyBuffer } from './ptyBuffer';
import { SplitPaneRenderer } from './SplitPaneRenderer';

interface HarnessWorkspaceViewProps {
  paneTreesByProject: Record<string, PaneNode>;
  setPaneTreesByProject: Dispatch<SetStateAction<Record<string, PaneNode>>>;
  focusedPaneId: string | null;
  setFocusedPaneId: (id: string | null) => void;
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
  paneTreesByProject,
  setPaneTreesByProject,
  focusedPaneId,
  setFocusedPaneId,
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
  const harnessLaunchMode = useAppStore((s) => s.harnessLaunchMode);
  const setHarnessLaunchMode = useAppStore((s) => s.setHarnessLaunchMode);
  const activePtySessionId = useAppStore((s) => s.activePtySessionId);
  const setActivePtySessionId = useAppStore((s) => s.setActivePtySessionId);
  const addPtySession = useAppStore((s) => s.addPtySession);
  const removePtySession = useAppStore((s) => s.removePtySession);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setSettingsSubTab = useAppStore((s) => s.setSettingsSubTab);

  const { data: mcpServers = [] } = useQuery({
    queryKey: ['mcp-servers'],
    queryFn: () => window.ollamaStudio.listMcpServers()
  });
  const { data: agentSkills = [] } = useQuery({
    queryKey: ['agent-skills'],
    queryFn: () => window.ollamaStudio.listSkills()
  });
  const enabledMcpCount = mcpServers.filter((s) => s.enabled).length;
  const enabledSkillCount = agentSkills.filter((s) => s.enabled).length;

  const [launchError, setLaunchError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);

  const [draggingPayload, setDraggingPayload] = useState<{
    sessionId: string;
    sourcePaneId?: string | null;
  } | null>(null);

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

  const projectSessions = useMemo(
    () => (project ? ptySessions.filter((s) => s.projectId === project.id) : []),
    [project, ptySessions]
  );

  const projectSessionIdsKey = projectSessions.map((s) => s.sessionId).join('|');

  const rawProjectTree = project ? paneTreesByProject[project.id] ?? null : null;
  const activePaneTree = useMemo(() => {
    if (!project || projectSessions.length === 0) return null;
    return reconcilePaneTree(
      rawProjectTree,
      projectSessions.map((s) => s.sessionId)
    );
  }, [project, projectSessions, rawProjectTree]);

  const paneLeaves = useMemo(
    () => (activePaneTree ? collectLeaves(activePaneTree) : []),
    [activePaneTree]
  );

  const paneIndexByLeafId = useMemo(() => {
    const map = new Map<string, number>();
    paneLeaves.forEach((leaf, idx) => map.set(leaf.id, idx + 1));
    return map;
  }, [paneLeaves]);

  const paneIndexBySessionId = useMemo(() => {
    const map = new Map<string, number>();
    paneLeaves.forEach((leaf, idx) => {
      if (leaf.sessionId) map.set(leaf.sessionId, idx + 1);
    });
    return map;
  }, [paneLeaves]);

  const effectiveFocusedPaneId = useMemo(() => {
    if (focusedPaneId && paneLeaves.some((l) => l.id === focusedPaneId)) {
      return focusedPaneId;
    }
    return paneLeaves[0]?.id ?? null;
  }, [focusedPaneId, paneLeaves]);

  // Keep active PTY session & pane tree synced with current project sessions
  useEffect(() => {
    if (!project) return;
    const validIds = projectSessions.map((s) => s.sessionId);
    if (validIds.length === 0) {
      if (paneTreesByProject[project.id]) {
        setPaneTreesByProject((prev) => {
          const next = { ...prev };
          delete next[project.id];
          return next;
        });
      }
      return;
    }
    if (!validIds.includes(activePtySessionId ?? '')) {
      setActivePtySessionId(validIds[validIds.length - 1]);
    }
    setPaneTreesByProject((prev) => {
      const reconciled = reconcilePaneTree(prev[project.id] ?? null, validIds);
      if (!reconciled) return prev;
      return { ...prev, [project.id]: reconciled };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, projectSessionIdsKey]);

  const updateProjectTree = (updater: (current: PaneNode) => PaneNode) => {
    if (!project || !activePaneTree) return;
    setPaneTreesByProject((prev) => {
      const base = prev[project.id] ?? activePaneTree;
      return { ...prev, [project.id]: updater(base) };
    });
  };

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
    options?: { targetLeafId?: string; splitFromLeafId?: string; splitDirection?: SplitDirection }
  ) => {
    if (!project) return;
    const targetHarnessId = overrideHarnessId ?? activeHarness?.id ?? 'shell';
    const providerId = selectedModel?.providerId ?? 'ollama-host:local-default';
    const modelId = selectedModel?.id ?? '';

    const isOllamaProvider = providerId.startsWith('ollama-host:');
    const targetHarness = harnesses.find((h) => h.id === targetHarnessId);
    const effectiveLaunchMode =
      harnessLaunchMode === 'ollama-launch' &&
      isOllamaProvider &&
      Boolean(targetHarness?.ollamaLaunchName)
        ? 'ollama-launch'
        : 'direct';

    setLaunching(true);
    setLaunchError(null);
    try {
      const session = await window.ollamaStudio.launchHarnessPty({
        projectId: project.id,
        harnessId: targetHarnessId,
        providerId,
        modelId,
        hostId: selectedModel?.hostId,
        launchMode: effectiveLaunchMode
      });
      addPtySession(session);

      setPaneTreesByProject((prev) => {
        const current = prev[project.id] ?? activePaneTree;
        if (!current) {
          const leaf = createLeafPane(session.sessionId);
          setFocusedPaneId(leaf.id);
          return { ...prev, [project.id]: leaf };
        }
        if (options?.splitFromLeafId && options.splitDirection) {
          const { tree, createdLeafId } = splitLeafPane(
            current,
            options.splitFromLeafId,
            options.splitDirection,
            session.sessionId,
            'after'
          );
          setFocusedPaneId(createdLeafId);
          return { ...prev, [project.id]: tree };
        }
        if (options?.targetLeafId && findLeafById(current, options.targetLeafId)) {
          setFocusedPaneId(options.targetLeafId);
          return {
            ...prev,
            [project.id]: assignSessionToLeaf(
              current,
              options.targetLeafId,
              session.sessionId
            )
          };
        }
        const targetId = effectiveFocusedPaneId ?? collectLeaves(current)[0]?.id;
        if (!targetId) {
          const leaf = createLeafPane(session.sessionId);
          setFocusedPaneId(leaf.id);
          return { ...prev, [project.id]: leaf };
        }
        setFocusedPaneId(targetId);
        return {
          ...prev,
          [project.id]: assignSessionToLeaf(current, targetId, session.sessionId)
        };
      });
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Failed to launch harness');
    } finally {
      setLaunching(false);
    }
  };

  const handleSplitLeaf = async (targetPaneId: string, direction: SplitDirection) => {
    if (!project || !activePaneTree) return;
    const mountedSessionIds = new Set(
      collectLeaves(activePaneTree)
        .map((l) => l.sessionId)
        .filter((id): id is string => Boolean(id))
    );
    const spareSession = projectSessions.find(
      (s) => !mountedSessionIds.has(s.sessionId)
    );

    if (spareSession) {
      const { tree, createdLeafId } = splitLeafPane(
        activePaneTree,
        targetPaneId,
        direction,
        spareSession.sessionId,
        'after'
      );
      setPaneTreesByProject((prev) => ({ ...prev, [project.id]: tree }));
      setFocusedPaneId(createdLeafId);
      setActivePtySessionId(spareSession.sessionId);
      return;
    }

    // All existing tabs are already mounted in panes — spawn a fresh Project Shell in the new pane
    await handleLaunchHarness('shell', {
      splitFromLeafId: targetPaneId,
      splitDirection: direction
    });
  };

  const handleDropOntoLeaf = async (targetPaneId: string, zone: PaneDropZone) => {
    const payload = draggingPayload;
    setDraggingPayload(null);
    if (!project || !activePaneTree || !payload) return;

    const result = dropSessionOntoLeaf(activePaneTree, {
      sessionId: payload.sessionId,
      sourcePaneId: payload.sourcePaneId,
      targetPaneId,
      zone
    });

    setPaneTreesByProject((prev) => ({ ...prev, [project.id]: result.tree }));
    setFocusedPaneId(result.focusedLeafId);

    if (result.needsNewSessionForLeafId) {
      const mounted = new Set(
        collectLeaves(result.tree)
          .map((l) => l.sessionId)
          .filter((id): id is string => Boolean(id))
      );
      const spare = projectSessions.find((s) => !mounted.has(s.sessionId));
      if (spare) {
        setPaneTreesByProject((prev) => ({
          ...prev,
          [project.id]: assignSessionToLeaf(
            prev[project.id] ?? result.tree,
            result.needsNewSessionForLeafId!,
            spare.sessionId
          )
        }));
        setActivePtySessionId(spare.sessionId);
      } else {
        await handleLaunchHarness('shell', {
          targetLeafId: result.needsNewSessionForLeafId
        });
      }
    } else {
      setActivePtySessionId(payload.sessionId);
    }
  };

  const handleCollapseToSinglePane = () => {
    if (!project) return;
    const focusedLeaf =
      (effectiveFocusedPaneId && activePaneTree
        ? findLeafById(activePaneTree, effectiveFocusedPaneId)
        : null) ?? paneLeaves[0];
    const targetSession =
      focusedLeaf?.sessionId ??
      activePtySessionId ??
      projectSessions[projectSessions.length - 1]?.sessionId ??
      null;
    const leaf = createLeafPane(targetSession);
    setPaneTreesByProject((prev) => ({ ...prev, [project.id]: leaf }));
    setFocusedPaneId(leaf.id);
    if (targetSession) setActivePtySessionId(targetSession);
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
          {/* Active MCP & Skills Bridge Indicator */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('settings');
              setSettingsSubTab('mcp');
            }}
            title={`Passing ${enabledMcpCount} MCP server(s) & ${enabledSkillCount} Agent Skill(s) into launched harnesses (Claude Code, OpenCode, Aider, Hermes & Shell). Click to configure.`}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
          >
            <Plug className="h-3 w-3 text-[var(--accent)]" />
            <span>{enabledMcpCount} MCP</span>
            <span className="text-[var(--text-muted)]">·</span>
            <Sparkles className="h-3 w-3 text-[var(--accent)]" />
            <span>{enabledSkillCount} Skills</span>
          </button>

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

          {/* Optional `ollama launch` Passthrough Toggle (when harness + Ollama host support it) */}
          {activeHarness?.ollamaLaunchName &&
            (!selectedModel || selectedModel.providerId.startsWith('ollama-host:')) && (
              <div
                title="Choose between direct ephemeral environment launch (with full Studio MCP/Skills injection) or `ollama launch <tool> --model <tag>` passthrough"
                className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  onClick={() => setHarnessLaunchMode('direct')}
                  className={cn(
                    'rounded px-2 py-0.5 font-medium transition-colors',
                    harnessLaunchMode === 'direct'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  )}
                >
                  Direct
                </button>
                <button
                  type="button"
                  onClick={() => setHarnessLaunchMode('ollama-launch')}
                  className={cn(
                    'rounded px-2 py-0.5 font-mono text-[10px] font-medium transition-colors',
                    harnessLaunchMode === 'ollama-launch'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  )}
                >
                  ollama launch
                </button>
              </div>
            )}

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

      {/* Multi-Tab Terminal Strip + Recursive Split-Pane Controls */}
      {projectSessions.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-rail)] px-2 py-1">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {projectSessions.map((sess) => {
              const paneNumber = paneIndexBySessionId.get(sess.sessionId);
              const isFocusedSession = sess.sessionId === activePtySessionId;
              return (
                <div
                  key={sess.sessionId}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', sess.sessionId);
                    e.dataTransfer.effectAllowed = 'move';
                    setDraggingPayload({ sessionId: sess.sessionId, sourcePaneId: null });
                  }}
                  onDragEnd={() => {
                    setDraggingPayload(null);
                  }}
                  title="Click to focus · Drag onto any pane's edges to continuously create splits"
                  onClick={() => {
                    if (!activePaneTree) return;
                    const existingLeaf = findLeafBySession(activePaneTree, sess.sessionId);
                    if (existingLeaf) {
                      setFocusedPaneId(existingLeaf.id);
                      setActivePtySessionId(sess.sessionId);
                    } else if (effectiveFocusedPaneId) {
                      updateProjectTree((cur) =>
                        assignSessionToLeaf(cur, effectiveFocusedPaneId, sess.sessionId)
                      );
                      setActivePtySessionId(sess.sessionId);
                    }
                  }}
                  className={cn(
                    'group flex cursor-grab items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors active:cursor-grabbing',
                    draggingPayload?.sessionId === sess.sessionId && 'opacity-50',
                    isFocusedSession
                      ? 'border-[var(--accent)]/60 bg-[var(--bg-panel)] text-[var(--text-primary)]'
                      : paneNumber
                        ? 'border-emerald-500/40 bg-[var(--bg-panel)]/80 text-[var(--text-primary)]'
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
                  {paneLeaves.length > 1 && paneNumber && (
                    <span
                      className={cn(
                        'rounded px-1 py-0.2 font-mono text-[9px] font-semibold uppercase',
                        isFocusedSession
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'bg-emerald-500/15 text-emerald-400'
                      )}
                    >
                      P{paneNumber}
                    </span>
                  )}
                  {sess.activityStatus === 'needs-attention' && (
                    <AgentStatusPill
                      status={sess.activityStatus}
                      exitCode={sess.exitCode}
                      reason={sess.statusReason}
                    />
                  )}
                  {!paneNumber && effectiveFocusedPaneId && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!project || !activePaneTree) return;
                        const { tree, createdLeafId } = splitLeafPane(
                          activePaneTree,
                          effectiveFocusedPaneId,
                          'horizontal',
                          sess.sessionId,
                          'after'
                        );
                        setPaneTreesByProject((prev) => ({
                          ...prev,
                          [project.id]: tree
                        }));
                        setFocusedPaneId(createdLeafId);
                        setActivePtySessionId(sess.sessionId);
                      }}
                      title="Open this tab in a new split pane"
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

          {/* Recursive Split-Pane Controls (act on currently focused pane) */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-0.5">
            {paneLeaves.length > 1 && (
              <span className="px-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                {paneLeaves.length} panes
              </span>
            )}
            <button
              type="button"
              onClick={handleCollapseToSinglePane}
              title="Collapse back to a single pane"
              className={cn(
                'rounded p-1 transition-colors',
                paneLeaves.length <= 1
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              )}
            >
              <Square className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={!effectiveFocusedPaneId}
              onClick={() => {
                if (effectiveFocusedPaneId) {
                  void handleSplitLeaf(effectiveFocusedPaneId, 'horizontal');
                }
              }}
              title="Split focused pane right (can be repeated endlessly)"
              className="rounded p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--accent)] disabled:opacity-40"
            >
              <Columns2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={!effectiveFocusedPaneId}
              onClick={() => {
                if (effectiveFocusedPaneId) {
                  void handleSplitLeaf(effectiveFocusedPaneId, 'vertical');
                }
              }}
              title="Split focused pane down (can be repeated endlessly)"
              className="rounded p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--accent)] disabled:opacity-40"
            >
              <Rows2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Embedded Terminal Stage (Unlimited Recursive Tiling Panes) or Ready-to-Launch Card */}
      <div className="relative min-h-0 flex-1 bg-[var(--bg-rail)]">
        {projectSessions.length === 0 || !activePaneTree ? (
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
        ) : (
          <SplitPaneRenderer
            node={activePaneTree}
            paneIndexMap={paneIndexByLeafId}
            totalPanes={paneLeaves.length}
            sessions={projectSessions}
            focusedPaneId={effectiveFocusedPaneId}
            draggingPayload={draggingPayload}
            onFocusPane={(paneId, sessionId) => {
              setFocusedPaneId(paneId);
              if (sessionId) setActivePtySessionId(sessionId);
            }}
            onStartDragPane={(sessionId, sourcePaneId) => {
              setDraggingPayload({ sessionId, sourcePaneId });
            }}
            onEndDrag={() => {
              setDraggingPayload(null);
            }}
            onDropOntoLeaf={(targetPaneId, zone) => {
              void handleDropOntoLeaf(targetPaneId, zone);
            }}
            onSelectSessionInLeaf={(paneId, sessionId) => {
              updateProjectTree((cur) => assignSessionToLeaf(cur, paneId, sessionId));
              setFocusedPaneId(paneId);
              setActivePtySessionId(sessionId);
            }}
            onSplitLeaf={(paneId, direction) => {
              void handleSplitLeaf(paneId, direction);
            }}
            onCloseLeaf={(paneId) => {
              updateProjectTree((cur) => removeLeafPane(cur, paneId) ?? cur);
            }}
            onResizeSplit={(splitId, nextRatio) => {
              updateProjectTree((cur) => updateSplitRatio(cur, splitId, nextRatio));
            }}
            onOpenShellInLeaf={(paneId) => {
              void handleLaunchHarness('shell', { targetLeafId: paneId });
            }}
          />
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
