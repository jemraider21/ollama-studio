import { describe, expect, it } from 'vitest';
import type { HardwareInfo } from '@shared/types/ollama';
import {
  buildHfPullRef,
  extractGgufQuantization,
  parseHfGgufTree
} from './huggingFace';

const GIB = 1024 * 1024 * 1024;

describe('Hugging Face GGUF parser', () => {
  it('extracts standard and sharded quantization names from GGUF filenames', () => {
    expect(extractGgufQuantization('Qwen2.5-14B-Instruct-Q4_K_M.gguf')).toBe('Q4_K_M');
    expect(extractGgufQuantization('DeepSeek-R1-IQ4_XS.gguf')).toBe('IQ4_XS');
    expect(extractGgufQuantization('Llama-3.3-70B-Q4_K_M-00001-of-00004.gguf')).toBe('Q4_K_M');
    expect(extractGgufQuantization('model-f16.gguf')).toBe('F16');
  });

  it('builds native Ollama hf.co pull references', () => {
    expect(buildHfPullRef('bartowski/Qwen2.5-14B-Instruct-GGUF', 'Q4_K_M')).toBe(
      'hf.co/bartowski/Qwen2.5-14B-Instruct-GGUF:Q4_K_M'
    );
    expect(buildHfPullRef('bartowski/Qwen2.5-14B-Instruct-GGUF')).toBe(
      'hf.co/bartowski/Qwen2.5-14B-Instruct-GGUF'
    );
  });

  it('aggregates sharded GGUF files, ignores mmproj, and computes VRAM fit', () => {
    const hw: HardwareInfo = {
      ramTotalBytes: 32 * GIB,
      ramFreeBytes: 24 * GIB,
      totalVramBytes: 16 * GIB,
      gpus: [],
      detectedAt: new Date().toISOString()
    };

    const variants = parseHfGgufTree(
      'bartowski/Qwen2.5-14B-Instruct-GGUF',
      [
        { type: 'file', path: 'README.md', size: 1200 },
        { type: 'file', path: 'mmproj-model-f16.gguf', lfs: { size: 500_000_000 } },
        { type: 'file', path: 'Qwen2.5-14B-Q4_K_M.gguf', lfs: { size: 9 * GIB } },
        {
          type: 'file',
          path: 'Q8_0/Qwen2.5-14B-Q8_0-00001-of-00002.gguf',
          lfs: { size: 8 * GIB }
        },
        {
          type: 'file',
          path: 'Q8_0/Qwen2.5-14B-Q8_0-00002-of-00002.gguf',
          lfs: { size: 8 * GIB }
        }
      ],
      hw
    );

    expect(variants).toHaveLength(2);
    expect(variants[0]).toMatchObject({
      quantization: 'Q4_K_M',
      sizeBytes: 9 * GIB,
      pullRef: 'hf.co/bartowski/Qwen2.5-14B-Instruct-GGUF:Q4_K_M'
    });
    expect(variants[0].fit?.level).toBe('vram');

    expect(variants[1]).toMatchObject({
      quantization: 'Q8_0',
      label: 'Q8_0 (2 shards)',
      sizeBytes: 16 * GIB
    });
    expect(variants[1].fit?.level).toBe('partial');
  });
});
