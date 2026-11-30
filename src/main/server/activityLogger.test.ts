import { describe, expect, it } from 'vitest';
import {
  ActivityLogger,
  formatLogPayload,
  inferOllamaLogLevel
} from './activityLogger';

describe('ActivityLogger & Ollama log level inference', () => {
  it('classifies Ollama log lines into debug, info, warn, and error levels', () => {
    expect(inferOllamaLogLevel('level=DEBUG msg="kv cache allocated"')).toBe('debug');
    expect(inferOllamaLogLevel('level=INFO msg="llama runner started"')).toBe('info');
    expect(inferOllamaLogLevel('level=WARN msg="context truncated"')).toBe('warn');
    expect(inferOllamaLogLevel('level=ERROR msg="CUDA out of memory"')).toBe('error');
    expect(inferOllamaLogLevel('[GIN] 2026/11/29 | 500 | POST "/api/chat"')).toBe('error');
  });

  it('pretty-prints JSON payloads and stores structured request/response entries', () => {
    expect(formatLogPayload('{"model":"gemma4","num_ctx":65536}')).toContain(
      '"num_ctx": 65536'
    );

    const logger = new ActivityLogger();
    const seenCounts: number[] = [];
    const unsubscribe = logger.subscribe((state) => {
      seenCounts.push(state.entries.length);
    });

    logger.log({
      category: 'request',
      level: 'debug',
      model: 'gemma-4-64k:latest',
      message: 'POST /api/chat (num_ctx=65536)',
      payloadLabel: 'Request Payload',
      payload: { model: 'gemma-4-64k:latest', options: { num_ctx: 65536 } }
    });
    logger.log({
      category: 'response',
      level: 'success',
      message: '← 200 POST /v1/chat/completions'
    });

    const entries = logger.getState().entries;
    expect(entries).toHaveLength(2);
    expect(entries[0].level).toBe('debug');
    expect(entries[0].payloadLabel).toBe('Request Payload');
    expect(entries[0].payload).toContain('"num_ctx": 65536');
    expect(seenCounts).toEqual([1, 2]);

    logger.clear();
    expect(logger.getState().entries).toHaveLength(0);
    unsubscribe();
    logger.dispose();
  });
});
