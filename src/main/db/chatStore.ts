import { randomUUID } from 'crypto';
import { mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_CHAT_PARAMS,
  type ChatAttachment,
  type ChatInferenceParams,
  type ChatMessage,
  type ChatMessageMetrics,
  type ChatSession,
  type ChatSessionSummary,
  type CreateChatSessionInput,
  type UpdateChatSessionInput
} from '@shared/types/chat';
import { resolveXdgPaths } from '../env/runtime';

interface SessionRow {
  id: string;
  title: string;
  pinned: number;
  system_prompt: string;
  provider_id: string | null;
  model_id: string | null;
  parent_session_id: string | null;
  parent_session_title?: string | null;
  branch_from_message_id: string | null;
  params_json: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  thinking: string | null;
  attachments_json: string;
  metrics_json: string | null;
  seq: number;
  created_at: string;
}

function safeParseParams(raw: string): ChatInferenceParams {
  try {
    const parsed = JSON.parse(raw) as Partial<ChatInferenceParams>;
    return { ...DEFAULT_CHAT_PARAMS, ...parsed };
  } catch {
    return { ...DEFAULT_CHAT_PARAMS };
  }
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToSessionSummary(row: SessionRow): ChatSessionSummary {
  return {
    id: row.id,
    title: row.title,
    pinned: Boolean(row.pinned),
    systemPrompt: row.system_prompt,
    providerId: row.provider_id,
    modelId: row.model_id,
    parentSessionId: row.parent_session_id ?? null,
    parentSessionTitle: row.parent_session_title ?? null,
    branchFromMessageId: row.branch_from_message_id ?? null,
    params: safeParseParams(row.params_json),
    messageCount: Number(row.message_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function rowToMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    thinking: row.thinking ?? undefined,
    attachments: safeParseJson<ChatAttachment[]>(row.attachments_json, []),
    metrics: safeParseJson<ChatMessageMetrics | undefined>(row.metrics_json, undefined),
    createdAt: row.created_at
  };
}

export function deriveSessionTitle(firstUserMessage: string): string {
  const cleaned = firstUserMessage.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'New Chat';
  return cleaned.length > 52 ? `${cleaned.slice(0, 52).trimEnd()}…` : cleaned;
}

export class ChatStore {
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const targetPath = dbPath ?? join(resolveXdgPaths().dataDir, 'chat.db');
    if (targetPath !== ':memory:') {
      mkdirSync(dirname(targetPath), { recursive: true });
    }
    this.db = new DatabaseSync(targetPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS chat_sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        system_prompt TEXT NOT NULL DEFAULT '',
        provider_id TEXT,
        model_id TEXT,
        parent_session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL,
        branch_from_message_id TEXT,
        params_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        thinking TEXT,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        metrics_json TEXT,
        seq INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_messages_session_seq
        ON chat_messages(session_id, seq);
    `);

    // Non-destructive migration for existing chat.db files created before branch lineage columns
    const columns = this.db
      .prepare(`PRAGMA table_info(chat_sessions)`)
      .all() as unknown as Array<{ name: string }>;
    const columnNames = new Set(columns.map((c) => c.name));

    if (!columnNames.has('parent_session_id')) {
      this.db.exec(
        `ALTER TABLE chat_sessions ADD COLUMN parent_session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL;`
      );
    }
    if (!columnNames.has('branch_from_message_id')) {
      this.db.exec(`ALTER TABLE chat_sessions ADD COLUMN branch_from_message_id TEXT;`);
    }

    // Backfill legacy "(Branch)" sessions created before parent_session_id existed
    const legacyBranches = this.db
      .prepare(
        `
        SELECT id, title, created_at
        FROM chat_sessions
        WHERE parent_session_id IS NULL
          AND branch_from_message_id IS NULL
          AND title LIKE '% (Branch)'
      `
      )
      .all() as unknown as Array<{ id: string; title: string; created_at: string }>;

    for (const branch of legacyBranches) {
      const parentTitle = branch.title.slice(0, -' (Branch)'.length);
      const parent = this.db
        .prepare(
          `
          SELECT id FROM chat_sessions
          WHERE title = ? AND id != ?
          ORDER BY created_at ASC
          LIMIT 1
        `
        )
        .get(parentTitle, branch.id) as unknown as { id: string } | undefined;

      if (parent) {
        this.db
          .prepare(`UPDATE chat_sessions SET parent_session_id = ? WHERE id = ?`)
          .run(parent.id, branch.id);
      }
    }
  }

  close(): void {
    this.db.close();
  }

  listSessions(search?: string): ChatSessionSummary[] {
    const term = search?.trim();
    if (term) {
      const like = `%${term}%`;
      const rows = this.db
        .prepare(
          `
          SELECT s.*, p.title AS parent_session_title, COUNT(m.id) AS message_count
          FROM chat_sessions s
          LEFT JOIN chat_sessions p ON p.id = s.parent_session_id
          LEFT JOIN chat_messages m ON m.session_id = s.id
          WHERE s.title LIKE ?
             OR EXISTS (
               SELECT 1 FROM chat_messages cm
               WHERE cm.session_id = s.id AND cm.content LIKE ?
             )
          GROUP BY s.id
          ORDER BY s.pinned DESC, s.updated_at DESC
        `
        )
        .all(like, like) as unknown as SessionRow[];
      return rows.map(rowToSessionSummary);
    }

    const rows = this.db
      .prepare(
        `
        SELECT s.*, p.title AS parent_session_title, COUNT(m.id) AS message_count
        FROM chat_sessions s
        LEFT JOIN chat_sessions p ON p.id = s.parent_session_id
        LEFT JOIN chat_messages m ON m.session_id = s.id
        GROUP BY s.id
        ORDER BY s.pinned DESC, s.updated_at DESC
      `
      )
      .all() as unknown as SessionRow[];
    return rows.map(rowToSessionSummary);
  }

  createSession(input: CreateChatSessionInput = {}): ChatSession {
    const id = randomUUID();
    const now = new Date().toISOString();
    const params: ChatInferenceParams = { ...DEFAULT_CHAT_PARAMS, ...input.params };
    const title = input.title?.trim() || 'New Chat';
    const systemPrompt = input.systemPrompt ?? '';
    const providerId = input.providerId ?? null;
    const modelId = input.modelId ?? null;
    const parentSessionId = input.parentSessionId ?? null;
    const branchFromMessageId = input.branchFromMessageId ?? null;

    this.db
      .prepare(
        `
        INSERT INTO chat_sessions (
          id, title, pinned, system_prompt, provider_id, model_id,
          parent_session_id, branch_from_message_id, params_json, created_at, updated_at
        ) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .run(
        id,
        title,
        systemPrompt,
        providerId,
        modelId,
        parentSessionId,
        branchFromMessageId,
        JSON.stringify(params),
        now,
        now
      );

    let parentSessionTitle: string | null = null;
    if (parentSessionId) {
      const parentRow = this.db
        .prepare(`SELECT title FROM chat_sessions WHERE id = ?`)
        .get(parentSessionId) as unknown as { title: string } | undefined;
      parentSessionTitle = parentRow?.title ?? null;
    }

    return {
      id,
      title,
      pinned: false,
      systemPrompt,
      providerId,
      modelId,
      parentSessionId,
      parentSessionTitle,
      branchFromMessageId,
      params,
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
      messages: []
    };
  }

  getSession(sessionId: string): ChatSession | null {
    const row = this.db
      .prepare(
        `
        SELECT s.*, p.title AS parent_session_title, COUNT(m.id) AS message_count
        FROM chat_sessions s
        LEFT JOIN chat_sessions p ON p.id = s.parent_session_id
        LEFT JOIN chat_messages m ON m.session_id = s.id
        WHERE s.id = ?
        GROUP BY s.id
      `
      )
      .get(sessionId) as unknown as SessionRow | undefined;

    if (!row) return null;

    const messageRows = this.db
      .prepare(
        `
        SELECT * FROM chat_messages
        WHERE session_id = ?
        ORDER BY seq ASC
      `
      )
      .all(sessionId) as unknown as MessageRow[];

    return {
      ...rowToSessionSummary(row),
      messages: messageRows.map(rowToMessage)
    };
  }

  updateSession(
    sessionId: string,
    patch: UpdateChatSessionInput
  ): ChatSessionSummary {
    const existing = this.getSession(sessionId);
    if (!existing) {
      throw new Error(`Chat session "${sessionId}" not found`);
    }

    const nextTitle = patch.title !== undefined ? patch.title.trim() || 'Untitled Chat' : existing.title;
    const nextPinned = patch.pinned !== undefined ? patch.pinned : existing.pinned;
    const nextSystemPrompt =
      patch.systemPrompt !== undefined ? patch.systemPrompt : existing.systemPrompt;
    const nextProviderId =
      patch.providerId !== undefined ? patch.providerId : existing.providerId;
    const nextModelId = patch.modelId !== undefined ? patch.modelId : existing.modelId;
    const nextParams: ChatInferenceParams = patch.params
      ? { ...existing.params, ...patch.params }
      : existing.params;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `
        UPDATE chat_sessions
        SET title = ?, pinned = ?, system_prompt = ?, provider_id = ?, model_id = ?, params_json = ?, updated_at = ?
        WHERE id = ?
      `
      )
      .run(
        nextTitle,
        nextPinned ? 1 : 0,
        nextSystemPrompt,
        nextProviderId,
        nextModelId,
        JSON.stringify(nextParams),
        now,
        sessionId
      );

    return {
      id: sessionId,
      title: nextTitle,
      pinned: nextPinned,
      systemPrompt: nextSystemPrompt,
      providerId: nextProviderId,
      modelId: nextModelId,
      parentSessionId: existing.parentSessionId,
      parentSessionTitle: existing.parentSessionTitle,
      branchFromMessageId: existing.branchFromMessageId,
      params: nextParams,
      messageCount: existing.messageCount,
      createdAt: existing.createdAt,
      updatedAt: now
    };
  }

  deleteSession(sessionId: string): void {
    this.db.prepare(`DELETE FROM chat_sessions WHERE id = ?`).run(sessionId);
  }

  addMessage(
    sessionId: string,
    input: {
      id?: string;
      role: 'user' | 'assistant' | 'system';
      content: string;
      thinking?: string;
      attachments?: ChatAttachment[];
      metrics?: ChatMessageMetrics;
    }
  ): ChatMessage {
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    const maxSeqRow = this.db
      .prepare(`SELECT COALESCE(MAX(seq), 0) AS max_seq FROM chat_messages WHERE session_id = ?`)
      .get(sessionId) as unknown as { max_seq: number };
    const nextSeq = Number(maxSeqRow?.max_seq ?? 0) + 1;
    const attachments = input.attachments ?? [];

    this.db
      .prepare(
        `
        INSERT INTO chat_messages (
          id, session_id, role, content, thinking, attachments_json, metrics_json, seq, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .run(
        id,
        sessionId,
        input.role,
        input.content,
        input.thinking ?? null,
        JSON.stringify(attachments),
        input.metrics ? JSON.stringify(input.metrics) : null,
        nextSeq,
        now
      );

    this.db
      .prepare(`UPDATE chat_sessions SET updated_at = ? WHERE id = ?`)
      .run(now, sessionId);

    return {
      id,
      sessionId,
      role: input.role,
      content: input.content,
      thinking: input.thinking,
      attachments,
      metrics: input.metrics,
      createdAt: now
    };
  }

  updateMessage(
    messageId: string,
    patch: {
      content?: string;
      thinking?: string;
      attachments?: ChatAttachment[];
      metrics?: ChatMessageMetrics;
    }
  ): ChatMessage {
    const row = this.db
      .prepare(`SELECT * FROM chat_messages WHERE id = ?`)
      .get(messageId) as unknown as MessageRow | undefined;
    if (!row) {
      throw new Error(`Chat message "${messageId}" not found`);
    }

    const existing = rowToMessage(row);
    const nextContent = patch.content !== undefined ? patch.content : existing.content;
    const nextThinking = patch.thinking !== undefined ? patch.thinking : existing.thinking;
    const nextAttachments =
      patch.attachments !== undefined ? patch.attachments : existing.attachments;
    const nextMetrics = patch.metrics !== undefined ? patch.metrics : existing.metrics;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `
        UPDATE chat_messages
        SET content = ?, thinking = ?, attachments_json = ?, metrics_json = ?
        WHERE id = ?
      `
      )
      .run(
        nextContent,
        nextThinking ?? null,
        JSON.stringify(nextAttachments),
        nextMetrics ? JSON.stringify(nextMetrics) : null,
        messageId
      );

    this.db
      .prepare(`UPDATE chat_sessions SET updated_at = ? WHERE id = ?`)
      .run(now, existing.sessionId);

    return {
      ...existing,
      content: nextContent,
      thinking: nextThinking,
      attachments: nextAttachments,
      metrics: nextMetrics
    };
  }

  /**
   * Deletes messages strictly after `messageId` (or including `messageId` when `inclusive` is true).
   */
  truncateFromMessage(
    sessionId: string,
    messageId: string,
    inclusive = false
  ): void {
    const row = this.db
      .prepare(`SELECT seq FROM chat_messages WHERE id = ? AND session_id = ?`)
      .get(messageId, sessionId) as unknown as { seq: number } | undefined;
    if (!row) return;

    const op = inclusive ? '>=' : '>';
    this.db
      .prepare(`DELETE FROM chat_messages WHERE session_id = ? AND seq ${op} ?`)
      .run(sessionId, row.seq);

    this.db
      .prepare(`UPDATE chat_sessions SET updated_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), sessionId);
  }

  branchSession(sessionId: string, upToMessageId: string): ChatSession {
    const source = this.getSession(sessionId);
    if (!source) {
      throw new Error(`Chat session "${sessionId}" not found`);
    }

    const cutoffIndex = source.messages.findIndex((m) => m.id === upToMessageId);
    const copiedMessages =
      cutoffIndex >= 0 ? source.messages.slice(0, cutoffIndex + 1) : source.messages;

    const branched = this.createSession({
      title: `${source.title} (Branch)`,
      systemPrompt: source.systemPrompt,
      providerId: source.providerId,
      modelId: source.modelId,
      parentSessionId: source.id,
      branchFromMessageId: upToMessageId,
      params: source.params
    });

    for (const msg of copiedMessages) {
      this.addMessage(branched.id, {
        role: msg.role,
        content: msg.content,
        thinking: msg.thinking,
        attachments: msg.attachments,
        metrics: msg.metrics
      });
    }

    return this.getSession(branched.id)!;
  }

  exportSession(sessionId: string, format: 'markdown' | 'json'): string {
    const session = this.getSession(sessionId);
    if (!session) {
      throw new Error(`Chat session "${sessionId}" not found`);
    }

    if (format === 'json') {
      return JSON.stringify(session, null, 2);
    }

    const lines: string[] = [
      `# ${session.title}`,
      '',
      `- **Exported:** ${new Date().toISOString()}`,
      session.modelId ? `- **Model:** \`${session.modelId}\`` : '',
      session.systemPrompt ? `\n## System Prompt\n\n${session.systemPrompt}` : '',
      '\n---\n'
    ].filter(Boolean);

    for (const msg of session.messages) {
      const roleHeader =
        msg.role === 'user' ? '### User' : msg.role === 'assistant' ? '### Assistant' : '### System';
      lines.push(roleHeader, '');
      if (msg.thinking) {
        lines.push('<details><summary>Thinking</summary>', '', msg.thinking, '', '</details>', '');
      }
      if (msg.attachments.length > 0) {
        lines.push(
          `_Attachments: ${msg.attachments.map((a) => a.name).join(', ')}_`,
          ''
        );
      }
      lines.push(msg.content, '');
      if (msg.metrics?.tokensPerSec) {
        lines.push(
          `> ${msg.metrics.modelId ?? ''} · ${msg.metrics.tokensPerSec.toFixed(1)} tok/s · ${msg.metrics.completionTokens ?? 0} tokens`,
          ''
        );
      }
    }

    return lines.join('\n');
  }
}
