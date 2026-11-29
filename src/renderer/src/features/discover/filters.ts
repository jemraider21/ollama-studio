import type { MemoryFitEstimate } from '@shared/types/ollama';
import type {
  ModelCapability,
  ModelSearchResult,
  ModelVariant
} from '@shared/types/providers';

export type MemoryFitFilter = 'any' | 'vram' | 'gpu-or-partial' | 'runnable';
export type QuantFilter = 'any' | 'q4' | 'q5-q6' | 'q8' | 'fp16-bf16';
export type DiscoverSortBy = 'default' | 'popular' | 'smallest' | 'name';

export interface DiscoverFilterState {
  memoryFit: MemoryFitFilter;
  capabilities: ModelCapability[];
  maxParamBillions: number | null;
  quantization: QuantFilter;
  sortBy: DiscoverSortBy;
}

export const DEFAULT_DISCOVER_FILTERS: DiscoverFilterState = {
  memoryFit: 'any',
  capabilities: [],
  maxParamBillions: null,
  quantization: 'any',
  sortBy: 'default'
};

export function hasActiveDiscoverFilters(filters: DiscoverFilterState): boolean {
  return (
    filters.memoryFit !== 'any' ||
    filters.capabilities.length > 0 ||
    filters.maxParamBillions !== null ||
    filters.quantization !== 'any' ||
    filters.sortBy !== 'default'
  );
}

export function matchesMemoryFit(
  fit: MemoryFitEstimate | undefined,
  filter: MemoryFitFilter,
  allowUnknown = false
): boolean {
  if (filter === 'any') return true;
  if (!fit || fit.level === 'unknown') return allowUnknown;

  if (filter === 'vram') return fit.level === 'vram';
  if (filter === 'gpu-or-partial') return fit.level === 'vram' || fit.level === 'partial';
  if (filter === 'runnable') {
    return fit.level === 'vram' || fit.level === 'partial' || fit.level === 'cpu';
  }
  return true;
}

export function matchesQuantization(
  variant: ModelVariant,
  filter: QuantFilter
): boolean {
  if (filter === 'any') return true;
  const text = `${variant.quantization ?? ''} ${variant.label}`.toUpperCase();

  if (filter === 'q4') {
    return /(?:^|[-_ ])(?:I?Q4|NVFP4|MXFP4)/.test(text);
  }
  if (filter === 'q5-q6') {
    return /(?:^|[-_ ])I?Q[56]/.test(text);
  }
  if (filter === 'q8') {
    return /(?:^|[-_ ])(?:I?Q8|MXFP8)/.test(text);
  }
  if (filter === 'fp16-bf16') {
    return /(?:^|[-_ ])(?:FP16|F16|BF16|F32)/.test(text);
  }
  return true;
}

function parseVariantBillions(variant: ModelVariant): number | undefined {
  if (!variant.parameterSize) return undefined;
  const match = variant.parameterSize.match(/^(\d+(?:\.\d+)?)([BM])$/i);
  if (!match) return undefined;
  const value = Number.parseFloat(match[1]);
  return match[2].toUpperCase() === 'M' ? value / 1000 : value;
}

export function filterAndSortSearchResults(
  results: ModelSearchResult[],
  filters: DiscoverFilterState
): ModelSearchResult[] {
  const filtered = results.filter((model) => {
    // 1. Multi-select capabilities (AND logic: model must match all selected tooling pills)
    if (filters.capabilities.length > 0) {
      const hasAll = filters.capabilities.every((cap) =>
        model.capabilities.includes(cap)
      );
      if (!hasAll) return false;
    }

    // 2. Max parameter size filter
    if (filters.maxParamBillions !== null) {
      if (
        model.minParamBillions === undefined ||
        model.minParamBillions > filters.maxParamBillions
      ) {
        return false;
      }
    }

    // 3. Hardware memory fit filter (uses Q4 estimate for model's smallest variant)
    if (filters.memoryFit !== 'any') {
      if (!matchesMemoryFit(model.estimatedFit, filters.memoryFit, false)) {
        return false;
      }
    }

    return true;
  });

  if (filters.sortBy === 'default') return filtered;

  return [...filtered].sort((a, b) => {
    if (filters.sortBy === 'popular') {
      return (b.popularityScore ?? -1) - (a.popularityScore ?? -1);
    }
    if (filters.sortBy === 'smallest') {
      const aSize = a.minParamBillions ?? Number.POSITIVE_INFINITY;
      const bSize = b.minParamBillions ?? Number.POSITIVE_INFINITY;
      return aSize - bSize;
    }
    if (filters.sortBy === 'name') {
      return a.name.localeCompare(b.name);
    }
    return 0;
  });
}

export function filterModelVariants(
  variants: ModelVariant[],
  filters: DiscoverFilterState
): ModelVariant[] {
  return variants.filter((variant) => {
    if (!matchesMemoryFit(variant.fit, filters.memoryFit, false)) {
      return false;
    }
    if (!matchesQuantization(variant, filters.quantization)) {
      return false;
    }
    if (filters.maxParamBillions !== null) {
      const billions = parseVariantBillions(variant);
      if (billions !== undefined && billions > filters.maxParamBillions) {
        return false;
      }
    }
    return true;
  });
}
