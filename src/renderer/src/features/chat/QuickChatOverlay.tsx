import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Send, Square, X, Zap } from 'lucide-react';
import type { InferenceModel } from '@shared/types/providers';
import type { RunningOllamaModel } from '@shared/types/ollama';
import { MarkdownContent } from './MarkdownContent';

interface QuickChatOverlayProps {
  standalone?: boolean;
  onClose?: () => void;
  onOpenInMainChat?: (sessionId: string) => void;
  allModels: InferenceModel[];
  runningModels: RunningOllamaModel[];
}

export function QuickChatOverlay({
  standalone = false,
  onClose,
  onOpenInMainChat,
  allModels,
  runningModels
}: QuickChatOverlayProps) {
  const [selectedModelKey, setSelectedModelKey] = useState<string>('');
  const [prompt, setPrompt] = useState('');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [activeStreamId, setActiveStreamId] = useState<string | null>(null);
  const [messages, setMessages] = useState<
    Array<{ id: string; role: 'user' | 'assistant'; content: string }>
  >([]);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // Pick currently loaded model first, otherwise first available model
  useEffect(() => {
    if (selectedModelKey && allModels.some((m) => `${m.providerId}::${m.id}` === selectedModelKey)) {
      return;
    }
    const loadedName = runningModels[0]?.name;
    const loadedMatch = loadedName
      ? allModels.find((m) => m.providerType === 'ollama-host' && m.id === loadedName)
      : undefined;
    const target = loadedMatch ?? allModels[0];
    if (target) {
      setSelectedModelKey(`${target.providerId}::${target.id}`);
    }
  }, [allModels, runningModels, selectedModelKey]);

  useEffect(() => {
    setTimeout(() => inputRef.current?.focus(), 20);
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages]);

  // Listen to chat stream events for our active quick-chat stream
  useEffect(() => {
    const unsubscribe = window.ollamaStudio.onChatStreamEvent((ev) => {
      if (!activeStreamId || ev.streamId !== activeStreamId) return;
      if (ev.type === 'delta' && ev.delta) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === ev.messageId ? { ...m, content: m.content + ev.delta } : m
          )
        );
      } else if (ev.type === 'error') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === ev.messageId
              ? { ...m, content: m.content || `_Error: ${ev.error ?? 'Stream failed'}_` }
              : m
          )
        );
        setActiveStreamId(null);
      } else if (ev.type === 'done' || ev.type === 'aborted') {
        setActiveStreamId(null);
      }
    });
    return unsubscribe;
  }, [activeStreamId]);

  const activeModel = allModels.find((m) => `${m.providerId}::${m.id}` === selectedModelKey);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = prompt.trim();
    if (!text || !activeModel || activeStreamId) return;

    setPrompt('');
    let targetSessionId = sessionId;
    if (!targetSessionId) {
      const created = await window.ollamaStudio.createChatSession({
        title: `Quick Chat: ${text.slice(0, 36)}`,
        providerId: activeModel.providerId,
        modelId: activeModel.id
      });
      targetSessionId = created.id;
      setSessionId(created.id);
    }

    const res = await window.ollamaStudio.sendChatMessage({
      sessionId: targetSessionId,
      content: text,
      attachments: [],
      providerId: activeModel.providerId,
      modelId: activeModel.id,
      hostId: activeModel.hostId
    });

    setMessages((prev) => [
      ...prev,
      { id: res.userMessageId, role: 'user', content: text },
      { id: res.assistantMessageId, role: 'assistant', content: '' }
    ]);
    setActiveStreamId(res.streamId);
  };

  const handleStop = () => {
    if (activeStreamId) {
      void window.ollamaStudio.stopChatStream(activeStreamId);
    }
  };

  const lastAssistantText = [...messages].reverse().find((m) => m.role === 'assistant')?.content;

  const content = (
    <div
      className={
        standalone
          ? 'flex h-screen w-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]'
          : 'flex h-[520px] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-2xl'
      }
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !standalone && onClose) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Zap className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <span className="text-xs font-semibold text-[var(--text-primary)]">Quick Chat</span>
          <select
            value={selectedModelKey}
            onChange={(e) => setSelectedModelKey(e.target.value)}
            className="max-w-64 truncate rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            {allModels.length === 0 && <option value="">No models available</option>}
            {allModels.map((m) => (
              <option key={`${m.providerId}::${m.id}`} value={`${m.providerId}::${m.id}`}>
                {runningModels.some((r) => r.name === m.id) ? '● ' : ''}
                {m.displayName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          {lastAssistantText && (
            <button
              type="button"
              onClick={() => {
                void window.ollamaStudio.writeClipboardText(lastAssistantText);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              title="Copy latest reply"
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              Copy
            </button>
          )}
          {sessionId && onOpenInMainChat && (
            <button
              type="button"
              onClick={() => onOpenInMainChat(sessionId)}
              title="Continue this conversation in Chat Playground"
              className="inline-flex items-center gap-1 rounded bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:opacity-90"
            >
              <ExternalLink className="h-3 w-3" />
              Open in Chat
            </button>
          )}
          {!standalone && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-[var(--text-muted)]">
            <Zap className="mb-2 h-6 w-6 text-[var(--accent)] opacity-80" />
            <div className="font-medium text-[var(--text-primary)]">
              Instant local prompt using your loaded model
            </div>
            <p className="mt-1 max-w-sm text-[11px]">
              Ask a quick question, paste an error snippet, or run a web lookup — conversations are
              saved to your Chat history automatically.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={
                msg.role === 'user'
                  ? 'ml-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]'
                  : 'mr-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2 text-xs'
              }
            >
              {msg.role === 'user' ? (
                <div className="whitespace-pre-wrap">{msg.content}</div>
              ) : msg.content ? (
                <MarkdownContent content={msg.content} />
              ) : (
                <span className="inline-block h-3.5 w-2 animate-pulse rounded-sm bg-[var(--accent)]" />
              )}
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => void handleSend(e)}
        className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2.5"
      >
        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={!activeModel}
          placeholder={
            activeModel
              ? `Ask ${activeModel.displayName} anything... (Enter to send)`
              : 'No model available — start Ollama or select a provider'
          }
          className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
        />
        {activeStreamId ? (
          <button
            type="button"
            onClick={handleStop}
            className="inline-flex items-center gap-1 rounded-lg bg-red-500/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500"
          >
            <Square className="h-3 w-3 fill-current" />
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={!activeModel || !prompt.trim()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        )}
      </form>
    </div>
  );

  if (standalone) return content;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl">
        {content}
      </div>
    </div>
  );
}
