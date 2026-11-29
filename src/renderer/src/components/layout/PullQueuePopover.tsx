import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, XCircle } from 'lucide-react';
import type { PullJob } from '@shared/types/ollama';
import { cn } from '@renderer/lib/cn';
import { formatBytes, formatSpeed } from '@renderer/lib/format';

interface PullQueuePopoverProps {
  pullJobs: PullJob[];
}

export function PullQueuePopover({ pullJobs }: PullQueuePopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  const activeJobs = pullJobs.filter(
    (j) => j.status === 'pulling' || j.status === 'verifying' || j.status === 'queued'
  );
  const primaryActive = activeJobs[0];
  const hasFinished = pullJobs.some(
    (j) => j.status === 'completed' || j.status === 'cancelled' || j.status === 'error'
  );

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title="Model Pull Queue"
        className={cn(
          'relative flex items-center gap-1.5 overflow-hidden rounded-md border px-2.5 py-1 text-xs transition-colors',
          primaryActive
            ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
        )}
      >
        <Download
          className={cn('h-3.5 w-3.5 shrink-0', primaryActive && 'animate-bounce')}
        />
        {primaryActive ? (
          <span className="flex items-center gap-1.5 font-medium">
            <span className="max-w-32 truncate font-mono text-[11px]">
              {primaryActive.modelRef}
            </span>
            <span className="font-mono text-[11px]">{primaryActive.percent}%</span>
            {activeJobs.length > 1 && (
              <span className="rounded bg-[var(--accent)] px-1 text-[10px] text-white">
                +{activeJobs.length - 1}
              </span>
            )}
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <span>Downloads</span>
            {pullJobs.length > 0 && (
              <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-muted)]">
                {pullJobs.length}
              </span>
            )}
          </span>
        )}

        {/* Inline mini progress bar at bottom edge of button while pulling */}
        {primaryActive && (
          <span
            className="absolute bottom-0 left-0 h-0.5 bg-[var(--accent)] transition-all"
            style={{ width: `${primaryActive.percent}%` }}
          />
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-1.5 w-96 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-2xl">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Pull Queue
              </span>
              {activeJobs.length > 0 && (
                <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                  {activeJobs.length} active
                </span>
              )}
            </div>
            {hasFinished && (
              <button
                type="button"
                onClick={() => void window.ollamaStudio.clearFinishedPullJobs()}
                className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Clear finished
              </button>
            )}
          </div>

          <div className="max-h-80 divide-y divide-[var(--border-subtle)] overflow-y-auto">
            {pullJobs.length === 0 ? (
              <div className="px-4 py-7 text-center text-xs text-[var(--text-muted)]">
                No active or recent model downloads. Pull a model from Discover to track
                progress here.
              </div>
            ) : (
              pullJobs.map((job) => {
                const isActive =
                  job.status === 'pulling' ||
                  job.status === 'verifying' ||
                  job.status === 'queued';

                return (
                  <div key={job.id} className="space-y-1.5 px-3 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-xs font-medium text-[var(--text-primary)]">
                            {job.modelRef}
                          </span>
                          {job.status === 'completed' && (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
                          )}
                          {job.status === 'error' && (
                            <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]">
                          {job.statusText}
                          {job.totalBytes > 0
                            ? ` · ${formatBytes(job.completedBytes)} / ${formatBytes(job.totalBytes)}`
                            : ''}
                          {job.bytesPerSec > 0 ? ` · ${formatSpeed(job.bytesPerSec)}` : ''}
                        </div>
                        {job.error && (
                          <div className="mt-0.5 text-[11px] text-[var(--danger)]">
                            {job.error}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                          {job.percent}%
                        </span>
                        {isActive && (
                          <button
                            type="button"
                            onClick={() => void window.ollamaStudio.cancelPull(job.id)}
                            className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:border-red-500/40 hover:text-red-400"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                      <div
                        className={cn(
                          'h-full transition-all',
                          job.status === 'error'
                            ? 'bg-[var(--danger)]'
                            : job.status === 'completed'
                              ? 'bg-[var(--success)]'
                              : 'bg-[var(--accent)]'
                        )}
                        style={{ width: `${job.percent}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
