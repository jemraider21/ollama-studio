export type SplitDirection = 'horizontal' | 'vertical';
export type PaneDropZone = 'left' | 'right' | 'top' | 'bottom' | 'center';

export interface PaneLeafNode {
  kind: 'leaf';
  id: string;
  sessionId: string | null;
}

export interface PaneSplitNode {
  kind: 'split';
  id: string;
  direction: SplitDirection;
  ratio: number; // 0.15 .. 0.85
  first: PaneNode;
  second: PaneNode;
}

export type PaneNode = PaneLeafNode | PaneSplitNode;

let paneSeq = 1;
export function nextPaneId(prefix = 'pane'): string {
  paneSeq += 1;
  return `${prefix}-${paneSeq}`;
}

export function createLeafPane(sessionId: string | null, id?: string): PaneLeafNode {
  return {
    kind: 'leaf',
    id: id ?? nextPaneId('leaf'),
    sessionId
  };
}

export function collectLeaves(node: PaneNode): PaneLeafNode[] {
  if (node.kind === 'leaf') return [node];
  return [...collectLeaves(node.first), ...collectLeaves(node.second)];
}

export function findLeafById(node: PaneNode, paneId: string): PaneLeafNode | null {
  if (node.kind === 'leaf') return node.id === paneId ? node : null;
  return findLeafById(node.first, paneId) ?? findLeafById(node.second, paneId);
}

export function findLeafBySession(node: PaneNode, sessionId: string): PaneLeafNode | null {
  if (node.kind === 'leaf') return node.sessionId === sessionId ? node : null;
  return findLeafBySession(node.first, sessionId) ?? findLeafBySession(node.second, sessionId);
}

/**
 * Splits a specific target leaf pane into a horizontal or vertical split, placing `newSessionId`
 * in the new sibling pane on the requested side (`before` = left/top, `after` = right/bottom).
 */
export function splitLeafPane(
  root: PaneNode,
  targetPaneId: string,
  direction: SplitDirection,
  newSessionId: string | null,
  placement: 'before' | 'after' = 'after',
  newLeafId?: string
): { tree: PaneNode; createdLeafId: string } {
  const createdId = newLeafId ?? nextPaneId('leaf');

  const transform = (node: PaneNode): PaneNode => {
    if (node.kind === 'leaf') {
      if (node.id !== targetPaneId) return node;
      const newLeaf = createLeafPane(newSessionId, createdId);
      return {
        kind: 'split',
        id: nextPaneId('split'),
        direction,
        ratio: 0.5,
        first: placement === 'before' ? newLeaf : node,
        second: placement === 'before' ? node : newLeaf
      };
    }
    return {
      ...node,
      first: transform(node.first),
      second: transform(node.second)
    };
  };

  return { tree: transform(root), createdLeafId: createdId };
}

/**
 * Updates the session displayed inside a specific leaf pane.
 * If another leaf was already showing that exact session, swaps them so no two xterm panes
 * attach to the same PTY session simultaneously.
 */
export function assignSessionToLeaf(
  root: PaneNode,
  targetPaneId: string,
  sessionId: string | null
): PaneNode {
  const target = findLeafById(root, targetPaneId);
  if (!target) return root;
  const previousSession = target.sessionId;
  const existingHolder = sessionId ? findLeafBySession(root, sessionId) : null;

  const transform = (node: PaneNode): PaneNode => {
    if (node.kind === 'leaf') {
      if (node.id === targetPaneId) {
        return { ...node, sessionId };
      }
      if (existingHolder && node.id === existingHolder.id) {
        return { ...node, sessionId: previousSession };
      }
      return node;
    }
    return {
      ...node,
      first: transform(node.first),
      second: transform(node.second)
    };
  };

  return transform(root);
}

/**
 * Removes a leaf pane from the tree, promoting its sibling cleanly up to the parent slot.
 * Returns null only if the removed leaf was the sole root pane.
 */
export function removeLeafPane(root: PaneNode, targetPaneId: string): PaneNode | null {
  if (root.kind === 'leaf') {
    return root.id === targetPaneId ? null : root;
  }

  if (root.first.kind === 'leaf' && root.first.id === targetPaneId) {
    return root.second;
  }
  if (root.second.kind === 'leaf' && root.second.id === targetPaneId) {
    return root.first;
  }

  const nextFirst = removeLeafPane(root.first, targetPaneId);
  if (!nextFirst) return root.second;

  const nextSecond = removeLeafPane(root.second, targetPaneId);
  if (!nextSecond) return nextFirst;

  return {
    ...root,
    first: nextFirst,
    second: nextSecond
  };
}

/**
 * Updates the split ratio (clamped between 0.15 and 0.85) of a split node for drag-resizing.
 */
export function updateSplitRatio(
  root: PaneNode,
  splitId: string,
  ratio: number
): PaneNode {
  const clamped = Math.max(0.15, Math.min(0.85, ratio));
  if (root.kind === 'leaf') return root;
  if (root.id === splitId) {
    return { ...root, ratio: clamped };
  }
  return {
    ...root,
    first: updateSplitRatio(root.first, splitId, clamped),
    second: updateSplitRatio(root.second, splitId, clamped)
  };
}

/**
 * Moves or drops a session onto a target leaf pane's drop zone (left/right/top/bottom/center).
 * - If `sourcePaneId` is provided and differs from `targetPaneId`, moves that pane into the new split.
 * - If a tab session is dropped onto an edge of a pane that already shows a DIFFERENT session,
 *   splits that pane cleanly (removing any old leaf holding `sessionId` first so every session
 *   is mounted once).
 */
export function dropSessionOntoLeaf(
  root: PaneNode,
  input: {
    sessionId: string;
    sourcePaneId?: string | null;
    targetPaneId: string;
    zone: PaneDropZone;
  }
): { tree: PaneNode; focusedLeafId: string; needsNewSessionForLeafId?: string } {
  const { sessionId, sourcePaneId, targetPaneId, zone } = input;

  if (zone === 'center') {
    const updated = assignSessionToLeaf(root, targetPaneId, sessionId);
    return { tree: updated, focusedLeafId: targetPaneId };
  }

  const direction: SplitDirection =
    zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
  const placement: 'before' | 'after' =
    zone === 'left' || zone === 'top' ? 'before' : 'after';

  // Dragging a pane onto its own edge: split it and request a new shell session for the sibling
  if (sourcePaneId && sourcePaneId === targetPaneId) {
    const { tree, createdLeafId } = splitLeafPane(
      root,
      targetPaneId,
      direction,
      null,
      placement
    );
    return {
      tree,
      focusedLeafId: createdLeafId,
      needsNewSessionForLeafId: createdLeafId
    };
  }

  // If the dragged session is already open in some OTHER leaf, remove that old leaf first
  // (unless it's the target leaf itself!) so dragging moves it into the new split cleanly.
  const existingHolder = findLeafBySession(root, sessionId);
  if (existingHolder && existingHolder.id === targetPaneId) {
    const { tree, createdLeafId } = splitLeafPane(
      root,
      targetPaneId,
      direction,
      null,
      placement
    );
    return {
      tree,
      focusedLeafId: createdLeafId,
      needsNewSessionForLeafId: createdLeafId
    };
  }

  let workingRoot = root;
  if (existingHolder && existingHolder.id !== targetPaneId) {
    const pruned = removeLeafPane(workingRoot, existingHolder.id);
    if (pruned) {
      workingRoot = pruned;
    }
  }

  const { tree, createdLeafId } = splitLeafPane(
    workingRoot,
    targetPaneId,
    direction,
    sessionId,
    placement
  );
  return { tree, focusedLeafId: createdLeafId };
}

/**
 * Reconciles a pane tree against the currently open project sessions.
 * Removes leaves referencing closed sessions (or reassigns the sole remaining leaf to a valid session).
 */
export function reconcilePaneTree(
  root: PaneNode | null,
  validSessionIds: string[]
): PaneNode | null {
  if (validSessionIds.length === 0) return null;
  if (!root) return createLeafPane(validSessionIds[validSessionIds.length - 1]);

  const validSet = new Set(validSessionIds);
  let working: PaneNode | null = root;

  const leaves = collectLeaves(working);
  for (const leaf of leaves) {
    if (leaf.sessionId && !validSet.has(leaf.sessionId)) {
      if (working && collectLeaves(working).length > 1) {
        working = removeLeafPane(working, leaf.id);
      } else if (working) {
        working = assignSessionToLeaf(
          working,
          leaf.id,
          validSessionIds[validSessionIds.length - 1]
        );
      }
    }
  }

  if (!working) {
    return createLeafPane(validSessionIds[validSessionIds.length - 1]);
  }

  // Ensure any empty leaf gets an unassigned valid session if available
  const currentLeaves = collectLeaves(working);
  const used = new Set(
    currentLeaves.map((l) => l.sessionId).filter((id): id is string => Boolean(id))
  );
  for (const leaf of currentLeaves) {
    if (!working) break;
    if (!leaf.sessionId) {
      const spare = validSessionIds.find((id) => !used.has(id));
      if (spare) {
        working = assignSessionToLeaf(working, leaf.id, spare);
        used.add(spare);
      } else if (collectLeaves(working).length > 1) {
        working = removeLeafPane(working, leaf.id);
      }
    }
  }

  return working ?? createLeafPane(validSessionIds[validSessionIds.length - 1]);
}
