import { describe, expect, it } from 'vitest';
import type { ModelSearchResult, ModelVariant } from '@shared/types/providers';
import {
  DEFAULT_DISCOVER_FILTERS,
  filterAndSortSearchResults,
  filterModelVariants
} from './filters';

const SAMPLE_MODELS: ModelSearchResult[] = [
  {
    id: 'qwen3',
    providerId: 'ollama-library',
    name: 'qwen3',
    summary: 'Qwen3 family',
    capabilities: ['tools', 'thinking'],
    popularityScore: 10_000_000,
    minParamBillions: 0.6,
    estimatedFit: {
      level: 'vram',
      label: 'Fits in VRAM',
      estimatedRequiredBytes: 1,
      reason: 'fits'
    }
  },
  {
    id: 'qwen3.8',
    providerId: 'ollama-library',
    name: 'qwen3.8',
    summary: 'Qwen3.8 27B multimodal',
    capabilities: ['vision', 'tools', 'thinking'],
    popularityScore: 7_800_000,
    minParamBillions: 27,
    estimatedFit: {
      level: 'partial',
      label: 'Partial Offload',
      estimatedRequiredBytes: 1,
      reason: 'partial'
    }
  },
  {
    id: 'llama3.3',
    providerId: 'ollama-library',
    name: 'llama3.3',
    summary: 'Llama 3.3 70B',
    capabilities: ['tools'],
    popularityScore: 15_000_000,
    minParamBillions: 70,
    estimatedFit: {
      level: 'too-large',
      label: 'Exceeds Memory',
      estimatedRequiredBytes: 1,
      reason: 'too large'
    }
  }
];

describe('Discover filters', () => {
  it('filters models strictly by Fits in VRAM', () => {
    const out = filterAndSortSearchResults(SAMPLE_MODELS, {
      ...DEFAULT_DISCOVER_FILTERS,
      memoryFit: 'vram'
    });
    expect(out.map((m) => m.id)).toEqual(['qwen3']);
  });

  it('filters models by multiple combined capabilities (AND logic)', () => {
    const out = filterAndSortSearchResults(SAMPLE_MODELS, {
      ...DEFAULT_DISCOVER_FILTERS,
      capabilities: ['tools', 'vision']
    });
    expect(out.map((m) => m.id)).toEqual(['qwen3.8']);
  });

  it('filters by max parameter size and sorts by popularity', () => {
    const out = filterAndSortSearchResults(SAMPLE_MODELS, {
      ...DEFAULT_DISCOVER_FILTERS,
      maxParamBillions: 32,
      sortBy: 'popular'
    });
    expect(out.map((m) => m.id)).toEqual(['qwen3', 'qwen3.8']);
  });

  it('filters expanded variants by exact VRAM fit and quantization family', () => {
    const variants: ModelVariant[] = [
      {
        id: '8b-q4_K_M',
        label: '8b-q4_K_M',
        parameterSize: '8B',
        quantization: 'Q4_K_M',
        pullRef: 'qwen3:8b-q4_K_M',
        fit: { level: 'vram', label: 'Fits in VRAM', estimatedRequiredBytes: 1, reason: '' }
      },
      {
        id: '8b-q8_0',
        label: '8b-q8_0',
        parameterSize: '8B',
        quantization: 'Q8_0',
        pullRef: 'qwen3:8b-q8_0',
        fit: { level: 'vram', label: 'Fits in VRAM', estimatedRequiredBytes: 1, reason: '' }
      },
      {
        id: '32b-q4_K_M',
        label: '32b-q4_K_M',
        parameterSize: '32B',
        quantization: 'Q4_K_M',
        pullRef: 'qwen3:32b-q4_K_M',
        fit: { level: 'partial', label: 'Partial Offload', estimatedRequiredBytes: 1, reason: '' }
      }
    ];

    const out = filterModelVariants(variants, {
      ...DEFAULT_DISCOVER_FILTERS,
      memoryFit: 'vram',
      quantization: 'q4'
    });
    expect(out.map((v) => v.id)).toEqual(['8b-q4_K_M']);
  });
});
