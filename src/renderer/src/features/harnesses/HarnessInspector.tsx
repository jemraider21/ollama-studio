import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  Copy,
  File,
  Folder,
  GitBranch,
  RefreshCw,
  Sliders
} from 'lucide-react';
import type {
  HarnessDefinition,
  HarnessHealthInfo,
  ProjectGitStatus,
  ProjectWorkspace
} from '@shared/types/harnesses';
import { cn } from '@renderer/lib/cn';
import { formatBytes } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';

interface HarnessInspectorProps {
  project: ProjectWorkspace | null;
  gitStatus?: ProjectGitStatus;
  harnesses: HarnessDefinition[];
  healthMap: Map<string, HarnessHealthInfo>;
  isRefreshingHealth: boolean;
  onRefreshProjectMeta: () => void;
  onRefreshHealth: () => void;
}

export function HarnessInspector({
  project,
  gitStatus,
  harnesses,
  healthMap,
  isRefreshingHealth,
  onRefreshProjectMeta,
  onRefreshHealth
}: HarnessInspectorProps) {
  const selectedModel = useAppStore((s) => s.selectedModel);
  const selectedHarnessId = useAppStore((s) => s.selectedHarnessId);
  const harnessLaunchMode = useAppStore((s) => s.harnessLaunchMode);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setServerSubTab = useAppStore((s) => s.setServerSubTab);
  const [subdir, setSubdir] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filesQuery = useQuery({
    queryKey: ['project-files', project?.rootPath, subdir],
    queryFn: () => window.ollamaStudio.listProjectFiles(project!.rootPath, subdir),
    enabled: Boolean(project?.rootPath)
  });

  const launchPreviewQuery = useQuery({
    queryKey: [
      'harness-launch-preview',
      project?.id,
      selectedHarnessId,
      harnessLaunchMode,
      selectedModel?.providerId,
      selectedModel?.id
    ],
    queryFn: () =>
      window.ollamaStudio.previewHarnessLaunch({
        projectId: project!.id,
        harnessId: selectedHarnessId,
        providerId: selectedModel?.providerId ?? 'ollama-host:local-default',
        modelId: selectedModel?.id ?? '',
        hostId: selectedModel?.hostId,
        launchMode: harnessLaunchMode
      }),
    enabled: Boolean(project?.id && selectedHarnessId)
  });

  if (!project) {
    return (
      <div className="space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Harness Health
          </h3>
          <button
            type="button"
            onClick={onRefreshHealth}
            disabled={isRefreshingHealth}
            title="Re-scan host harnesses"
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw
              className={cn('h-3 w-3', isRefreshingHealth && 'animate-spin')}
            />
            Refresh
          </button>
        </div>
        <div className="space-y-2">
          {harnesses.map((h) => {
            const info = healthMap.get(h.id);
            return (
              <div
                key={h.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--text-primary)]">{h.name}</span>
                  <span
                    className={cn(
                      'text-[10px] font-medium',
                      info?.installed ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'
                    )}
                  >
                    {info?.installed ? 'Installed' : 'Not found'}
                  </span>
                </div>
                {info?.version && (
                  <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--text-muted)]">
                    {info.version}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const goParentDir = () => {
    const parts = subdir.split('/').filter(Boolean);
    parts.pop();
    setSubdir(parts.join('/'));
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Git Status */}
      {gitStatus?.isGitRepo && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Git Repository
            </h3>
            <button
              type="button"
              onClick={onRefreshProjectMeta}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--text-primary)]">
                <GitBranch className="h-3.5 w-3.5 text-[var(--accent)]" />
                {gitStatus.branch ?? 'HEAD'}
              </span>
              <span className="text-[10px] text-[var(--text-muted)]">
                {gitStatus.dirtyCount === 0
                  ? 'Clean'
                  : `${gitStatus.dirtyCount} changed`}
              </span>
            </div>
            {gitStatus.changedFiles.length > 0 && (
              <div className="max-h-28 space-y-0.5 overflow-y-auto border-t border-[var(--border-subtle)] pt-1.5 font-mono text-[10px]">
                {gitStatus.changedFiles.map((f) => (
                  <div key={`${f.status}-${f.path}`} className="flex gap-1.5 truncate">
                    <span className="w-4 shrink-0 text-amber-400">{f.status}</span>
                    <span className="truncate text-[var(--text-secondary)]">{f.path}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Workspace Files */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Files {subdir ? `/${subdir}` : ''}
          </h3>
          {subdir && (
            <button
              type="button"
              onClick={goParentDir}
              className="inline-flex items-center gap-0.5 text-[10px] text-[var(--accent)] hover:underline"
            >
              <ArrowLeft className="h-3 w-3" />
              Up
            </button>
          )}
        </div>
        <div className="max-h-48 space-y-0.5 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5">
          {(filesQuery.data ?? []).length === 0 ? (
            <div className="px-2 py-3 text-center text-[11px] text-[var(--text-muted)]">
              Empty directory
            </div>
          ) : (
            (filesQuery.data ?? []).map((entry) => (
              <div
                key={entry.path}
                onClick={() => {
                  if (entry.isDirectory) setSubdir(entry.relativePath);
                }}
                className={cn(
                  'flex items-center justify-between gap-2 rounded px-1.5 py-1 text-[11px]',
                  entry.isDirectory
                    ? 'cursor-pointer text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                    : 'text-[var(--text-secondary)]'
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {entry.isDirectory ? (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                  ) : (
                    <File className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <span className="truncate font-mono">{entry.name}</span>
                </span>
                {!entry.isDirectory && entry.sizeBytes !== undefined && (
                  <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                    {formatBytes(entry.sizeBytes)}
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Shortcut to Dedicated Model Tuning Hub in Server & Proxy */}
      {selectedModel && selectedModel.providerType === 'ollama-host' && (
        <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
              <Sliders className="h-3.5 w-3.5 text-[var(--accent)]" />
              Model Runtime Tuning
            </span>
          </div>
          <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
            Adjust context length (<code className="font-mono">num_ctx</code>), GPU layers,
            or save a tuned alias for{' '}
            <code className="font-mono text-[var(--text-primary)]">{selectedModel.id}</code>.
          </p>
          <button
            type="button"
            onClick={() => {
              setActiveTab('server');
              setServerSubTab('loaded');
            }}
            className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
          >
            Tune in Server & Proxy →
          </button>
        </div>
      )}

      {/* Ephemeral Launch Environment Preview */}
      {launchPreviewQuery.data && (
        <div className="space-y-1.5">
          <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Ephemeral Launch Env
          </h3>
          <div className="space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 font-mono text-[10px]">
            <div className="truncate text-[var(--accent)]">
              $ {launchPreviewQuery.data.command}{' '}
              {launchPreviewQuery.data.args.join(' ')}
            </div>
            <div className="space-y-0.5 border-t border-[var(--border-subtle)] pt-1.5 text-[var(--text-secondary)]">
              {Object.entries(launchPreviewQuery.data.maskedEnv).map(([k, v]) => (
                <div key={k} className="truncate" title={`${k}=${v}`}>
                  <span className="text-[var(--text-muted)]">{k}=</span>
                  {v}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Host Harness Health & Install Commands */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Harness Setup
          </h3>
          <button
            type="button"
            onClick={onRefreshHealth}
            disabled={isRefreshingHealth}
            title="Re-scan installed host harnesses"
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw
              className={cn('h-3 w-3', isRefreshingHealth && 'animate-spin')}
            />
            Refresh
          </button>
        </div>
        <div className="space-y-1.5">
          {harnesses.map((h) => {
            const info = healthMap.get(h.id);
            return (
              <div
                key={h.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--text-primary)]">{h.name}</span>
                  <span
                    className={cn(
                      'text-[10px]',
                      info?.installed ? 'text-[var(--success)]' : 'text-amber-400'
                    )}
                  >
                    {info?.installed ? 'Ready' : 'Missing'}
                  </span>
                </div>
                {info?.version ? (
                  <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--text-muted)]">
                    {info.version}
                  </div>
                ) : !info?.installed ? (
                  <div className="mt-1 flex items-center justify-between gap-1 rounded bg-[var(--bg-rail)] px-1.5 py-1 font-mono text-[10px] text-[var(--text-secondary)]">
                    <span className="truncate">{h.installHint}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(h.installHint);
                        setCopiedId(h.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="shrink-0 hover:text-[var(--text-primary)]"
                    >
                      {copiedId === h.id ? (
                        <Check className="h-3 w-3 text-[var(--success)]" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
