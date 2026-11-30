import { randomUUID } from 'crypto';
import {
  DEFAULT_CHAT_PARAMS,
  type ChatAttachment,
  type ChatInferenceParams,
  type ChatMessage,
  type ChatMessageMetrics,
  type ChatStreamEvent,
  type SendChatMessageInput
} from '@shared/types/chat';
import type { ProviderConfig } from '@shared/types/providers';
import { deriveSessionTitle, type ChatStore } from '../db/chatStore';
import {
  DEFAULT_OLLAMA_HOST,
  normalizeHostUrl,
  resolveEffectiveOllamaContextLength
} from '../ollama/client';
import type { ActivityLogger } from '../server/activityLogger';
import type { ConfigStore } from '../storage/configStore';
import { ThinkTagSplitter } from './thinkingParser';

type StreamListener = (event: ChatStreamEvent) => void;

interface NormalizedTurn {
  role: 'system' | 'user' | 'assistant';
  text: string;
  images: Array<{ mimeType: string; dataBase64: string }>;
}

function buildTextWithAttachments(content: string, attachments: ChatAttachment[]): string {
  const textFiles = attachments.filter((a) => a.kind === 'text' && a.textContent);
  if (textFiles.length === 0) return content;

  const blocks = textFiles.map(
    (file) => `<attachment name="${file.name}">\n${file.textContent}\n</attachment>`
  );
  return content.trim() ? `${content}\n\n${blocks.join('\n\n')}` : blocks.join('\n\n');
}

function buildConversationTurns(
  systemPrompt: string,
  messages: ChatMessage[]
): NormalizedTurn[] {
  const turns: NormalizedTurn[] = [];
  if (systemPrompt.trim()) {
    turns.push({ role: 'system', text: systemPrompt.trim(), images: [] });
  }
  for (const msg of messages) {
    const images = msg.attachments
      .filter((a): a is ChatAttachment & { dataBase64: string } =>
        a.kind === 'image' && Boolean(a.dataBase64)
      )
      .map((a) => ({ mimeType: a.mimeType || 'image/png', dataBase64: a.dataBase64 }));

    turns.push({
      role: msg.role,
      text: buildTextWithAttachments(msg.content, msg.attachments),
      images
    });
  }
  return turns;
}

interface StreamExecutionCallbacks {
  onDelta: (text: string) => void;
  onThinking: (text: string) => void;
  onUsage: (usage: {
    promptTokens?: number;
    completionTokens?: number;
    tokensPerSec?: number;
    loadDurationMs?: number;
    promptEvalDurationMs?: number;
    evalDurationMs?: number;
  }) => void;
  onRequestLog?: (info: { endpoint: string; payload: unknown }) => void;
}

async function consumeNdjson(
  response: Response,
  onJson: (obj: Record<string, unknown>) => void
): Promise<void> {
  if (!response.body) throw new Error('Response had no stream body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf('\n');
    while (nl !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) onJson(JSON.parse(line) as Record<string, unknown>);
      nl = buffer.indexOf('\n');
    }
  }
  const trailing = buffer.trim();
  if (trailing) onJson(JSON.parse(trailing) as Record<string, unknown>);
}

async function consumeSse(
  response: Response,
  onData: (data: string) => void
): Promise<void> {
  if (!response.body) throw new Error('Response had no stream body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let nl = buffer.indexOf('\n');
    while (nl !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        if (data && data !== '[DONE]') {
          onData(data);
        }
      }
      nl = buffer.indexOf('\n');
    }
  }
}

async function streamOllamaChat(
  hostUrl: string,
  headers: Record<string, string> | undefined,
  modelId: string,
  turns: NormalizedTurn[],
  params: ChatInferenceParams,
  signal: AbortSignal,
  cb: StreamExecutionCallbacks
): Promise<void> {
  const options: Record<string, unknown> = {
    temperature: params.temperature,
    top_p: params.topP,
    top_k: params.topK,
    num_ctx: params.numCtx,
    repeat_penalty: params.repeatPenalty
  };
  if (params.maxTokens !== null && params.maxTokens > 0) {
    options.num_predict = params.maxTokens;
  }
  if (params.seed !== null) {
    options.seed = params.seed;
  }

  const body: Record<string, unknown> = {
    model: modelId,
    stream: true,
    keep_alive: params.keepAlive || '5m',
    options,
    messages: turns.map((turn) => ({
      role: turn.role,
      content: turn.text,
      ...(turn.images.length > 0
        ? { images: turn.images.map((img) => img.dataBase64) }
        : {})
    }))
  };
  if (params.jsonMode) {
    body.format = 'json';
  }

  const endpoint = `${normalizeHostUrl(hostUrl)}/api/chat`;
  cb.onRequestLog?.({
    endpoint,
    payload: {
      ...body,
      messages: turns.map((turn) => ({
        role: turn.role,
        content: turn.text,
        ...(turn.images.length > 0
          ? { images: turn.images.map((img) => `<${img.mimeType} base64>`) }
          : {})
      }))
    }
  });

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Ollama chat error (HTTP ${response.status}): ${errText || response.statusText}`);
  }

  const splitter = new ThinkTagSplitter();
  await consumeNdjson(response, (chunk) => {
    if (typeof chunk.error === 'string') {
      throw new Error(chunk.error);
    }

    const message = chunk.message as { content?: string; thinking?: string } | undefined;
    if (message?.thinking) {
      cb.onThinking(message.thinking);
    }
    if (message?.content) {
      const split = splitter.push(message.content);
      if (split.thinkingDelta) cb.onThinking(split.thinkingDelta);
      if (split.contentDelta) cb.onDelta(split.contentDelta);
    }

    if (chunk.done === true) {
      const flushed = splitter.flush();
      if (flushed.thinkingDelta) cb.onThinking(flushed.thinkingDelta);
      if (flushed.contentDelta) cb.onDelta(flushed.contentDelta);

      const promptTokens =
        typeof chunk.prompt_eval_count === 'number' ? chunk.prompt_eval_count : undefined;
      const completionTokens =
        typeof chunk.eval_count === 'number' ? chunk.eval_count : undefined;
      const loadDurationNs =
        typeof chunk.load_duration === 'number' ? chunk.load_duration : undefined;
      const promptEvalDurationNs =
        typeof chunk.prompt_eval_duration === 'number'
          ? chunk.prompt_eval_duration
          : undefined;
      const evalDurationNs =
        typeof chunk.eval_duration === 'number' ? chunk.eval_duration : undefined;
      const tokensPerSec =
        completionTokens && evalDurationNs && evalDurationNs > 0
          ? completionTokens / (evalDurationNs / 1e9)
          : undefined;

      cb.onUsage({
        promptTokens,
        completionTokens,
        tokensPerSec,
        loadDurationMs:
          loadDurationNs !== undefined ? Math.round(loadDurationNs / 1e6) : undefined,
        promptEvalDurationMs:
          promptEvalDurationNs !== undefined
            ? Math.round(promptEvalDurationNs / 1e6)
            : undefined,
        evalDurationMs:
          evalDurationNs !== undefined ? Math.round(evalDurationNs / 1e6) : undefined
      });
    }
  });
}

async function streamOpenAiCompatibleChat(
  provider: ProviderConfig,
  apiKey: string | null,
  modelId: string,
  turns: NormalizedTurn[],
  params: ChatInferenceParams,
  signal: AbortSignal,
  cb: StreamExecutionCallbacks
): Promise<void> {
  const baseUrl = (provider.baseUrl ?? '').replace(/\/+$/, '');
  if (!baseUrl) throw new Error(`Provider "${provider.name}" has no base URL configured`);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const body: Record<string, unknown> = {
    model: modelId,
    stream: true,
    stream_options: { include_usage: true },
    temperature: params.temperature,
    top_p: params.topP,
    messages: turns.map((turn) => {
      if (turn.images.length === 0) {
        return { role: turn.role, content: turn.text };
      }
      return {
        role: turn.role,
        content: [
          ...(turn.text ? [{ type: 'text', text: turn.text }] : []),
          ...turn.images.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` }
          }))
        ]
      };
    })
  };

  if (params.maxTokens !== null && params.maxTokens > 0) {
    body.max_tokens = params.maxTokens;
  }
  if (params.seed !== null) {
    body.seed = params.seed;
  }
  if (params.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const endpoint = `${baseUrl}/chat/completions`;
  cb.onRequestLog?.({ endpoint, payload: body });

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`${provider.name} error (HTTP ${response.status}): ${errText || response.statusText}`);
  }

  const splitter = new ThinkTagSplitter();
  await consumeSse(response, (raw) => {
    const parsed = JSON.parse(raw) as {
      choices?: Array<{
        delta?: {
          content?: string;
          reasoning_content?: string;
          reasoning?: string;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const delta = parsed.choices?.[0]?.delta;
    const reasoning = delta?.reasoning_content ?? delta?.reasoning;
    if (reasoning) cb.onThinking(reasoning);
    if (delta?.content) {
      const split = splitter.push(delta.content);
      if (split.thinkingDelta) cb.onThinking(split.thinkingDelta);
      if (split.contentDelta) cb.onDelta(split.contentDelta);
    }

    if (parsed.usage) {
      cb.onUsage({
        promptTokens: parsed.usage.prompt_tokens,
        completionTokens: parsed.usage.completion_tokens
      });
    }
  });

  const flushed = splitter.flush();
  if (flushed.thinkingDelta) cb.onThinking(flushed.thinkingDelta);
  if (flushed.contentDelta) cb.onDelta(flushed.contentDelta);
}

async function streamAnthropicChat(
  provider: ProviderConfig,
  apiKey: string | null,
  modelId: string,
  turns: NormalizedTurn[],
  params: ChatInferenceParams,
  signal: AbortSignal,
  cb: StreamExecutionCallbacks
): Promise<void> {
  if (!apiKey) throw new Error('Anthropic API key is not configured');
  const baseUrl = (provider.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/+$/, '');

  const systemTurn = turns.find((t) => t.role === 'system');
  const nonSystem = turns.filter((t) => t.role !== 'system');

  const body: Record<string, unknown> = {
    model: modelId,
    stream: true,
    max_tokens: params.maxTokens && params.maxTokens > 0 ? params.maxTokens : 4096,
    temperature: params.temperature,
    top_p: params.topP,
    top_k: params.topK,
    ...(systemTurn ? { system: systemTurn.text } : {}),
    messages: nonSystem.map((turn) => ({
      role: turn.role,
      content:
        turn.images.length === 0
          ? turn.text
          : [
              ...turn.images.map((img) => ({
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: img.mimeType,
                  data: img.dataBase64
                }
              })),
              ...(turn.text ? [{ type: 'text', text: turn.text }] : [])
            ]
    }))
  };

  const endpoint = `${baseUrl}/messages`;
  cb.onRequestLog?.({ endpoint, payload: body });

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Anthropic error (HTTP ${response.status}): ${errText || response.statusText}`);
  }

  let promptTokens: number | undefined;
  let completionTokens: number | undefined;

  await consumeSse(response, (raw) => {
    const parsed = JSON.parse(raw) as {
      type?: string;
      delta?: { type?: string; text?: string; thinking?: string };
      message?: { usage?: { input_tokens?: number } };
      usage?: { output_tokens?: number };
    };

    if (parsed.type === 'message_start' && parsed.message?.usage?.input_tokens) {
      promptTokens = parsed.message.usage.input_tokens;
    } else if (parsed.type === 'content_block_delta') {
      if (parsed.delta?.type === 'thinking_delta' && parsed.delta.thinking) {
        cb.onThinking(parsed.delta.thinking);
      } else if (parsed.delta?.type === 'text_delta' && parsed.delta.text) {
        cb.onDelta(parsed.delta.text);
      }
    } else if (parsed.type === 'message_delta' && parsed.usage?.output_tokens) {
      completionTokens = parsed.usage.output_tokens;
      cb.onUsage({ promptTokens, completionTokens });
    }
  });
}

async function streamGeminiChat(
  provider: ProviderConfig,
  apiKey: string | null,
  modelId: string,
  turns: NormalizedTurn[],
  params: ChatInferenceParams,
  signal: AbortSignal,
  cb: StreamExecutionCallbacks
): Promise<void> {
  if (!apiKey) throw new Error('Google Gemini API key is not configured');
  const baseUrl = (
    provider.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta'
  ).replace(/\/+$/, '');

  const systemTurn = turns.find((t) => t.role === 'system');
  const nonSystem = turns.filter((t) => t.role !== 'system');

  const generationConfig: Record<string, unknown> = {
    temperature: params.temperature,
    topP: params.topP,
    topK: params.topK
  };
  if (params.maxTokens !== null && params.maxTokens > 0) {
    generationConfig.maxOutputTokens = params.maxTokens;
  }
  if (params.jsonMode) {
    generationConfig.responseMimeType = 'application/json';
  }

  const body: Record<string, unknown> = {
    ...(systemTurn ? { systemInstruction: { parts: [{ text: systemTurn.text }] } } : {}),
    generationConfig,
    contents: nonSystem.map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [
        ...turn.images.map((img) => ({
          inlineData: { mimeType: img.mimeType, data: img.dataBase64 }
        })),
        ...(turn.text ? [{ text: turn.text }] : [])
      ]
    }))
  };

  const url = `${baseUrl}/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
  cb.onRequestLog?.({
    endpoint: `${baseUrl}/models/${modelId}:streamGenerateContent`,
    payload: body
  });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini error (HTTP ${response.status}): ${errText || response.statusText}`);
  }

  await consumeSse(response, (raw) => {
    const parsed = JSON.parse(raw) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string; thought?: boolean }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
    };

    const parts = parsed.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      if (!part.text) continue;
      if (part.thought) {
        cb.onThinking(part.text);
      } else {
        cb.onDelta(part.text);
      }
    }

    if (parsed.usageMetadata) {
      cb.onUsage({
        promptTokens: parsed.usageMetadata.promptTokenCount,
        completionTokens: parsed.usageMetadata.candidatesTokenCount
      });
    }
  });
}

export class ChatStreamManager {
  private readonly controllers = new Map<string, AbortController>();
  private readonly listeners = new Set<StreamListener>();

  constructor(
    private readonly chatStore: ChatStore,
    private readonly configStore: ConfigStore,
    private readonly activityLogger?: ActivityLogger
  ) {}

  subscribe(listener: StreamListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  stopStream(streamId: string): void {
    const controller = this.controllers.get(streamId);
    if (controller) {
      controller.abort();
    }
  }

  async sendMessage(
    input: SendChatMessageInput
  ): Promise<{ streamId: string; userMessageId: string; assistantMessageId: string }> {
    const session = this.chatStore.getSession(input.sessionId);
    if (!session) {
      throw new Error(`Chat session "${input.sessionId}" not found`);
    }

    // Handle Edit & Re-run, Regenerate, or normal new user message
    let userMessageId: string;
    if (input.editMessageId) {
      this.chatStore.updateMessage(input.editMessageId, {
        content: input.content,
        attachments: input.attachments ?? []
      });
      this.chatStore.truncateFromMessage(session.id, input.editMessageId, false);
      userMessageId = input.editMessageId;
    } else if (input.regenerateFromMessageId) {
      this.chatStore.truncateFromMessage(session.id, input.regenerateFromMessageId, false);
      userMessageId = input.regenerateFromMessageId;
    } else {
      const userMsg = this.chatStore.addMessage(session.id, {
        role: 'user',
        content: input.content,
        attachments: input.attachments ?? []
      });
      userMessageId = userMsg.id;

      // Auto-title brand new chats from the first user prompt
      if (session.messages.length === 0 && session.title === 'New Chat') {
        this.chatStore.updateSession(session.id, {
          title: deriveSessionTitle(input.content)
        });
      }
    }

    // Persist active provider/model on the session
    this.chatStore.updateSession(session.id, {
      providerId: input.providerId,
      modelId: input.modelId
    });

    const refreshedSession = this.chatStore.getSession(session.id)!;
    const turns = buildConversationTurns(
      refreshedSession.systemPrompt,
      refreshedSession.messages
    );

    const assistantMessage = this.chatStore.addMessage(session.id, {
      role: 'assistant',
      content: ''
    });

    const streamId = randomUUID();
    const controller = new AbortController();
    this.controllers.set(streamId, controller);

    const startedMs = performance.now();
    let firstTokenMs: number | null = null;
    let accumulatedContent = '';
    let accumulatedThinking = '';
    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    let providerTokensPerSec: number | undefined;
    let loadDurationMs: number | undefined;
    let promptEvalDurationMs: number | undefined;
    let evalDurationMs: number | undefined;

    const providerLabel = this.resolveProviderName(input.providerId, input.hostId);

    this.emit({
      streamId,
      sessionId: session.id,
      messageId: assistantMessage.id,
      type: 'start'
    });

    const runStream = async (): Promise<void> => {
      const callbacks: StreamExecutionCallbacks = {
        onDelta: (delta) => {
          if (firstTokenMs === null) {
            firstTokenMs = performance.now() - startedMs;
          }
          accumulatedContent += delta;
          this.emit({
            streamId,
            sessionId: session.id,
            messageId: assistantMessage.id,
            type: 'delta',
            delta
          });
        },
        onThinking: (thinkingDelta) => {
          if (firstTokenMs === null) {
            firstTokenMs = performance.now() - startedMs;
          }
          accumulatedThinking += thinkingDelta;
          this.emit({
            streamId,
            sessionId: session.id,
            messageId: assistantMessage.id,
            type: 'thinking',
            thinkingDelta
          });
        },
        onUsage: (usage) => {
          if (usage.promptTokens !== undefined) promptTokens = usage.promptTokens;
          if (usage.completionTokens !== undefined) completionTokens = usage.completionTokens;
          if (usage.tokensPerSec !== undefined) providerTokensPerSec = usage.tokensPerSec;
          if (usage.loadDurationMs !== undefined) loadDurationMs = usage.loadDurationMs;
          if (usage.promptEvalDurationMs !== undefined) {
            promptEvalDurationMs = usage.promptEvalDurationMs;
          }
          if (usage.evalDurationMs !== undefined) evalDurationMs = usage.evalDurationMs;
        },
        onRequestLog: ({ endpoint, payload }) => {
          this.activityLogger?.log({
            category: 'request',
            level: 'debug',
            model: input.modelId,
            message: `POST ${endpoint} (model=${input.modelId}, turns=${turns.length})`,
            payloadLabel: 'Request JSON',
            payload
          });
        }
      };

      if (input.providerId.startsWith('ollama-host:')) {
        const hostId = input.hostId ?? input.providerId.slice('ollama-host:'.length);
        const host = this.configStore.listHosts().find((h) => h.id === hostId);
        const hostUrl = host?.url ?? DEFAULT_OLLAMA_HOST;
        let effectiveParams = refreshedSession.params;
        if (effectiveParams.numCtx === DEFAULT_CHAT_PARAMS.numCtx) {
          const serverCtx = await resolveEffectiveOllamaContextLength(
            input.modelId,
            hostUrl,
            host?.headers
          );
          if (serverCtx && serverCtx > effectiveParams.numCtx) {
            effectiveParams = { ...effectiveParams, numCtx: serverCtx };
          }
        }
        await streamOllamaChat(
          hostUrl,
          host?.headers,
          input.modelId,
          turns,
          effectiveParams,
          controller.signal,
          callbacks
        );
      } else {
        const provider = this.configStore
          .listProviders()
          .find((p) => p.id === input.providerId);
        if (!provider) {
          throw new Error(`Provider "${input.providerId}" not found`);
        }
        const apiKey = this.configStore.getProviderApiKey(provider.id);

        if (provider.type === 'anthropic') {
          await streamAnthropicChat(
            provider,
            apiKey,
            input.modelId,
            turns,
            refreshedSession.params,
            controller.signal,
            callbacks
          );
        } else if (provider.type === 'google-gemini') {
          await streamGeminiChat(
            provider,
            apiKey,
            input.modelId,
            turns,
            refreshedSession.params,
            controller.signal,
            callbacks
          );
        } else {
          await streamOpenAiCompatibleChat(
            provider,
            apiKey,
            input.modelId,
            turns,
            refreshedSession.params,
            controller.signal,
            callbacks
          );
        }
      }
    };

    void runStream()
      .then(() => {
        const totalDurationMs = Math.round(performance.now() - startedMs);
        const estimatedTokens =
          completionTokens ??
          Math.max(1, Math.round((accumulatedContent.length + accumulatedThinking.length) / 4));
        const genSeconds = Math.max(0.05, (totalDurationMs - (firstTokenMs ?? 0)) / 1000);
        const tokensPerSec = providerTokensPerSec ?? estimatedTokens / genSeconds;

        const metrics: ChatMessageMetrics = {
          ttftMs: firstTokenMs !== null ? Math.round(firstTokenMs) : undefined,
          totalDurationMs,
          promptTokens,
          completionTokens: completionTokens ?? estimatedTokens,
          tokensPerSec: Number(tokensPerSec.toFixed(1)),
          modelId: input.modelId,
          providerName: providerLabel
        };

        const savedMessage = this.chatStore.updateMessage(assistantMessage.id, {
          content: accumulatedContent,
          thinking: accumulatedThinking || undefined,
          metrics
        });

        const promptTokPerSec =
          promptTokens && promptEvalDurationMs && promptEvalDurationMs > 0
            ? (promptTokens / (promptEvalDurationMs / 1000)).toFixed(1)
            : null;
        const timingBits = [
          loadDurationMs !== undefined ? `load ${loadDurationMs}ms` : null,
          `TTFT ${metrics.ttftMs ?? 0}ms`,
          promptTokens !== undefined
            ? `prompt ${promptTokens} tok${promptTokPerSec ? ` (${promptTokPerSec} tok/s)` : ''}`
            : null,
          `gen ${metrics.completionTokens ?? 0} tok (${metrics.tokensPerSec ?? 0} tok/s)`,
          `total ${totalDurationMs}ms`
        ].filter(Boolean);

        this.activityLogger?.log({
          category: 'response',
          level: 'success',
          model: input.modelId,
          message: `← Chat response (${input.modelId}): ${timingBits.join(' | ')}`,
          payloadLabel: 'Response & Timing',
          payload: {
            model: input.modelId,
            provider: providerLabel,
            metrics: {
              ...metrics,
              loadDurationMs,
              promptEvalDurationMs,
              evalDurationMs
            },
            ...(accumulatedThinking ? { thinking: accumulatedThinking } : {}),
            content: accumulatedContent
          }
        });

        this.emit({
          streamId,
          sessionId: session.id,
          messageId: assistantMessage.id,
          type: 'done',
          metrics,
          savedMessage
        });
      })
      .catch((err) => {
        const totalDurationMs = Math.round(performance.now() - startedMs);
        const metrics: ChatMessageMetrics = {
          ttftMs: firstTokenMs !== null ? Math.round(firstTokenMs) : undefined,
          totalDurationMs,
          modelId: input.modelId,
          providerName: providerLabel
        };

        if (controller.signal.aborted) {
          const savedMessage = this.chatStore.updateMessage(assistantMessage.id, {
            content: accumulatedContent || '_Generation stopped._',
            thinking: accumulatedThinking || undefined,
            metrics
          });
          this.emit({
            streamId,
            sessionId: session.id,
            messageId: assistantMessage.id,
            type: 'aborted',
            metrics,
            savedMessage
          });
        } else {
          const errorMessage = err instanceof Error ? err.message : 'Chat stream failed';
          const savedMessage = this.chatStore.updateMessage(assistantMessage.id, {
            content: accumulatedContent || `Error: ${errorMessage}`,
            thinking: accumulatedThinking || undefined,
            metrics
          });
          this.emit({
            streamId,
            sessionId: session.id,
            messageId: assistantMessage.id,
            type: 'error',
            error: errorMessage,
            savedMessage
          });
        }
      })
      .finally(() => {
        this.controllers.delete(streamId);
      });

    return {
      streamId,
      userMessageId,
      assistantMessageId: assistantMessage.id
    };
  }

  private resolveProviderName(providerId: string, hostId?: string): string {
    if (providerId.startsWith('ollama-host:')) {
      const id = hostId ?? providerId.slice('ollama-host:'.length);
      return this.configStore.listHosts().find((h) => h.id === id)?.name ?? 'Ollama';
    }
    return this.configStore.listProviders().find((p) => p.id === providerId)?.name ?? providerId;
  }

  private emit(event: ChatStreamEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
