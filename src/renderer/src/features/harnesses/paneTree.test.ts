import { describe, expect, it } from 'vitest';
import {
  assignSessionToLeaf,
  collectLeaves,
  createLeafPane,
  dropSessionOntoLeaf,
  reconcilePaneTree,
  removeLeafPane,
  splitLeafPane,
  updateSplitRatio
} from './paneTree';

describe('recursive paneTree tiling engine', () => {
  it('supports unlimited nested horizontal and vertical splits', () => {
    const root = createLeafPane('s1', 'p1');
    const step1 = splitLeafPane(root, 'p1', 'horizontal', 's2', 'after', 'p2');
    const step2 = splitLeafPane(step1.tree, 'p2', 'vertical', 's3', 'after', 'p3');
    const step3 = splitLeafPane(step2.tree, 'p3', 'horizontal', 's4', 'before', 'p4');

    const leaves = collectLeaves(step3.tree);
    expect(leaves.map((l) => [l.id, l.sessionId])).toEqual([
      ['p1', 's1'],
      ['p2', 's2'],
      ['p4', 's4'],
      ['p3', 's3']
    ]);
  });

  it('collapses parent split cleanly when a nested leaf is removed', () => {
    const root = createLeafPane('s1', 'p1');
    const s1 = splitLeafPane(root, 'p1', 'horizontal', 's2', 'after', 'p2').tree;
    const s2 = splitLeafPane(s1, 'p2', 'vertical', 's3', 'after', 'p3').tree;

    const afterRemove = removeLeafPane(s2, 'p2');
    expect(afterRemove).not.toBeNull();
    expect(collectLeaves(afterRemove!).map((l) => l.sessionId)).toEqual(['s1', 's3']);
  });

  it('swaps sessions when assigning an already-mounted session to another pane', () => {
    const root = createLeafPane('s1', 'p1');
    const split = splitLeafPane(root, 'p1', 'horizontal', 's2', 'after', 'p2').tree;

    const swapped = assignSessionToLeaf(split, 'p1', 's2');
    expect(collectLeaves(swapped).map((l) => [l.id, l.sessionId])).toEqual([
      ['p1', 's2'],
      ['p2', 's1']
    ]);
  });

  it('handles dropping an existing tab onto any pane edge to build nested splits', () => {
    const root = createLeafPane('s1', 'p1');
    const split1 = splitLeafPane(root, 'p1', 'horizontal', 's2', 'after', 'p2').tree;

    // Drop a third tab s3 onto the bottom of pane p2 -> creates a 3-pane layout
    const dropped = dropSessionOntoLeaf(split1, {
      sessionId: 's3',
      targetPaneId: 'p2',
      zone: 'bottom'
    });
    expect(collectLeaves(dropped.tree).map((l) => l.sessionId)).toEqual(['s1', 's2', 's3']);

    // Dragging s3 from its pane onto the left edge of p1 moves s3 cleanly without duplicating it
    const moved = dropSessionOntoLeaf(dropped.tree, {
      sessionId: 's3',
      sourcePaneId: dropped.focusedLeafId,
      targetPaneId: 'p1',
      zone: 'left'
    });
    expect(collectLeaves(moved.tree).map((l) => l.sessionId)).toEqual(['s3', 's1', 's2']);
  });

  it('clamps split ratios and reconciles closed sessions cleanly', () => {
    const root = createLeafPane('s1', 'p1');
    const split = splitLeafPane(root, 'p1', 'horizontal', 's2', 'after', 'p2').tree;
    const splitId = split.kind === 'split' ? split.id : '';

    const resized = updateSplitRatio(split, splitId, 0.99);
    expect(resized.kind === 'split' && resized.ratio).toBe(0.85);

    const reconciled = reconcilePaneTree(resized, ['s1']);
    expect(reconciled?.kind).toBe('leaf');
    expect(reconciled?.kind === 'leaf' && reconciled.sessionId).toBe('s1');
  });
});
