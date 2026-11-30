import { describe, expect, it, vi } from 'vitest';
import {
  inferModelSource,
  loadOllamaModelDefault,
  normalizeHostUrl,
  parseNumCtxFromParameters,
  parseShowModelResponse,
  pullOllamaModelStream
} from './client';

describe('ollama client helpers', () => {
  it('normalizes host URLs and strips trailing slashes', () => {
    expect(normalizeHostUrl()).toBe('http://127.0.0.1:11434');
    expect(normalizeHostUrl('http://192.168.1.50:11434///')).toBe('http://192.168.1.50:11434');
  });

  it('waits for the model load response body and surfaces a late daemon error', async () => {
    const response = new TransformStream<Uint8Array, Uint8Array>();
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(response.readable));
    try {
      const load = loadOllamaModelDefault('qa');
      const result = expect(load).rejects.toThrow('runner failed');
      const writer = response.writable.getWriter();
      await writer.write(new TextEncoder().encode('{"error":"runner failed"}'));
      await writer.close();
      await result;
    } finally {
      fetch.mockRestore();
    }
  });

  it('infers model sources accurately', () => {
    expect(inferModelSource('qwen2.5-coder:14b')).toBe('ollama-library');
    expect(inferModelSource('hf.co/bartowski/Qwen2.5-14B-Instruct-GGUF:Q4_K_M')).toBe(
      'huggingface'
    );
    expect(inferModelSource('registry.internal.local:5000/team/custom-llm:latest')).toBe(
      'custom'
    );
  });

  it('extracts architecture, parameter count, context length, and capabilities from /api/show', () => {
    const info = parseShowModelResponse('qwen2.5:7b', {
      license: 'Apache-2.0',
      capabilities: ['completion', 'tools'],
      details: {
        family: 'qwen2',
        parameter_size: '7.6B',
        quantization_level: 'Q4_K_M'
      },
      model_info: {
        'general.architecture': 'qwen2',
        'general.parameter_count': 7615616512,
        'qwen2.context_length': 32768
      }
    });

    expect(info.architecture).toBe('qwen2');
    expect(info.parameterCount).toBe(7615616512);
    expect(info.contextLength).toBe(32768);
    expect(info.tunedNumCtx).toBeNull();
    expect(info.capabilities).toEqual(['completion', 'tools']);
  });

  it('extracts baked-in num_ctx, temperature, and num_gpu from /api/show parameters text', () => {
    expect(parseNumCtxFromParameters('temperature 0.7\nnum_ctx    65536\n')).toBe(65536);
    expect(parseNumCtxFromParameters('temperature 0.7')).toBeNull();

    const info = parseShowModelResponse('gemma-4-64k:latest', {
      parameters: 'num_ctx 65536\ntemperature 0.6\nnum_gpu 42',
      model_info: { 'gemma4.context_length': 131072 }
    });
    expect(info.contextLength).toBe(131072);
    expect(info.tunedNumCtx).toBe(65536);
    expect(info.tunedTemperature).toBe(0.6);
    expect(info.tunedNumGpu).toBe(42);
  });
});

describe('Ollama pull stream', () => {
  it.each([
    ['{"error":"manifest not found"}', 'manifest not found'],
    ['{"status":"pulling manifest"}\n', 'before Ollama reported success']
  ])('rejects a failed or incomplete response: %s', async (body, error) => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));
    try {
      await expect(pullOllamaModelStream('test', 'http://localhost', { onChunk: vi.fn() }))
        .rejects.toThrow(error);
    } finally {
      fetch.mockRestore();
    }
  });
});
