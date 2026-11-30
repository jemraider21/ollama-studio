import { useRef, useState } from 'react';
import { Columns2, GripVertical, Plus, Rows2, X } from 'lucide-react';
import type { PtySessionInfo } from '@shared/types/harnesses';
import { cn } from '@renderer/lib/cn';
import { AgentStatusDot } from './AgentStatusBadge';
import type { PaneDropZone, PaneNode, SplitDirection } from './paneTree';
import { TerminalPane } from './TerminalPane';

interface SplitPaneRendererProps {
  node: PaneNode;
  paneIndexMap: Map<string, number>;
  totalPanes: number;
  sessions: PtySessionInfo[];
  focusedPaneId: string | null;
  draggingPayload: { sessionId: string; sourcePaneId?: string | null } | null;
  onFocusPane: (paneId: string, sessionId: string | null) => void;
  onStartDragPane: (sessionId: string, sourcePaneId: string) => void;
  onEndDrag: () => void;
  onDropOntoLeaf: (targetPaneId: string, zone: PaneDropZone) => void;
  onSelectSessionInLeaf: (paneId: string, sessionId: string) => void;
  onSplitLeaf: (paneId: string, direction: SplitDirection) => void;
  onCloseLeaf: (paneId: string) => void;
  onResizeSplit: (splitId: string, nextRatio: number) => void;
  onOpenShellInLeaf: (paneId: string) => void;
}

function computeLocalDropZone(
  rect: DOMRect,
  clientX: number,
  clientY: number
): PaneDropZone {
  if (rect.width === 0 || rect.height === 0) return 'center';
  const rx = (clientX - rect.left) / rect.width;
  const ry = (clientY - rect.top) / rect.height;
  if (rx < 0.28) return 'left';
  if (rx > 0.72) return 'right';
  if (ry < 0.28) return 'top';
  if (ry > 0.72) return 'bottom';
  return 'center';
}

export function SplitPaneRenderer(props: SplitPaneRendererProps) {
  const { node } = props;

  if (node.kind === 'split') {
    return <SplitContainerNode {...props} node={node} />;
  }

  return <LeafPaneView {...props} node={node} />;
}

function SplitContainerNode(
  props: SplitPaneRendererProps & { node: Extract<PaneNode, { kind: 'split' }> }
) {
  const { node, onResizeSplit } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const isHorizontal = node.direction === 'horizontal';

  const handleDividerPointerDown = (event: React.MouseEvent) => {
    event.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    const onMouseMove = (moveEvent: MouseEvent) => {
      const ratio = isHorizontal
        ? (moveEvent.clientX - rect.left) / Math.max(1, rect.width)
        : (moveEvent.clientY - rect.top) / Math.max(1, rect.height);
      onResizeSplit(node.id, ratio);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  return (
    <div
      ref={containerRef}
      className={cn(
        'flex h-full w-full min-h-0 min-w-0',
        isHorizontal ? 'flex-row' : 'flex-col'
      )}
    >
      <div
        style={{ flexBasis: `${node.ratio * 100}%` }}
        className="flex min-h-0 min-w-0 shrink-0 grow-0"
      >
        <SplitPaneRenderer {...props} node={node.first} />
      </div>

      {/* Draggable Resize Divider */}
      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        onMouseDown={handleDividerPointerDown}
        title="Drag to resize panes"
        className={cn(
          'shrink-0 bg-[var(--border-strong)] transition-colors hover:bg-[var(--accent)]',
          isHorizontal ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'
        )}
      />

      <div className="flex min-h-0 min-w-0 flex-1">
        <SplitPaneRenderer {...props} node={node.second} />
      </div>
    </div>
  );
}

function LeafPaneView({
  node,
  paneIndexMap,
  totalPanes,
  sessions,
  focusedPaneId,
  draggingPayload,
  onFocusPane,
  onStartDragPane,
  onEndDrag,
  onDropOntoLeaf,
  onSelectSessionInLeaf,
  onSplitLeaf,
  onCloseLeaf,
  onOpenShellInLeaf
}: SplitPaneRendererProps & { node: Extract<PaneNode, { kind: 'leaf' }> }) {
  const leafRef = useRef<HTMLDivElement>(null);
  const [hoverZone, setHoverZone] = useState<PaneDropZone | null>(null);

  const paneNum = paneIndexMap.get(node.id) ?? 1;
  const session = node.sessionId
    ? sessions.find((s) => s.sessionId === node.sessionId) ?? null
    : null;
  const isFocused = focusedPaneId === node.id;

  return (
    <div
      ref={leafRef}
      onMouseDown={() => onFocusPane(node.id, node.sessionId)}
      className={cn(
        'relative flex h-full w-full min-h-0 min-w-0 flex-col bg-[var(--bg-rail)]',
        totalPanes > 1 &&
          isFocused &&
          'ring-1 ring-inset ring-[var(--accent)]/50'
      )}
    >
      {/* Dedicated Window-Style Pane Header (shown in split mode, or drag-enabled strip) */}
      {totalPanes > 1 && (
        <div
          draggable={Boolean(session)}
          onDragStart={(e) => {
            if (!session) return;
            e.dataTransfer.setData('text/plain', session.sessionId);
            e.dataTransfer.effectAllowed = 'move';
            onStartDragPane(session.sessionId, node.id);
          }}
          onDragEnd={() => {
            setHoverZone(null);
            onEndDrag();
          }}
          title="Drag this pane header onto any other pane's edges to re-split or swap"
          className={cn(
            'flex shrink-0 cursor-grab items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] active:cursor-grabbing',
            isFocused && 'bg-[var(--bg-elevated)]'
          )}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <GripVertical className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
            <span
              className={cn(
                'shrink-0 rounded px-1 py-0.2 font-mono text-[9px] font-semibold',
                isFocused
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'bg-[var(--bg-rail)] text-[var(--text-muted)]'
              )}
            >
              P{paneNum}
            </span>
            {session && (
              <AgentStatusDot
                status={session.activityStatus}
                exitCode={session.exitCode}
                title={session.statusReason}
              />
            )}
            <select
              value={node.sessionId ?? ''}
              onMouseDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                if (e.target.value) {
                  onSelectSessionInLeaf(node.id, e.target.value);
                }
              }}
              className="max-w-44 truncate rounded border border-[var(--border-subtle)] bg-[var(--bg-rail)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              {!node.sessionId && <option value="">Select session...</option>}
              {sessions.map((s) => (
                <option key={s.sessionId} value={s.sessionId}>
                  {s.harnessName}
                  {s.modelId ? ` · ${s.modelId}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div
            className="flex shrink-0 items-center gap-0.5"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => onSplitLeaf(node.id, 'horizontal')}
              title="Split this pane right (side-by-side)"
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
            >
              <Columns2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onSplitLeaf(node.id, 'vertical')}
              title="Split this pane down (top/bottom)"
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
            >
              <Rows2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onCloseLeaf(node.id)}
              title="Close this pane (keeps session tab running)"
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-400"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Pane Body */}
      <div className="relative min-h-0 flex-1">
        {session ? (
          <TerminalPane
            key={session.sessionId}
            sessionId={session.sessionId}
            visible={true}
            onFocusPane={() => onFocusPane(node.id, session.sessionId)}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[var(--text-muted)]">
            <span>Empty pane</span>
            <button
              type="button"
              onClick={() => onOpenShellInLeaf(node.id)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Plus className="h-3.5 w-3.5" />
              Open Project Shell Here
            </button>
          </div>
        )}

        {/* Per-Pane Drag-and-Drop Overlay (active only while dragging any tab or pane) */}
        {draggingPayload && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              const rect = leafRef.current?.getBoundingClientRect();
              if (rect) {
                setHoverZone(computeLocalDropZone(rect, e.clientX, e.clientY));
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setHoverZone(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const rect = leafRef.current?.getBoundingClientRect();
              const zone = rect
                ? computeLocalDropZone(rect, e.clientX, e.clientY)
                : 'center';
              setHoverZone(null);
              onDropOntoLeaf(node.id, zone);
            }}
            className="absolute inset-0 z-30 bg-black/15"
          >
            {hoverZone && (
              <div
                className={cn(
                  'pointer-events-none absolute flex items-center justify-center rounded-md border-2 border-dashed border-[var(--accent)] bg-[var(--accent)]/20 text-[11px] font-semibold text-white shadow-lg backdrop-blur-[1px]',
                  hoverZone === 'left' && 'inset-y-1.5 left-1.5 right-1/2 mr-0.5',
                  hoverZone === 'right' && 'inset-y-1.5 left-1/2 right-1.5 ml-0.5',
                  hoverZone === 'top' && 'inset-x-1.5 top-1.5 bottom-1/2 mb-0.5',
                  hoverZone === 'bottom' && 'inset-x-1.5 top-1/2 bottom-1.5 mt-0.5',
                  hoverZone === 'center' && 'inset-2'
                )}
              >
                <span className="rounded bg-[var(--bg-panel)]/95 px-2.5 py-1 text-[var(--text-primary)] shadow">
                  {hoverZone === 'left' && `Split P${paneNum} Left`}
                  {hoverZone === 'right' && `Split P${paneNum} Right`}
                  {hoverZone === 'top' && `Split P${paneNum} Top`}
                  {hoverZone === 'bottom' && `Split P${paneNum} Bottom`}
                  {hoverZone === 'center' && `Place in P${paneNum}`}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
