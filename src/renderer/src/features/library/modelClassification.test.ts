import { describe, expect, it } from 'vitest';
import type { InstalledOllamaModel } from '@shared/types/ollama';
import {
  countLibraryFacets,
  groupInstalledModels,
  matchesLibraryFilters,
  resolveModelClassification
} from './modelClassification';

function makeModel(overrides: Partial<InstalledOllamaModel>): InstalledOllamaModel {
  return {
    name: 'llama3.2:3b',
    model: 'llama3.2:3b',
    modified_at: '2026-01-01T00:00:00Z',
    size: 2_000_000_000,
    digest: 'sha256:abc',
    details: { family: 'llama', parameter_size: '3B', quantization_level: 'Q4_K_M' },
    source: 'ollama-library',
    fit: {
      level: 'vram',
      label: 'Fits in VRAM',
      estimatedRequiredBytes: 2_500_000_000,
      reason: 'Fits fully in GPU VRAM'
    },
    ...overrides
  };
}

describe('modelClassification', () => {
  it('classifies all 6 LM Studio-style roles and multi-capability badges', () => {
    const models = [
      makeModel({
        name: 'gemma4:26b-64k',
        details: { family: 'gemma4', families: ['gemma4'] },
        capabilities: ['completion', 'vision', 'tools', 'thinking', 'reasoning', 'tuned'],
        role: 'vision',
        isTunedVariant: true
      }),
      makeModel({
        name: 'nomic-embed-text:latest',
        details: { family: 'nomic-bert' },
        capabilities: ['embedding'],
        role: 'embedding'
      }),
      makeModel({
        name: 'deepseek-r1:14b',
        details: { family: 'qwen2' }
      }),
      makeModel({
        name: 'bge-reranker-v2-m3:latest',
        details: { family: 'bert' }
      }),
      makeModel({
        name: 'qwen2.5-draft:0.5b',
        details: { family: 'qwen2' }
      }),
      makeModel({
        name: 'qwen2.5-coder:7b',
        details: { family: 'qwen2' }
      })
    ];

    const resolved = models.map((m) => ({
      model: m,
      classified: resolveModelClassification(m)
    }));

    expect(resolved[0].classified.role).toBe('vision');
    expect(resolved[0].classified.isTunedVariant).toBe(true);
    expect(resolved[0].classified.capabilities).toEqual(
      expect.arrayContaining(['vision', 'tools', 'thinking', 'reasoning', 'tuned'])
    );
    expect(resolved[1].classified.role).toBe('embedding');
    expect(resolved[2].classified.role).toBe('reasoning');
    expect(resolved[3].classified.role).toBe('reranker');
    expect(resolved[4].classified.role).toBe('drafter');
    expect(resolved[5].classified.role).toBe('llm');
    expect(resolved[5].classified.capabilities).toContain('code');

    const byType = groupInstalledModels(resolved, 'type');
    expect(byType.map((g) => g.id)).toEqual([
      'role:llm',
      'role:vision',
      'role:reasoning',
      'role:embedding',
      'role:reranker',
      'role:drafter'
    ]);

    const byFamily = groupInstalledModels(resolved, 'family');
    expect(byFamily[0].id).toBe('family:qwen2');
    expect(byFamily[0].models).toHaveLength(3);
  });

  it('counts each matching model once even when tuning is also a capability', () => {
    const models = [
      makeModel({ name: 'custom:32k', isTunedVariant: true, capabilities: ['tuned', 'tools'] }),
      makeModel({ name: 'base:latest', capabilities: ['tools'] })
    ];
    const items = models.map(model => ({ model, classified: resolveModelClassification(model) }));
    const counts = countLibraryFacets(items, new Set(['custom:32k']));
    expect(counts.get('tuned')).toBe(1);
    expect(counts.get('loaded')).toBe(1);
    expect(counts.get('tools')).toBe(2);
  });

  it('filters by multi-select capability, loaded state, VRAM fit, and tuned variants', () => {
    const running = new Set(['gemma4:26b-64k']);
    const gemma = makeModel({
      name: 'gemma4:26b-64k',
      capabilities: ['vision', 'tools', 'thinking', 'tuned'],
      role: 'vision',
      isTunedVariant: true,
      fit: { level: 'vram', label: 'Fits in VRAM', estimatedRequiredBytes: 1, reason: '' }
    });
    const bigCpu = makeModel({
      name: 'llama3.3:70b',
      capabilities: ['completion', 'tools'],
      role: 'llm',
      isTunedVariant: false,
      fit: { level: 'cpu', label: 'CPU', estimatedRequiredBytes: 1, reason: '' }
    });

    const gClass = resolveModelClassification(gemma);
    const bClass = resolveModelClassification(bigCpu);

    expect(
      matchesLibraryFilters(gemma, gClass, '', ['vision', 'tools', 'loaded', 'fits-vram', 'tuned'], running)
    ).toBe(true);
    expect(matchesLibraryFilters(bigCpu, bClass, '', ['tools', 'fits-vram'], running)).toBe(false);
    expect(matchesLibraryFilters(bigCpu, bClass, 'tools', ['tools'], running)).toBe(true);
  });
});
