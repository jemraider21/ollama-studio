export interface ChatInferenceParams {
  temperature: number;
  topP: number;
  topK: number;
  numCtx: number;
  repeatPenalty: number;
  maxTokens: number | null;
  seed: number | null;
  keepAlive: string;
  jsonMode: boolean;
}

export const DEFAULT_CHAT_PARAMS: ChatInferenceParams = {
  temperature: 0.7,
  topP: 0.9,
  topK: 40,
  numCtx: 8192,
  repeatPenalty: 1.1,
  maxTokens: null,
  seed: null,
  keepAlive: '5m',
  jsonMode: false
};

export interface ChatAttachment {
  id: string;
  kind: 'image' | 'text';
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64?: string;
  textContent?: string;
}

export interface ChatMessageMetrics {
  ttftMs?: number;
  totalDurationMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  tokensPerSec?: number;
  modelId?: string;
  providerName?: string;
}

export interface ChatToolCallRecord {
  id: string;
  serverId: string;
  serverName: string;
  toolName: string;
  argumentsJson: string;
  status: 'pending-approval' | 'running' | 'completed' | 'denied' | 'error';
  resultText?: string;
  error?: string;
  durationMs?: number;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  thinking?: string;
  attachments: ChatAttachment[];
  toolCalls?: ChatToolCallRecord[];
  metrics?: ChatMessageMetrics;
  createdAt: string;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  pinned: boolean;
  systemPrompt: string;
  providerId: string | null;
  modelId: string | null;
  parentSessionId: string | null;
  parentSessionTitle: string | null;
  branchFromMessageId: string | null;
  params: ChatInferenceParams;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatSession extends ChatSessionSummary {
  messages: ChatMessage[];
}

export interface CreateChatSessionInput {
  title?: string;
  systemPrompt?: string;
  providerId?: string | null;
  modelId?: string | null;
  parentSessionId?: string | null;
  branchFromMessageId?: string | null;
  params?: Partial<ChatInferenceParams>;
}

export interface UpdateChatSessionInput {
  title?: string;
  pinned?: boolean;
  systemPrompt?: string;
  providerId?: string | null;
  modelId?: string | null;
  params?: Partial<ChatInferenceParams>;
}

export interface SendChatMessageInput {
  sessionId: string;
  content: string;
  attachments?: ChatAttachment[];
  providerId: string;
  modelId: string;
  hostId?: string;
  /** Optional per-turn override of enabled MCP server IDs (defaults to globally enabled servers) */
  enabledMcpServerIds?: string[];
  /** Optional per-turn override of enabled Skill IDs (defaults to globally enabled skills) */
  enabledSkillIds?: string[];
  /** Optional active project directory used by built-in Filesystem / Git MCP tools */
  workspaceRootDir?: string;
  /** When regenerating or re-running from an existing user message, skips inserting a duplicate user message */
  regenerateFromMessageId?: string;
  /** When editing an existing user message, replaces its content and truncates everything after it */
  editMessageId?: string;
}

export interface ChatStreamEvent {
  streamId: string;
  sessionId: string;
  messageId: string;
  type: 'start' | 'delta' | 'thinking' | 'tool-call' | 'tool-result' | 'done' | 'error' | 'aborted';
  delta?: string;
  thinkingDelta?: string;
  toolCall?: ChatToolCallRecord;
  metrics?: ChatMessageMetrics;
  error?: string;
  savedMessage?: ChatMessage;
}

export interface SystemPromptPreset {
  id: string;
  name: string;
  prompt: string;
}

export const SYSTEM_PROMPT_PRESETS: SystemPromptPreset[] = [
  {
    id: 'default',
    name: 'Default Assistant',
    prompt: ''
  },
  {
    id: 'coder',
    name: 'Senior Software Engineer',
    prompt:
      'You are a pragmatic senior software engineer. Give clear, accurate, idiomatic code with concise explanations and call out edge cases or tradeoffs.'
  },
  {
    id: 'reviewer',
    name: 'Concise Code Reviewer',
    prompt:
      'Review the provided code or architecture carefully. Prioritize correctness, security, and maintainability. Keep feedback direct and actionable.'
  },
  {
    id: 'researcher',
    name: 'Research & Synthesis',
    prompt:
      'Analyze the question systematically, distinguish verified facts from assumptions, and structure your response with clear headings and bullet points.'
  },
  {
    id: 'json-extractor',
    name: 'Structured JSON Extractor',
    prompt:
      'Extract the requested fields accurately and return valid, well-structured JSON without extraneous commentary.'
  }
];
