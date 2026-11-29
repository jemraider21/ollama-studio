import { describe, expect, it } from 'vitest';
import { DEFAULT_CHAT_PARAMS, type ChatSessionSummary } from '@shared/types/chat';
import { buildSessionTree, countTreeDescendants } from './sessionTree';

function makeSession(
  id: string,
  title: string,
  parentSessionId: string | null = null
): ChatSessionSummary {
  return {
    id,
    title,
    pinned: false,
    systemPrompt: '',
    providerId: null,
    modelId: null,
    parentSessionId,
    parentSessionTitle: null,
    branchFromMessageId: parentSessionId ? 'msg-1' : null,
    params: DEFAULT_CHAT_PARAMS,
    messageCount: 2,
    createdAt: '2026-11-29T00:00:00Z',
    updatedAt: '2026-11-29T00:00:00Z'
  };
}

describe('buildSessionTree', () => {
  it('nests multi-level branches underneath their parent sessions', () => {
    const sessions = [
      makeSession('root-1', 'Parent Chat'),
      makeSession('branch-1', 'Parent Chat (Branch)', 'root-1'),
      makeSession('branch-1a', 'Sub Branch', 'branch-1'),
      makeSession('root-2', 'Standalone Chat')
    ];

    const tree = buildSessionTree(sessions);
    expect(tree.map((n) => n.session.id)).toEqual(['root-1', 'root-2']);
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].session.id).toBe('branch-1');
    expect(tree[0].children[0].depth).toBe(1);
    expect(tree[0].children[0].children[0].session.id).toBe('branch-1a');
    expect(tree[0].children[0].children[0].depth).toBe(2);
    expect(countTreeDescendants(tree[0])).toBe(2);
  });

  it('promotes orphaned branches to root if parent is missing from list', () => {
    const sessions = [makeSession('orphan-1', 'Orphaned Branch', 'deleted-parent')];
    const tree = buildSessionTree(sessions);
    expect(tree).toHaveLength(1);
    expect(tree[0].session.id).toBe('orphan-1');
    expect(tree[0].depth).toBe(0);
  });
});
