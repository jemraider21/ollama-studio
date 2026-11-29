import { afterEach, describe, expect, it } from 'vitest';
import { ChatStore, deriveSessionTitle } from './chatStore';

describe('SQLite ChatStore', () => {
  let store: ChatStore | null = null;

  afterEach(() => {
    store?.close();
    store = null;
  });

  it('derives clean titles from first user prompt', () => {
    expect(deriveSessionTitle('   Explain   Rust lifetimes  ')).toBe('Explain Rust lifetimes');
    expect(deriveSessionTitle('a'.repeat(80)).length).toBeLessThanOrEqual(53);
  });

  it('creates, lists, searches, pins, and deletes chat sessions', () => {
    store = new ChatStore(':memory:');
    const s1 = store.createSession({ title: 'First Session', modelId: 'qwen3:8b' });
    const s2 = store.createSession({ title: 'Second Session', modelId: 'llama3.3:70b' });
    store.addMessage(s1.id, { role: 'user', content: 'How do Flatpak portals work?' });
    store.updateSession(s2.id, { pinned: true });

    const all = store.listSessions();
    expect(all.map((s) => s.id)).toEqual([s2.id, s1.id]);
    expect(all[1].messageCount).toBe(1);

    const searchRes = store.listSessions('Flatpak');
    expect(searchRes.map((s) => s.id)).toEqual([s1.id]);

    store.deleteSession(s1.id);
    expect(store.getSession(s1.id)).toBeNull();
  });

  it('supports truncating, branching, and Markdown/JSON export', () => {
    store = new ChatStore(':memory:');
    const session = store.createSession({
      title: 'Agent Design',
      systemPrompt: 'Be concise.'
    });

    const m1 = store.addMessage(session.id, { role: 'user', content: 'Hello' });
    const m2 = store.addMessage(session.id, {
      role: 'assistant',
      content: 'Hi there!',
      thinking: 'User greeted me.'
    });
    store.addMessage(session.id, { role: 'user', content: 'Follow up' });

    const branched = store.branchSession(session.id, m2.id);
    expect(branched.title).toBe('Agent Design (Branch)');
    expect(branched.parentSessionId).toBe(session.id);
    expect(branched.parentSessionTitle).toBe('Agent Design');
    expect(branched.branchFromMessageId).toBe(m2.id);
    expect(branched.messages).toHaveLength(2);
    expect(branched.messages[1].thinking).toBe('User greeted me.');

    // Renaming parent updates parentSessionTitle dynamically on branch queries
    store.updateSession(session.id, { title: 'Agent Architecture' });
    expect(store.getSession(branched.id)?.parentSessionTitle).toBe('Agent Architecture');

    store.truncateFromMessage(session.id, m1.id, false);
    const afterTruncate = store.getSession(session.id);
    expect(afterTruncate?.messages.map((m) => m.id)).toEqual([m1.id]);

    const md = store.exportSession(branched.id, 'markdown');
    expect(md).toContain('# Agent Design (Branch)');
    expect(md).toContain('User greeted me.');
    expect(md).toContain('Hi there!');

    const json = JSON.parse(store.exportSession(branched.id, 'json')) as {
      messages: unknown[];
    };
    expect(json.messages).toHaveLength(2);
  });

  it('backfills legacy "(Branch)" sessions created without parent_session_id', () => {
    store = new ChatStore(':memory:');
    const parent = store.createSession({ title: 'Legacy Chat' });
    const legacyBranch = store.createSession({ title: 'Legacy Chat (Branch)' });
    expect(legacyBranch.parentSessionId).toBeNull();

    // Re-running initSchema simulates app startup migration
    (store as unknown as { initSchema: () => void }).initSchema();

    const migrated = store.getSession(legacyBranch.id);
    expect(migrated?.parentSessionId).toBe(parent.id);
    expect(migrated?.parentSessionTitle).toBe('Legacy Chat');
  });
});
