const OPEN_TAG = '<think>';
const CLOSE_TAG = '</think>';

export interface SplitChunkResult {
  contentDelta: string;
  thinkingDelta: string;
}

/**
 * Stateful streaming splitter that separates inline `<think>...</think>` blocks
 * from normal assistant text even when tags are split across arbitrary token chunks.
 */
export class ThinkTagSplitter {
  private inThink = false;
  private buffer = '';

  push(chunk: string): SplitChunkResult {
    if (!chunk) return { contentDelta: '', thinkingDelta: '' };
    this.buffer += chunk;
    let contentDelta = '';
    let thinkingDelta = '';

    while (this.buffer.length > 0) {
      const targetTag = this.inThink ? CLOSE_TAG : OPEN_TAG;
      const idx = this.buffer.indexOf(targetTag);

      if (idx !== -1) {
        const before = this.buffer.slice(0, idx);
        if (this.inThink) {
          thinkingDelta += before;
        } else {
          contentDelta += before;
        }
        this.buffer = this.buffer.slice(idx + targetTag.length);
        this.inThink = !this.inThink;
        continue;
      }

      // Keep trailing partial prefix of targetTag in buffer in case it completes on next chunk
      const keepLen = this.findPartialTagSuffixLength(this.buffer, targetTag);
      const safePart = this.buffer.slice(0, this.buffer.length - keepLen);
      this.buffer = this.buffer.slice(this.buffer.length - keepLen);

      if (this.inThink) {
        thinkingDelta += safePart;
      } else {
        contentDelta += safePart;
      }
      break;
    }

    return { contentDelta, thinkingDelta };
  }

  flush(): SplitChunkResult {
    if (!this.buffer) return { contentDelta: '', thinkingDelta: '' };
    const remaining = this.buffer;
    this.buffer = '';
    return this.inThink
      ? { contentDelta: '', thinkingDelta: remaining }
      : { contentDelta: remaining, thinkingDelta: '' };
  }

  private findPartialTagSuffixLength(text: string, tag: string): number {
    const maxCheck = Math.min(text.length, tag.length - 1);
    for (let len = maxCheck; len >= 1; len -= 1) {
      if (text.endsWith(tag.slice(0, len))) {
        return len;
      }
    }
    return 0;
  }
}
