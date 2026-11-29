import type { ChatSessionSummary } from '@shared/types/chat';

export interface SessionTreeNode {
  session: ChatSessionSummary;
  children: SessionTreeNode[];
  depth: number;
}

/**
 * Organizes flat chat session summaries into parent/branch trees.
 * Sessions whose parent is not present (e.g., deleted or filtered out by search)
 * are promoted cleanly to root level while preserving their branch metadata.
 */
export function buildSessionTree(sessions: ChatSessionSummary[]): SessionTreeNode[] {
  const byId = new Map<string, SessionTreeNode>();
  for (const session of sessions) {
    byId.set(session.id, { session, children: [], depth: 0 });
  }

  const roots: SessionTreeNode[] = [];

  for (const session of sessions) {
    const node = byId.get(session.id)!;
    const parentId = session.parentSessionId;
    if (parentId && parentId !== session.id && byId.has(parentId)) {
      byId.get(parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const assignDepth = (nodes: SessionTreeNode[], depth: number): void => {
    for (const node of nodes) {
      node.depth = depth;
      assignDepth(node.children, depth + 1);
    }
  };
  assignDepth(roots, 0);

  return roots;
}

export function countTreeDescendants(node: SessionTreeNode): number {
  let count = node.children.length;
  for (const child of node.children) {
    count += countTreeDescendants(child);
  }
  return count;
}
