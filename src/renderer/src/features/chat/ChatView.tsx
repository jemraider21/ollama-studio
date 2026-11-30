import { mutedFor, useChatCapabilities } from './chatCapabilities';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Pencil,
  Plug,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Wrench,
  X,
  XCircle
} from 'lucide-react';
import type {
  ChatAttachment,
  ChatMessage,
  ChatSession,
  ChatToolCallRecord
} from '@shared/types/chat';
import { cn } from '@renderer/lib/cn';
import { formatBytes } from '@renderer/lib/format';
import { useAppStore } from '@renderer/store/useAppStore';
import { MarkdownContent } from './MarkdownContent';

interface ChatViewProps {
  session: ChatSession | null;
  childBranches: Array<{ id: string; title: string }>;
  onRenameSession: (sessionId: string, newTitle: string) => Promise<void>;
  onSelectSession: (sessionId: string) => void;
  onSendMessage: (input: {
    content: string;
    attachments: ChatAttachment[];
    editMessageId?: string;
    regenerateFromMessageId?: string;
  }) => Promise<void>;
  onStopStream: () => void;
  onBranchFromMessage: (messageId: string) => Promise<void>;
}

const STARTER_PROMPTS = [
  'Explain how Ollama quantizations (Q4_K_M vs Q8_0) impact speed and accuracy.',
  'Write a clean TypeScript utility to parse streaming NDJSON chunks safely.',
  'Compare local agent harnesses like OpenCode and Hermes for coding workflows.'
];

const MAX_TEXT_FILE_BYTES = 500 * 1024;
const MAX_IMAGE_FILE_BYTES = 10 * 1024 * 1024;

function readFileAsAttachment(file: File): Promise<ChatAttachment> {
  return new Promise((resolve, reject) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const isImage = file.type.startsWith('image/');

    if (isImage) {
      if (file.size > MAX_IMAGE_FILE_BYTES) {
        reject(new Error(`Image "${file.name}" exceeds 10 MB limit.`));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result ?? '');
        const commaIdx = result.indexOf(',');
        const dataBase64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
        resolve({
          id,
          kind: 'image',
          name: file.name,
          mimeType: file.type || 'image/png',
          sizeBytes: file.size,
          dataBase64
        });
      };
      reader.onerror = () => reject(new Error(`Failed to read image "${file.name}"`));
      reader.readAsDataURL(file);
      return;
    }

    if (file.size > MAX_TEXT_FILE_BYTES) {
      reject(new Error(`File "${file.name}" exceeds 500 KB text attachment limit.`));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        id,
        kind: 'text',
        name: file.name,
        mimeType: file.type || 'text/plain',
        sizeBytes: file.size,
        textContent: String(reader.result ?? '')
      });
    };
    reader.onerror = () => reject(new Error(`Failed to read file "${file.name}"`));
    reader.readAsText(file);
  });
}

function ThinkingBlock({
  thinking,
  isStreaming,
  defaultExpanded
}: {
  thinking: string;
  isStreaming: boolean;
  defaultExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(isStreaming || defaultExpanded);

  useEffect(() => {
    if (isStreaming) setExpanded(true);
  }, [isStreaming]);

  const wordCount = thinking.trim().split(/\s+/).filter(Boolean).length;

  return (
    <div className="mb-2.5 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
      >
        <span className="flex items-center gap-1.5 font-medium">
          <Brain
            className={cn(
              'h-3.5 w-3.5 text-[var(--accent)]',
              isStreaming && 'animate-pulse'
            )}
          />
          {isStreaming ? 'Thinking...' : `Thought process (${wordCount} words)`}
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        )}
      </button>
      {expanded && (
        <div className="max-h-64 overflow-y-auto border-t border-[var(--border-subtle)] px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
          {thinking}
        </div>
      )}
    </div>
  );
}

function ToolCallCard({ call }: { call: ChatToolCallRecord }) {
  const [expanded, setExpanded] = useState(call.status === 'pending-approval');
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    if (call.status === 'pending-approval') setExpanded(true);
  }, [call.status]);

  const handleApproval = async (approved: boolean) => {
    setResolving(true);
    try {
      await window.ollamaStudio.resolveToolApproval(call.id, approved);
    } finally {
      setResolving(false);
    }
  };

  let prettyArgs = call.argumentsJson;
  try {
    prettyArgs = JSON.stringify(JSON.parse(call.argumentsJson), null, 2);
  } catch {
    // Keep raw JSON string
  }

  return (
    <div
      className={cn(
        'mb-2 overflow-hidden rounded-lg border text-xs',
        call.status === 'pending-approval'
          ? 'border-[var(--warning)]/60 bg-[var(--warning)]/10'
          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70'
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px]"
        >
          {call.status === 'running' && (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
          )}
          {call.status === 'pending-approval' && (
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[var(--warning)]" />
          )}
          {call.status === 'completed' && (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--success)]" />
          )}
          {(call.status === 'error' || call.status === 'denied') && (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
          )}
          <Wrench className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
          <span className="truncate font-mono font-semibold text-[var(--text-primary)]">
            {call.toolName}
          </span>
          <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
            {call.serverName}
          </span>
          {call.durationMs !== undefined && (
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              {call.durationMs}ms
            </span>
          )}
          {call.status === 'pending-approval' && (
            <span className="font-medium text-[var(--warning)]">Approval required</span>
          )}
        </button>

        <div className="flex items-center gap-1.5">
          {call.status === 'pending-approval' && (
            <>
              <button
                type="button"
                disabled={resolving}
                onClick={() => void handleApproval(false)}
                className="rounded border border-[var(--danger)]/40 bg-[var(--bg-panel)] px-2 py-0.5 text-[11px] font-medium text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:opacity-50"
              >
                Deny
              </button>
              <button
                type="button"
                disabled={resolving}
                onClick={() => void handleApproval(true)}
                className="rounded bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                Approve & Run
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-app)]/70 px-3 py-2 font-mono text-[11px]">
          <div>
            <div className="mb-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              Arguments
            </div>
            <pre className="max-h-36 overflow-auto whitespace-pre-wrap text-[var(--text-secondary)]">
              {prettyArgs}
            </pre>
          </div>
          {call.resultText && (
            <div>
              <div className="mb-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Tool Output
              </div>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-[var(--text-primary)]">
                {call.resultText}
              </pre>
            </div>
          )}
          {call.error && (
            <div className="text-[var(--danger)]">
              <strong>Error:</strong> {call.error}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ChatView({
  session,
  childBranches,
  onRenameSession,
  onSelectSession,
  onSendMessage,
  onStopStream,
  onBranchFromMessage
}: ChatViewProps) {
  const selectedModel = useAppStore((s) => s.selectedModel);
  const activeChatStream = useAppStore((s) => s.activeChatStream);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setSettingsSubTab = useAppStore((s) => s.setSettingsSubTab);
  const chatSettings = useAppStore((s) => s.appSettings.chat);
  const sessionId = useAppStore(s => s.activeChatSessionId);
  const muted = useChatCapabilities(s => mutedFor(s, sessionId));
  const toggle = useChatCapabilities(s => s.toggle);

  const { data: mcpServers = [] } = useQuery({
    queryKey: ['mcp-servers'],
    queryFn: () => window.ollamaStudio.listMcpServers()
  });
  const { data: agentSkills = [] } = useQuery({
    queryKey: ['agent-skills'],
    queryFn: () => window.ollamaStudio.listSkills()
  });

  const enabledMcpServers = mcpServers.filter((srv) => srv.enabled);
  const enabledAgentSkills = agentSkills.filter((sk) => sk.enabled);

  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEditingTitle(false);
    setTitleDraft(session?.title ?? '');
  }, [session?.id, session?.title]);

  const commitTitleRename = async () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (!session || !trimmed || trimmed === session.title) return;
    await onRenameSession(session.id, trimmed);
  };

  const isStreamingThisSession = Boolean(
    activeChatStream && session && activeChatStream.sessionId === session.id
  );

  // Auto-scroll smoothly as messages or live tokens stream
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [
    session?.id,
    session?.messages.length,
    activeChatStream?.content,
    activeChatStream?.thinking,
    activeChatStream?.toolCalls.length
  ]);

  const handleFiles = async (files: FileList | File[]) => {
    setAttachError(null);
    const list = Array.from(files);
    const added: ChatAttachment[] = [];
    for (const file of list) {
      try {
        const att = await readFileAsAttachment(file);
        added.push(att);
      } catch (err) {
        setAttachError(err instanceof Error ? err.message : 'Attachment error');
      }
    }
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedModel || isStreamingThisSession) return;
    const text = draft.trim();
    if (!text && attachments.length === 0) return;

    const currentAttachments = attachments;
    setDraft('');
    setAttachments([]);
    setAttachError(null);

    await onSendMessage({
      content: text,
      attachments: currentAttachments
    });
  };

  const handleSaveEdit = async (msg: ChatMessage) => {
    const nextText = editDraft.trim();
    if (!nextText || !selectedModel || isStreamingThisSession) return;
    setEditingMsgId(null);
    await onSendMessage({
      content: nextText,
      attachments: msg.attachments,
      editMessageId: msg.id
    });
  };

  const handleRegenerate = async (assistantIndex: number) => {
    if (!session || !selectedModel || isStreamingThisSession) return;
    for (let i = assistantIndex - 1; i >= 0; i -= 1) {
      const candidate = session.messages[i];
      if (candidate.role === 'user') {
        await onSendMessage({
          content: candidate.content,
          attachments: candidate.attachments,
          regenerateFromMessageId: candidate.id
        });
        return;
      }
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await window.ollamaStudio.writeClipboardText(text);
    } catch {
      setAttachError('Could not copy the message to the clipboard.');
      return;
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  };

  const messages = session?.messages ?? [];

  return (
    <div
      className={cn(
        'relative flex h-full flex-col',
        isDragging && 'ring-2 ring-inset ring-[var(--accent)]'
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files.length > 0) {
          void handleFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Session Title & Branch Lineage Bar */}
      {session && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)]/60 px-5 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {editingTitle ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void commitTitleRename();
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setEditingTitle(false);
                      setTitleDraft(session.title);
                    }
                  }}
                  onBlur={() => void commitTitleRename()}
                  autoFocus
                  className="w-64 rounded border border-[var(--accent)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)] focus:outline-none"
                />
                <button
                  type="submit"
                  onMouseDown={(e) => e.preventDefault()}
                  className="rounded p-1 text-[var(--success)] hover:bg-[var(--bg-hover)]"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(session.title);
                  setEditingTitle(true);
                }}
                title="Click to rename chat"
                className="group/title flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-left hover:bg-[var(--bg-hover)]"
              >
                <span className="max-w-sm truncate text-xs font-semibold text-[var(--text-primary)]">
                  {session.title}
                </span>
                <Pencil className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-0 transition-opacity group-hover/title:opacity-100" />
              </button>
            )}

            {session.parentSessionId && (
              <button
                type="button"
                onClick={() => onSelectSession(session.parentSessionId!)}
                title="Jump to parent chat"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:underline"
              >
                <GitBranch className="h-3 w-3" />
                Branched from {session.parentSessionTitle ?? 'Parent chat'}
              </button>
            )}

            {!session.parentSessionId && session.branchFromMessageId && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                <GitBranch className="h-3 w-3" />
                Branched chat (parent deleted)
              </span>
            )}
          </div>

          {childBranches.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <GitBranch className="h-3 w-3" />
                Branches:
              </span>
              {childBranches.slice(0, 3).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onSelectSession(b.id)}
                  className="max-w-36 truncate rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                >
                  {b.title}
                </button>
              ))}
              {childBranches.length > 3 && (
                <span>+{childBranches.length - 3}</span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Scrollable Conversation Area */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <div className="mx-auto max-w-3xl space-y-4">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-sm font-bold text-[var(--accent)]">
                OS
              </div>
              <h1 className="mt-3 text-base font-semibold text-[var(--text-primary)]">
                Chat Playground
              </h1>
              <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
                {selectedModel ? (
                  <>
                    Chatting with{' '}
                    <span className="font-mono font-medium text-[var(--text-primary)]">
                      {selectedModel.displayName}
                    </span>{' '}
                    ({selectedModel.providerName}). Switch models anytime from the top
                    bar.
                  </>
                ) : (
                  <>
                    Select an installed Ollama model or Cloud AI model from the top bar to
                    start chatting.
                  </>
                )}
              </p>

              {!selectedModel && (
                <button
                  type="button"
                  onClick={() => setActiveTab('discover')}
                  className="mt-3 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
                >
                  Discover & Pull Models
                </button>
              )}

              {selectedModel && (
                <div className="mt-6 grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-3">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => setDraft(prompt)}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3 text-left text-xs leading-relaxed text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isLiveStreamingMsg =
                activeChatStream?.messageId === msg.id &&
                activeChatStream.sessionId === msg.sessionId;
              const displayContent = isLiveStreamingMsg
                ? activeChatStream.content
                : msg.content;
              const displayThinking = isLiveStreamingMsg
                ? activeChatStream.thinking
                : msg.thinking;
              const displayToolCalls = isLiveStreamingMsg
                ? activeChatStream.toolCalls
                : (msg.toolCalls ?? []);

              const isUser = msg.role === 'user';

              return (
                <div
                  key={msg.id}
                  className={cn(
                    'group rounded-xl border p-4',
                    isUser
                      ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]/70'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-panel)]'
                  )}
                >
                  {/* Message Header */}
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[11px] font-semibold">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 uppercase tracking-wider text-[10px]',
                          isUser
                            ? 'bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                            : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        )}
                      >
                        {isUser ? 'You' : msg.metrics?.modelId ?? selectedModel?.displayName ?? 'Assistant'}
                      </span>
                      {!isUser && msg.metrics?.providerName && (
                        <span className="font-normal text-[var(--text-muted)]">
                          {msg.metrics.providerName}
                        </span>
                      )}
                    </div>

                    {/* Message Actions */}
                    <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                      {isUser && !isStreamingThisSession && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMsgId(msg.id);
                            setEditDraft(msg.content);
                          }}
                          title="Edit & re-run from here"
                          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {!isUser && !isStreamingThisSession && (
                        <button
                          type="button"
                          onClick={() => void handleRegenerate(idx)}
                          title="Regenerate response"
                          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {!isStreamingThisSession && (
                        <button
                          type="button"
                          onClick={() => void onBranchFromMessage(msg.id)}
                          title="Branch conversation from here"
                          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <GitBranch className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, displayContent)}
                        title="Copy Markdown"
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {copiedId === msg.id ? (
                          <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Attachments */}
                  {msg.attachments.length > 0 && (
                    <div className="mb-2.5 flex flex-wrap gap-2">
                      {msg.attachments.map((att) =>
                        att.kind === 'image' && att.dataBase64 ? (
                          <div
                            key={att.id}
                            className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                          >
                            <img
                              src={`data:${att.mimeType};base64,${att.dataBase64}`}
                              alt={att.name}
                              className="max-h-40 max-w-56 object-contain"
                            />
                            <div className="px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                              {att.name}
                            </div>
                          </div>
                        ) : (
                          <div
                            key={att.id}
                            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] text-[var(--text-secondary)]"
                          >
                            <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />
                            <span className="font-mono">{att.name}</span>
                            <span className="text-[10px] text-[var(--text-muted)]">
                              ({formatBytes(att.sizeBytes)})
                            </span>
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {/* Inline Edit Mode for User Message */}
                  {editingMsgId === msg.id ? (
                    <div className="space-y-2">
                      <textarea
                        rows={3}
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        className="w-full rounded-lg border border-[var(--accent)] bg-[var(--bg-panel)] p-2 text-xs text-[var(--text-primary)] focus:outline-none"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingMsgId(null)}
                          className="rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(msg)}
                          className="rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white"
                        >
                          Save & Re-run
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Collapsible Thinking / Reasoning */}
                      {displayThinking && (
                        <ThinkingBlock
                          thinking={displayThinking}
                          isStreaming={isLiveStreamingMsg && !displayContent}
                          defaultExpanded={chatSettings.expandThinkingByDefault}
                        />
                      )}

                      {/* MCP Tool Call Cards & Inline Approvals */}
                      {displayToolCalls.length > 0 && (
                        <div className="mb-2.5">
                          {displayToolCalls.map((call) => (
                            <ToolCallCard key={call.id} call={call} />
                          ))}
                        </div>
                      )}

                      {/* Message Body */}
                      {isUser ? (
                        <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--text-primary)]">
                          {displayContent}
                        </div>
                      ) : displayContent ? (
                        <MarkdownContent content={displayContent} />
                      ) : isLiveStreamingMsg ? (
                        <span className="inline-block h-4 w-2 animate-pulse rounded-sm bg-[var(--accent)]" />
                      ) : null}
                    </>
                  )}

                  {/* Assistant Telemetry Footer */}
                  {!isUser &&
                    msg.metrics &&
                    !isLiveStreamingMsg &&
                    chatSettings.showMessageMetrics && (
                    <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[var(--border-subtle)] pt-2 font-mono text-[10px] text-[var(--text-muted)]">
                      {msg.metrics.tokensPerSec !== undefined && (
                        <span className="text-[var(--text-secondary)]">
                          {msg.metrics.tokensPerSec.toFixed(1)} tok/s
                        </span>
                      )}
                      {msg.metrics.ttftMs !== undefined && (
                        <span>TTFT {msg.metrics.ttftMs}ms</span>
                      )}
                      {msg.metrics.promptTokens !== undefined && (
                        <span>{msg.metrics.promptTokens} prompt tok</span>
                      )}
                      {msg.metrics.completionTokens !== undefined && (
                        <span>{msg.metrics.completionTokens} gen tok</span>
                      )}
                      {msg.metrics.totalDurationMs !== undefined && (
                        <span>{(msg.metrics.totalDurationMs / 1000).toFixed(2)}s</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Pinned Composer Bar */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-5 py-3">
        <div className="mx-auto max-w-3xl space-y-2">
          {attachError && (
            <div className="flex items-center justify-between rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-400">
              <span>{attachError}</span>
              <button type="button" onClick={() => setAttachError(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Staged Attachments Preview */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px]"
                >
                  {att.kind === 'image' ? (
                    <ImageIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />
                  )}
                  <span className="max-w-44 truncate font-mono text-[var(--text-primary)]">
                    {att.name}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">
                    {att.kind === 'text' && att.textContent
                      ? `~${Math.round(att.textContent.length / 4)} tok`
                      : formatBytes(att.sizeBytes)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    className="rounded p-0.5 text-[var(--text-muted)] hover:text-red-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* MCP Tools & Skills Quick-Toggle Strip */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              {enabledMcpServers.map((srv) => {
                const active = !muted.servers.includes(srv.id);
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => toggle(sessionId, 'servers', srv.id)}
                    title={
                      active
                        ? `MCP "${srv.name}" is active for this chat — click to mute`
                        : `MCP "${srv.name}" is muted for this chat — click to enable`
                    }
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                      active
                        ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] line-through opacity-70 hover:opacity-100'
                    )}
                  >
                    <Plug className="h-2.5 w-2.5" />
                    {srv.name}
                  </button>
                );
              })}

              {enabledAgentSkills.map((sk) => {
                const active = !muted.skills.includes(sk.id);
                return (
                  <button
                    key={sk.id}
                    type="button"
                    onClick={() => toggle(sessionId, 'skills', sk.id)}
                    title={
                      active
                        ? `Skill "${sk.name}" is active for this chat — click to mute`
                        : `Skill "${sk.name}" is muted for this chat — click to enable`
                    }
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                      active
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] line-through opacity-70 hover:opacity-100'
                    )}
                  >
                    <Sparkles className="h-2.5 w-2.5 text-[var(--accent)]" />
                    {sk.name}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('settings');
                  setSettingsSubTab('mcp');
                }}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Plug className="h-2.5 w-2.5" />
                MCP
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('settings');
                  setSettingsSubTab('skills');
                }}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Sparkles className="h-2.5 w-2.5" />
                Skills
              </button>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="flex items-end gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2 focus-within:border-[var(--accent)]"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.txt,.md,.json,.yaml,.yml,.ts,.tsx,.js,.jsx,.py,.rs,.go,.sh,.css,.html,.csv,.sql,.toml,.xml,.log"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void handleFiles(e.target.files);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach images (vision) or text/code files"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Paperclip className="h-4 w-4" />
            </button>

            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (chatSettings.enterToSend) {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit();
                  }
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={
                selectedModel
                  ? chatSettings.enterToSend
                    ? `Message ${selectedModel.displayName}... (Enter to send, Shift+Enter for newline, or drop files)`
                    : `Message ${selectedModel.displayName}... (Ctrl+Enter to send, Enter for newline, or drop files)`
                  : 'Select a model in the top bar first...'
              }
              disabled={!selectedModel}
              className="max-h-44 min-h-[38px] flex-1 resize-none bg-transparent py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-50"
            />

            {isStreamingThisSession ? (
              <button
                type="button"
                onClick={onStopStream}
                title="Stop generation"
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-red-500/90 px-3 text-xs font-medium text-white hover:bg-red-500"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!selectedModel || (!draft.trim() && attachments.length === 0)}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
