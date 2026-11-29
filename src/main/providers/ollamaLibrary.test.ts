import { describe, expect, it } from 'vitest';
import {
  parseContextStringToTokens,
  parseOllamaSearchHtml,
  parseOllamaTagsHtml,
  parseSizeStringToBytes
} from './ollamaLibrary';

describe('Ollama Library HTML parser', () => {
  it('parses human-readable size and context strings', () => {
    expect(parseSizeStringToBytes('4.7GB')).toBe(Math.round(4.7 * 1024 ** 3));
    expect(parseSizeStringToBytes('512 MB')).toBe(512 * 1024 ** 2);
    expect(parseSizeStringToBytes('invalid')).toBeUndefined();

    expect(parseContextStringToTokens('256K')).toBe(256 * 1024);
    expect(parseContextStringToTokens('40K context window')).toBe(40 * 1024);
    expect(parseContextStringToTokens('1M')).toBe(1024 * 1024);
  });

  it('extracts model cards, capabilities, pull counts, and summaries from 2026 ollama.com search HTML', () => {
    const sampleHtml = `
      <ul role="list">
        <li class="border-t-[0.5px] border-line">
          <a href="/library/qwen3.8" class="group grid">
            <div>
              <h2 title="qwen3.8"><span>qwen3.8</span></h2>
              <span title="Updated November 8, 2026">3w</span>
            </div>
            <div>
              <span>vision</span><span>tools</span><span>thinking</span>
            </div>
            <p>Qwen3.8 delivers substantial gains across coding and agentic tasks.</p>
            <div>
              <span title="7,775,318 downloads"><span>7.8M</span></span>
              <span><span>13 tags</span></span>
              <span>27b</span>
            </div>
          </a>
        </li>
      </ul>
    `;

    const results = parseOllamaSearchHtml(sampleHtml);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      id: 'qwen3.8',
      providerId: 'ollama-library',
      name: 'qwen3.8',
      summary: 'Qwen3.8 delivers substantial gains across coding and agentic tasks.',
      capabilities: ['vision', 'tools', 'thinking'],
      downloads: '7.8M pulls',
      popularityScore: 7775318,
      parameterSizes: ['27B'],
      minParamBillions: 27,
      updatedAt: 'November 8, 2026'
    });
  });

  it('extracts all tags, exact sizes, quantizations, and context windows from 2026 ollama.com tags HTML', () => {
    const sampleTags = `
      <div class="min-w-full divide-y divide-gray-200">
        <div class="group px-4 py-3">
          <a href="/library/qwen3.8:latest" class="md:hidden">
            <span>qwen3.8:latest</span>
            <span>e118e4d12a70 • 18GB • 256K context window</span>
          </a>
          <div class="hidden md:flex flex-col">
            <div class="grid grid-cols-12 items-center">
              <span class="col-span-6"><a href="/library/qwen3.8:latest">qwen3.8:latest</a></span>
              <p class="col-span-2 text-neutral-500 text-[13px]">18GB</p>
              <p class="col-span-2 text-neutral-500 text-[13px]">256K</p>
            </div>
          </div>
        </div>
        <div class="group px-4 py-3">
          <a href="/library/qwen3.8:27b-q4_K_M" class="md:hidden">
            <span>qwen3.8:27b-q4_K_M</span>
          </a>
          <div class="hidden md:flex flex-col">
            <div class="grid grid-cols-12 items-center">
              <span class="col-span-6"><a href="/library/qwen3.8:27b-q4_K_M">qwen3.8:27b-q4_K_M</a></span>
              <p class="col-span-2 text-neutral-500 text-[13px]">18GB</p>
              <p class="col-span-2 text-neutral-500 text-[13px]">256K</p>
            </div>
          </div>
        </div>
        <div class="group px-4 py-3">
          <a href="/library/qwen3.8:27b-q8_0" class="md:hidden">
            <span>qwen3.8:27b-q8_0</span>
          </a>
          <div class="hidden md:flex flex-col">
            <div class="grid grid-cols-12 items-center">
              <span class="col-span-6"><a href="/library/qwen3.8:27b-q8_0">qwen3.8:27b-q8_0</a></span>
              <p class="col-span-2 text-neutral-500 text-[13px]">30GB</p>
              <p class="col-span-2 text-neutral-500 text-[13px]">256K</p>
            </div>
          </div>
        </div>
      </div>
    `;

    const variants = parseOllamaTagsHtml('qwen3.8', sampleTags);
    expect(variants).toHaveLength(3);
    expect(variants[0]).toMatchObject({
      id: 'latest',
      sizeBytes: 18 * 1024 ** 3,
      contextLength: 256 * 1024,
      pullRef: 'qwen3.8:latest'
    });
    expect(variants[1]).toMatchObject({
      id: '27b-q4_K_M',
      parameterSize: '27B',
      quantization: 'Q4_K_M',
      sizeBytes: 18 * 1024 ** 3,
      contextLength: 256 * 1024,
      pullRef: 'qwen3.8:27b-q4_K_M'
    });
    expect(variants[2]).toMatchObject({
      id: '27b-q8_0',
      parameterSize: '27B',
      quantization: 'Q8_0',
      sizeBytes: 30 * 1024 ** 3,
      pullRef: 'qwen3.8:27b-q8_0'
    });
  });
});
