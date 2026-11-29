import { useState } from 'react';
import { MessageSquarePlus, Pin, Search, Trash2 } from 'lucide-react';
import type { ChatSessionSummary } from '@shared/types/chat';
import { cn } from '@renderer/lib/cn';
import { useAppStore } from '@renderer/store/useAppStore';

interface ChatSidebarProps {
  sessions: ChatSessionSummary[];
  search: string;
  onSearchChange: (value: string) => void;
  onNewChat: () => void;
  onTogglePin: (session: ChatSessionSummary) => void;
  onDeleteSession: (sessionId: string) => void;
}

export function ChatSidebar({
  sessions,
  search,
  onSearchChange,
  onNewChat,
  onTogglePin,
  onDeleteSession
}: ChatSidebarProps) {
  const activeChatSessionId = useAppStore((s) => s.activeChatSessionId);
  const setActiveChatSessionId = useAppStore((s) => s.setActiveChatSessionId);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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
        {sessions.length === 0 ? (
          <p className="px-2 py-4 text-center text-[11px] text-[var(--text-muted)]">
            {search.trim() ? 'No matching chats' : 'No chat sessions yet'}
          </p>
        ) : (
          sessions.map((session) => {
            const isActive = session.id === activeChatSessionId;
            return (
              <div
                key={session.id}
                onClick={() => setActiveChatSessionId(session.id)}
                className={cn(
                  'group flex cursor-pointer items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors',
                  isActive
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    {session.pinned && (
                      <Pin className="h-2.5 w-2.5 shrink-0 fill-current opacity-80" />
                    )}
                    <span className="truncate font-medium">{session.title}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                    {session.modelId ?? 'No model'} · {session.messageCount} msg
                    {session.messageCount === 1 ? '' : 's'}
                  </div>
                </div>

                <div
                  className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
                  onClick={(e) => e.stopPropagation()}
                >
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
                    title={confirmDeleteId === session.id ? 'Click again to delete' : 'Delete chat'}
                    className={cn(
                      'rounded p-1 hover:bg-red-500/15 hover:text-red-400',
                      confirmDeleteId === session.id && 'bg-red-500/20 text-red-400'
                    )}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
