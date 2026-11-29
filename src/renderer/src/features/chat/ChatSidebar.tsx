import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  GitBranch,
  MessageSquarePlus,
  Pencil,
  Pin,
  Search,
  Trash2,
  X
} from 'lucide-react';
import type { ChatSessionSummary } from '@shared/types/chat';
import { cn } from '@renderer/lib/cn';
import { useAppStore } from '@renderer/store/useAppStore';
import {
  buildSessionTree,
  countTreeDescendants,
  type SessionTreeNode
} from './sessionTree';

interface ChatSidebarProps {
  sessions: ChatSessionSummary[];
  search: string;
  onSearchChange: (value: string) => void;
  onNewChat: () => void;
  onRenameSession: (sessionId: string, newTitle: string) => Promise<void>;
  onTogglePin: (session: ChatSessionSummary) => void;
  onDeleteSession: (sessionId: string) => void;
}

export function ChatSidebar({
  sessions,
  search,
  onSearchChange,
  onNewChat,
  onRenameSession,
  onTogglePin,
  onDeleteSession
}: ChatSidebarProps) {
  const activeChatSessionId = useAppStore((s) => s.activeChatSessionId);
  const setActiveChatSessionId = useAppStore((s) => s.setActiveChatSessionId);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});

  const tree = useMemo(() => buildSessionTree(sessions), [sessions]);

  const beginRename = (session: ChatSessionSummary) => {
    setRenamingId(session.id);
    setRenameDraft(session.title);
  };

  const commitRename = async (sessionId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;
    await onRenameSession(sessionId, trimmed);
  };

  const toggleCollapse = (sessionId: string) => {
    setCollapsedIds((prev) => ({ ...prev, [sessionId]: !prev[sessionId] }));
  };

  const renderNode = (node: SessionTreeNode) => {
    const { session, children, depth } = node;
    const isActive = session.id === activeChatSessionId;
    const isRenaming = renamingId === session.id;
    const hasChildren = children.length > 0;
    const isCollapsed = Boolean(collapsedIds[session.id]);
    const descendantCount = countTreeDescendants(node);
    const isBranch = Boolean(session.parentSessionId || session.branchFromMessageId);

    return (
      <div key={session.id}>
        <div
          onClick={() => {
            if (!isRenaming) setActiveChatSessionId(session.id);
          }}
          onDoubleClick={() => beginRename(session)}
          style={{ paddingLeft: depth > 0 ? `${Math.min(depth, 3) * 14 + 8}px` : undefined }}
          className={cn(
            'group relative flex cursor-pointer items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs transition-colors',
            isActive
              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          )}
        >
          {/* Tree connector line for nested branches */}
          {depth > 0 && (
            <span
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--border-strong)]"
              style={{ left: `${(Math.min(depth, 3) - 1) * 14 + 13}px` }}
            />
          )}

          <div className="flex min-w-0 flex-1 items-start gap-1">
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCollapse(session.id);
                }}
                title={isCollapsed ? 'Expand branches' : 'Collapse branches'}
                className="mt-0.5 shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>
            ) : isBranch ? (
              <GitBranch
                className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent)] opacity-75"
                aria-label="Branched chat"
              />
            ) : null}

            <div className="min-w-0 flex-1">
              {isRenaming ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void commitRename(session.id);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setRenamingId(null);
                      }
                    }}
                    onBlur={() => void commitRename(session.id)}
                    autoFocus
                    className="w-full rounded border border-[var(--accent)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-xs text-[var(--text-primary)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    onMouseDown={(e) => e.preventDefault()}
                    className="rounded p-0.5 text-[var(--success)] hover:bg-[var(--bg-elevated)]"
                  >
                    <Check className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setRenamingId(null);
                    }}
                    className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </form>
              ) : (
                <>
                  <div className="flex items-center gap-1">
                    {session.pinned && (
                      <Pin className="h-2.5 w-2.5 shrink-0 fill-current opacity-80" />
                    )}
                    <span className="truncate font-medium" title={session.title}>
                      {session.title}
                    </span>
                    {descendantCount > 0 && (
                      <span
                        title={`${descendantCount} branch${descendantCount === 1 ? '' : 'es'}`}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--bg-elevated)] px-1 py-0.2 font-mono text-[9px] text-[var(--text-muted)]"
                      >
                        <GitBranch className="h-2.5 w-2.5" />
                        {descendantCount}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                    {session.modelId ?? 'No model'} · {session.messageCount} msg
                    {session.messageCount === 1 ? '' : 's'}
                  </div>
                </>
              )}
            </div>
          </div>

          {!isRenaming && (
            <div
              className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => beginRename(session)}
                title="Rename chat"
                className="rounded p-1 hover:bg-[var(--bg-elevated)]"
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => onTogglePin(session)}
                title={session.pinned ? 'Unpin' : 'Pin chat'}
                className="rounded p-1 hover:bg-[var(--bg-elevated)]"
              >
                <Pin className={cn('h-3 w-3', session.pinned && 'fill-current')} />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirmDeleteId === session.id) {
                    onDeleteSession(session.id);
                    setConfirmDeleteId(null);
                  } else {
                    setConfirmDeleteId(session.id);
                    setTimeout(
                      () => setConfirmDeleteId((cur) => (cur === session.id ? null : cur)),
                      2500
                    );
                  }
                }}
                title={
                  confirmDeleteId === session.id ? 'Click again to delete' : 'Delete chat'
                }
                className={cn(
                  'rounded p-1 hover:bg-red-500/15 hover:text-red-400',
                  confirmDeleteId === session.id && 'bg-red-500/20 text-red-400'
                )}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        {hasChildren && !isCollapsed && (
          <div className="mt-0.5 space-y-0.5">{children.map(renderNode)}</div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col gap-2.5">
      <button
        type="button"
        onClick={onNewChat}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
      >
        <MessageSquarePlus className="h-3.5 w-3.5" />
        New Chat
      </button>

      <div className="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1">
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search chats..."
          className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />
      </div>

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {tree.length === 0 ? (
          <p className="px-2 py-4 text-center text-[11px] text-[var(--text-muted)]">
            {search.trim() ? 'No matching chats' : 'No chat sessions yet'}
          </p>
        ) : (
          tree.map(renderNode)
        )}
      </div>
    </div>
  );
}
