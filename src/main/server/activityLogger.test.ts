import { describe, expect, it } from 'vitest';
import { ActivityLogger, inferOllamaLogLevel } from './activityLogger';

describe('ActivityLogger & Ollama log level inference', () => {
  it('classifies Ollama log lines into info, warn, and error levels', () => {
    expect(inferOllamaLogLevel('level=INFO msg="llama runner started"')).toBe('info');
    expect(inferOllamaLogLevel('level=WARN msg="context truncated"')).toBe('warn');
    expect(inferOllamaLogLevel('level=ERROR msg="CUDA out of memory"')).toBe('error');
    expect(inferOllamaLogLevel('[GIN] 2026/11/29 | 500 | POST "/api/chat"')).toBe('error');
  });

  it('stores entries, notifies subscribers, and clears cleanly', () => {
    const logger = new ActivityLogger();
    const seenCounts: number[] = [];
    const unsubscribe = logger.subscribe((state) => {
      seenCounts.push(state.entries.length);
    });

    logger.log({
      category: 'model',
      level: 'success',
      model: 'gemma-4-64k:latest',
      message: 'Loaded model at 65,536 ctx'
    });
    logger.log({
      category: 'proxy',
      level: 'info',
      message: '→ POST /v1/chat/completions'
    });

    expect(logger.getState().entries).toHaveLength(2);
    expect(seenCounts).toEqual([1, 2]);

    logger.clear();
    expect(logger.getState().entries).toHaveLength(0);
    unsubscribe();
    logger.dispose();
  });
});
