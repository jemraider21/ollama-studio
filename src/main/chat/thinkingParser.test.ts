import { describe, expect, it } from 'vitest';
import { ThinkTagSplitter } from './thinkingParser';

describe('ThinkTagSplitter', () => {
  it('separates inline <think> blocks even when tags are split across token chunks', () => {
    const splitter = new ThinkTagSplitter();
    const chunks = ['<thi', 'nk>Step 1: ', 'check math</th', 'ink>The answer is 42.'];

    let content = '';
    let thinking = '';
    for (const c of chunks) {
      const res = splitter.push(c);
      content += res.contentDelta;
      thinking += res.thinkingDelta;
    }
    const flushed = splitter.flush();
    content += flushed.contentDelta;
    thinking += flushed.thinkingDelta;

    expect(thinking).toBe('Step 1: check math');
    expect(content).toBe('The answer is 42.');
  });

  it('passes through regular text untouched', () => {
    const splitter = new ThinkTagSplitter();
    const r1 = splitter.push('Hello <world>!');
    const r2 = splitter.flush();
    expect(r1.contentDelta + r2.contentDelta).toBe('Hello <world>!');
    expect(r1.thinkingDelta + r2.thinkingDelta).toBe('');
  });
});
