import { useState } from 'react';
import {
  Briefcase,
  ChevronDown,
  ChevronRight,
  Code2,
  FolderOpen,
  Plus,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react';
import type {
  HarnessDefinition,
  HarnessHealthInfo,
  ProjectKind,
  ProjectWorkspace,
  PtySessionInfo
} from '@shared/types/harnesses';
import { cn } from '@renderer/lib/cn';
import { useAppStore } from '@renderer/store/useAppStore';
import {
  AgentStatusDot,
  AgentStatusPill,
  aggregateSessionsStatus
} from './AgentStatusBadge';

interface HarnessSidebarProps {
  projects: ProjectWorkspace[];
  harnesses: HarnessDefinition[];
  healthMap: Map<string, HarnessHealthInfo>;
  isRefreshingHealth: boolean;
  ptySessions: PtySessionInfo[];
  onCreateProject: (input: {
    name: string;
    kind: ProjectKind;
    rootPath: string;
  }) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onClosePtySession: (sessionId: string) => Promise<void>;
  onRefreshHealth: () => void;
}

export function HarnessSidebar({
  projects,
  harnesses,
  healthMap,
  isRefreshingHealth,
  ptySessions,
  onCreateProject,
  onDeleteProject,
  onClosePtySession,
  onRefreshHealth
}: HarnessSidebarProps) {
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const setActiveProjectId = useAppStore((s) => s.setActiveProjectId);
  const activePtySessionId = useAppStore((s) => s.activePtySessionId);
  const setActivePtySessionId = useAppStore((s) => s.setActivePtySessionId);

  const [creating, setCreating] = useState(false);
  const [kind, setKind] = useState<ProjectKind>('code');
  const [name, setName] = useState('');
  const [rootPath, setRootPath] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});

  const codeProjects = projects.filter((p) => p.kind === 'code');
  const workProjects = projects.filter((p) => p.kind === 'work');

  const handleBrowse = async () => {
    const picked = await window.ollamaStudio.pickDirectory(rootPath || undefined);
    if (picked) {
      setRootPath(picked);
      if (!name.trim()) {
        const last = picked.split('/').filter(Boolean).pop() ?? '';
        setName(last);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rootPath.trim()) return;
    await onCreateProject({
      name: name.trim() || rootPath.split('/').filter(Boolean).pop() || 'Project',
      kind,
      rootPath: rootPath.trim()
    });
    setName('');
    setRootPath('');
    setCreating(false);
  };

  const renderProjectList = (label: string, items: ProjectWorkspace[], isCode: boolean) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between px-2 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
        <span>{label}</span>
        <span>{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="px-2 py-1 text-[11px] text-[var(--text-muted)]">None yet</p>
      ) : (
        items.map((project) => {
          const isActive = project.id === activeProjectId;
          const projectSessions = ptySessions.filter((s) => s.projectId === project.id);
          const hasSessions = projectSessions.length > 0;
          const isCollapsed = Boolean(collapsedProjects[project.id]);
          const aggStatus = aggregateSessionsStatus(projectSessions);

          return (
            <div key={project.id} className="space-y-0.5">
              <div
                onClick={() => setActiveProjectId(project.id)}
                className={cn(
                  'group flex cursor-pointer items-center justify-between gap-1 rounded-md px-1.5 py-1.5 text-xs transition-colors',
                  isActive
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-1">
                  {hasSessions ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCollapsedProjects((prev) => ({
                          ...prev,
                          [project.id]: !prev[project.id]
                        }));
                      }}
                      title={isCollapsed ? 'Expand sessions' : 'Collapse sessions'}
                      className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>
                  ) : (
                    <span className="w-4 shrink-0" />
                  )}

                  {isCode ? (
                    <Code2 className="h-3.5 w-3.5 shrink-0 opacity-80" />
                  ) : (
                    <Briefcase className="h-3.5 w-3.5 shrink-0 opacity-80" />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{project.name}</div>
                    <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {project.defaultHarnessId}
                      {hasSessions
                        ? ` · ${projectSessions.length} session${projectSessions.length === 1 ? '' : 's'}`
                        : ''}
                    </div>
                  </div>
                </div>

                <div
                  className="flex shrink-0 items-center gap-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  {aggStatus && (
                    <AgentStatusDot
                      status={aggStatus}
                      title={
                        aggStatus === 'needs-attention'
                          ? 'An agent session needs your attention'
                          : aggStatus === 'working'
                            ? 'Agent actively working'
                            : aggStatus === 'idle'
                              ? 'Agent idle / ready'
                              : 'Sessions exited'
                      }
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (confirmDeleteId === project.id) {
                        void onDeleteProject(project.id);
                        setConfirmDeleteId(null);
                      } else {
                        setConfirmDeleteId(project.id);
                        setTimeout(
                          () => setConfirmDeleteId((cur) => (cur === project.id ? null : cur)),
                          2500
                        );
                      }
                    }}
                    title={
                      confirmDeleteId === project.id
                        ? 'Click again to remove project'
                        : 'Remove project'
                    }
                    className={cn(
                      'rounded p-1 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-red-500/15 hover:text-red-400',
                      confirmDeleteId === project.id &&
                        'bg-red-500/20 text-red-400 opacity-100'
                    )}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* Collapsible Agent Sessions Tree under each Project */}
              {hasSessions && !isCollapsed && (
                <div className="relative ml-3.5 space-y-0.5 border-l border-[var(--border-strong)] pl-2">
                  {projectSessions.map((sess) => {
                    const isSelectedSession =
                      isActive && activePtySessionId === sess.sessionId;
                    return (
                      <div
                        key={sess.sessionId}
                        onClick={() => {
                          setActiveProjectId(project.id);
                          setActivePtySessionId(sess.sessionId);
                        }}
                        className={cn(
                          'group/sess flex cursor-pointer items-center justify-between gap-1.5 rounded-md px-2 py-1 text-[11px] transition-colors',
                          isSelectedSession
                            ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium">
                              {sess.harnessName}
                            </span>
                          </div>
                          {sess.modelId && (
                            <div className="truncate font-mono text-[9px] text-[var(--text-muted)]">
                              {sess.modelId}
                            </div>
                          )}
                        </div>

                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <AgentStatusPill
                            status={sess.activityStatus}
                            exitCode={sess.exitCode}
                            reason={sess.statusReason}
                          />
                          <button
                            type="button"
                            onClick={() => void onClosePtySession(sess.sessionId)}
                            title="Terminate & close session"
                            className="rounded p-0.5 text-[var(--text-muted)] opacity-0 transition-opacity group-hover/sess:opacity-100 hover:bg-red-500/15 hover:text-red-400"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col gap-3">
      <button
        type="button"
        onClick={() => setCreating((prev) => !prev)}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
      >
        <Plus className="h-3.5 w-3.5" />
        New Project
      </button>

      {creating && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2.5 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--text-primary)]">Add Workspace</span>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => setKind('code')}
              className={cn(
                'flex items-center justify-center gap-1 rounded border py-1 text-[11px]',
                kind === 'code'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
              )}
            >
              <Code2 className="h-3 w-3" />
              Code
            </button>
            <button
              type="button"
              onClick={() => setKind('work')}
              className={cn(
                'flex items-center justify-center gap-1 rounded border py-1 text-[11px]',
                kind === 'work'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
              )}
            >
              <Briefcase className="h-3 w-3" />
              Work
            </button>
          </div>

          <div className="flex gap-1">
            <input
              type="text"
              value={rootPath}
              onChange={(e) => setRootPath(e.target.value)}
              placeholder="/path/to/folder"
              className="min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleBrowse()}
              title="Browse folder"
              className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          </div>

          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project Name"
            className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />

          <button
            type="submit"
            disabled={!rootPath.trim()}
            className="w-full rounded-md bg-[var(--accent)] py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
          >
            Create Project
          </button>
        </form>
      )}

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
        {renderProjectList('Code Projects', codeProjects, true)}
        {renderProjectList('Work Projects', workProjects, false)}
      </div>

      {/* Compact Host Harness Health Summary */}
      <div className="border-t border-[var(--border-subtle)] pt-2.5">
        <div className="mb-1.5 flex items-center justify-between px-2">
          <span className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Host Harnesses
          </span>
          <button
            type="button"
            onClick={onRefreshHealth}
            disabled={isRefreshingHealth}
            title="Re-scan installed host harnesses"
            className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw
              className={cn('h-3 w-3', isRefreshingHealth && 'animate-spin')}
            />
          </button>
        </div>
        <div className="space-y-1">
          {harnesses.map((h) => {
            const info = healthMap.get(h.id);
            return (
              <div
                key={h.id}
                className="flex items-center justify-between px-2 py-0.5 text-[11px]"
              >
                <span className="truncate text-[var(--text-secondary)]">{h.name}</span>
                <span
                  className={cn(
                    'h-2 w-2 shrink-0 rounded-full',
                    info?.installed ? 'bg-[var(--success)]' : 'bg-[var(--border-strong)]'
                  )}
                  title={
                    info?.installed
                      ? `Installed: ${info.binaryPath}`
                      : `Not found on PATH (${h.binary})`
                  }
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
