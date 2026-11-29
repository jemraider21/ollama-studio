import type { MemoryFitEstimate } from '@shared/types/ollama';
import { cn } from '@renderer/lib/cn';

const FIT_STYLES: Record<MemoryFitEstimate['level'], string> = {
  vram: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  partial: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  cpu: 'bg-orange-500/15 text-orange-400 border-orange-500/30',
  'too-large': 'bg-red-500/15 text-red-400 border-red-500/30',
  unknown: 'bg-[var(--bg-elevated)] text-[var(--text-muted)] border-[var(--border-subtle)]'
};

export function FitBadge({ fit }: { fit?: MemoryFitEstimate }) {
  if (!fit) return null;
  return (
    <span
      title={fit.reason}
      className={cn(
        'inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap',
        FIT_STYLES[fit.level]
      )}
    >
      {fit.label}
    </span>
  );
}
