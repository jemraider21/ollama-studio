import { describe, expect, it } from 'vitest';
import {
  parseOllamaSearchHtml,
  parseOllamaTagsHtml,
  parseSizeStringToBytes
} from './ollamaLibrary';

describe('Ollama Library HTML parser', () => {
  it('parses human-readable size strings to bytes', () => {
    expect(parseSizeStringToBytes('4.7GB')).toBe(Math.round(4.7 * 1024 ** 3));
    expect(parseSizeStringToBytes('512 MB')).toBe(512 * 1024 ** 2);
    expect(parseSizeStringToBytes('invalid')).toBeUndefined();
  });

  it('extracts model cards, capabilities, and pull counts from search HTML', () => {
    const sampleHtml = `
      <ul>
        <li x-test-model>
          <a href="/library/qwen2.5-coder">
            <h2>qwen2.5-coder</h2>
            <p class="max-w-lg">Code-specific Qwen models for local development.</p>
            <span x-test-capability>tools</span>
            <span x-test-capability>thinking</span>
            <span x-test-pull-count>12.4M</span>
            <span x-test-updated>3 weeks ago</span>
          </a>
        </li>
      </ul>
    `;

    const results = parseOllamaSearchHtml(sampleHtml);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      id: 'qwen2.5-coder',
      providerId: 'ollama-library',
      name: 'qwen2.5-coder',
      summary: 'Code-specific Qwen models for local development.',
      capabilities: ['tools', 'thinking'],
      downloads: '12.4M',
      updatedAt: '3 weeks ago'
    });
  });

  it('extracts tags, sizes, context lengths, and pull refs from tags HTML', () => {
    const sampleTags = `
      <section>
        <div>
          <a href="/library/qwen2.5-coder:14b-instruct-q4_K_M">14b-instruct-q4_K_M</a>
          <span>9.0GB</span>
          <span>32K context window</span>
        </div>
        <div>
          <a href="/library/qwen2.5-coder:7b">7b</a>
          <span>4.7GB</span>
          <span>128K context window</span>
        </div>
      </section>
    `;

    const variants = parseOllamaTagsHtml('qwen2.5-coder', sampleTags);
    expect(variants).toHaveLength(2);
    expect(variants[0]).toMatchObject({
      id: '14b-instruct-q4_K_M',
      parameterSize: '14B',
      quantization: 'Q4_K_M',
      contextLength: 32 * 1024,
      pullRef: 'qwen2.5-coder:14b-instruct-q4_K_M'
    });
    expect(variants[1].pullRef).toBe('qwen2.5-coder:7b');
  });
});
