import type { AgentActivityStatus, PtySessionInfo } from '@shared/types/harnesses';
import { cn } from '@renderer/lib/cn';

export function aggregateSessionsStatus(
  sessions: PtySessionInfo[]
): AgentActivityStatus | null {
  if (sessions.length === 0) return null;
  if (sessions.some((s) => s.status === 'running' && s.activityStatus === 'needs-attention')) {
    return 'needs-attention';
  }
  if (sessions.some((s) => s.status === 'running' && s.activityStatus === 'working')) {
    return 'working';
  }
  if (sessions.some((s) => s.status === 'running')) {
    return 'idle';
  }
  return 'exited';
}

export function AgentStatusDot({
  status,
  exitCode,
  title
}: {
  status: AgentActivityStatus;
  exitCode?: number | null;
  title?: string;
}) {
  const isErrorExit = status === 'exited' && exitCode !== null && exitCode !== undefined && exitCode !== 0;

  return (
    <span
      title={title}
      className={cn(
        'inline-block h-2 w-2 shrink-0 rounded-full',
        status === 'working' && 'animate-pulse bg-emerald-400',
        status === 'needs-attention' && 'animate-ping-slow bg-amber-400 ring-2 ring-amber-400/40',
        status === 'idle' && 'bg-sky-400',
        status === 'exited' && (isErrorExit ? 'bg-red-400' : 'bg-[var(--text-muted)]')
      )}
    />
  );
}

export function AgentStatusPill({
  status,
  exitCode,
  reason
}: {
  status: AgentActivityStatus;
  exitCode?: number | null;
  reason?: string;
}) {
  const isErrorExit =
    status === 'exited' && exitCode !== null && exitCode !== undefined && exitCode !== 0;

  const label =
    status === 'working'
      ? 'Working'
      : status === 'needs-attention'
        ? 'Needs Input'
        : status === 'idle'
          ? 'Idle'
          : isErrorExit
            ? `Err ${exitCode}`
            : 'Done';

  return (
    <span
      title={reason ?? label}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-semibold tracking-tight uppercase',
        status === 'working' && 'bg-emerald-500/15 text-emerald-400',
        status === 'needs-attention' && 'bg-amber-500/20 text-amber-300',
        status === 'idle' && 'bg-sky-500/15 text-sky-400',
        status === 'exited' &&
          (isErrorExit
            ? 'bg-red-500/15 text-red-400'
            : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]')
      )}
    >
      <AgentStatusDot status={status} exitCode={exitCode} />
      {label}
    </span>
  );
}
