import type { HardwareInfo } from '@shared/types/ollama';
import type {
  ModelCapability,
  ModelSearchQuery,
  ModelSearchResult,
  ModelVariant
} from '@shared/types/providers';
import {
  estimateMemoryFit,
  estimateQ4BytesFromBillions,
  parseParameterSizeToBillions
} from '../hardware/detector';

const HF_API_BASE = 'https://huggingface.co/api';

interface HfModelItem {
  id: string;
  downloads?: number;
  likes?: number;
  lastModified?: string;
  tags?: string[];
  pipeline_tag?: string;
}

interface HfTreeItem {
  type: string;
  path: string;
  size?: number;
  lfs?: {
    size?: number;
  };
}

export function extractGgufQuantization(filename: string): string | undefined {
  const base = filename.replace(/\.gguf$/i, '');
  const match = base.match(
    /(?:[-_.])((?:IQ|Q)\d(?:_[A-Z0-9]+)*|F16|F32|BF16|MXFP4|TQ\d(?:_\d)?)(?:-\d+-of-\d+)?$/i
  );
  return match ? match[1].toUpperCase() : undefined;
}

export function buildHfPullRef(repoId: string, quantization?: string): string {
  if (quantization) {
    return `hf.co/${repoId}:${quantization}`;
  }
  return `hf.co/${repoId}`;
}

export function inferParamSizesFromRepoId(repoId: string): string[] {
  const repoName = repoId.split('/').pop() ?? repoId;
  const matches = Array.from(
    repoName.matchAll(/(?:^|[-_.])(\d+(?:\.\d+)?[bm])(?=$|[-_.])/gi)
  );
  const sizes: string[] = [];
  for (const m of matches) {
    const label = m[1].toUpperCase();
    if (!sizes.includes(label)) sizes.push(label);
  }
  return sizes;
}

function inferHfCapabilities(repoId: string, tags: string[] = []): ModelCapability[] {
  const lower = new Set(tags.map((t) => t.toLowerCase()));
  const lowerName = repoId.toLowerCase();
  const caps: ModelCapability[] = [];
  if (
    lower.has('vision') ||
    lower.has('image-text-to-text') ||
    lower.has('multimodal') ||
    /(?:^|[-_.])(vl|vision)(?=$|[-_.])/.test(lowerName)
  ) {
    caps.push('vision');
  }
  if (
    lower.has('tool-use') ||
    lower.has('function-calling') ||
    lower.has('tools') ||
    lowerName.includes('tool') ||
    lowerName.includes('hermes')
  ) {
    caps.push('tools');
  }
  if (
    lower.has('reasoning') ||
    lower.has('thinking') ||
    /(?:^|[-_.])(r1|qwq|thinking|reasoning)(?=$|[-_.])/.test(lowerName)
  ) {
    caps.push('thinking');
  }
  if (
    lower.has('feature-extraction') ||
    lower.has('sentence-similarity') ||
    lowerName.includes('embed') ||
    /(?:^|[-_.])(bge|e5)(?=$|[-_.])/.test(lowerName)
  ) {
    caps.push('embedding');
  }
  return caps;
}

function formatCompactCount(count?: number): string | undefined {
  if (count === undefined) return undefined;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

export function parseHfGgufTree(
  repoId: string,
  treeItems: HfTreeItem[],
  hardware: HardwareInfo
): ModelVariant[] {
  const ggufFiles = treeItems.filter(
    (item) =>
      item.type === 'file' &&
      item.path.toLowerCase().endsWith('.gguf') &&
      !item.path.toLowerCase().includes('mmproj')
  );

  // Group sharded files (e.g. model-Q4_K_M-00001-of-00003.gguf) by quantization
  const byKey = new Map<
    string,
    { label: string; quantization?: string; totalBytes: number; shards: number }
  >();

  for (const file of ggufFiles) {
    const fileSize = file.lfs?.size ?? file.size ?? 0;
    const quant = extractGgufQuantization(file.path);
    const key = quant ?? file.path;

    const existing = byKey.get(key);
    if (existing) {
      existing.totalBytes += fileSize;
      existing.shards += 1;
    } else {
      byKey.set(key, {
        label: quant ? quant : file.path.split('/').pop() ?? file.path,
        quantization: quant,
        totalBytes: fileSize,
        shards: 1
      });
    }
  }

  return Array.from(byKey.entries())
    .map(([key, entry]) => ({
      id: key,
      label: entry.shards > 1 ? `${entry.label} (${entry.shards} shards)` : entry.label,
      quantization: entry.quantization,
      sizeBytes: entry.totalBytes > 0 ? entry.totalBytes : undefined,
      pullRef: buildHfPullRef(repoId, entry.quantization),
      fit: estimateMemoryFit(entry.totalBytes > 0 ? entry.totalBytes : undefined, hardware)
    }))
    .sort((a, b) => (a.sizeBytes ?? 0) - (b.sizeBytes ?? 0));
}

export async function searchHuggingFaceGguf(
  query: ModelSearchQuery,
  apiToken?: string | null,
  hardware?: HardwareInfo
): Promise<ModelSearchResult[]> {
  const params = new URLSearchParams({
    filter: 'gguf',
    sort: 'downloads',
    direction: '-1',
    limit: String(query.limit ?? 35)
  });

  const q = query.query.trim();
  if (q) {
    params.set('search', q);
  }

  const headers: Record<string, string> = {
    'User-Agent': 'OllamaStudio/0.1'
  };
  if (apiToken) {
    headers.Authorization = `Bearer ${apiToken}`;
  }

  const response = await fetch(`${HF_API_BASE}/models?${params.toString()}`, {
    headers,
    signal: AbortSignal.timeout(8000)
  });

  if (!response.ok) {
    throw new Error(`Hugging Face search failed: HTTP ${response.status}`);
  }

  const items = (await response.json()) as HfModelItem[];
  return items.map((item) => {
    const caps = inferHfCapabilities(item.id, item.tags);
    const downloads = formatCompactCount(item.downloads);
    const parameterSizes = inferParamSizesFromRepoId(item.id);
    const parsedBillions = parameterSizes
      .map((s) => parseParameterSizeToBillions(s))
      .filter((v): v is number => v !== undefined);
    const minParamBillions =
      parsedBillions.length > 0 ? Math.min(...parsedBillions) : undefined;

    return {
      id: item.id,
      providerId: 'huggingface',
      name: item.id,
      summary: item.pipeline_tag
        ? `GGUF · ${item.pipeline_tag} · ${item.likes ?? 0} likes`
        : `GGUF repository · ${item.likes ?? 0} likes`,
      capabilities: caps,
      downloads: downloads ? `${downloads} downloads` : undefined,
      popularityScore: item.downloads,
      updatedAt: item.lastModified ? item.lastModified.slice(0, 10) : undefined,
      parameterSizes: parameterSizes.length > 0 ? parameterSizes : undefined,
      minParamBillions,
      estimatedFit:
        hardware && minParamBillions !== undefined
          ? estimateMemoryFit(estimateQ4BytesFromBillions(minParamBillions), hardware)
          : undefined,
      url: `https://huggingface.co/${item.id}`
    };
  });
}

export async function getHuggingFaceVariants(
  repoId: string,
  hardware: HardwareInfo,
  apiToken?: string | null
): Promise<ModelVariant[]> {
  const headers: Record<string, string> = {
    'User-Agent': 'OllamaStudio/0.1'
  };
  if (apiToken) {
    headers.Authorization = `Bearer ${apiToken}`;
  }

  const encodedRepo = repoId
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');

  const response = await fetch(`${HF_API_BASE}/models/${encodedRepo}/tree/main?recursive=true`, {
    headers,
    signal: AbortSignal.timeout(8000)
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch GGUF files for "${repoId}": HTTP ${response.status}`);
  }

  const items = (await response.json()) as HfTreeItem[];
  const variants = parseHfGgufTree(repoId, items, hardware);

  if (variants.length === 0) {
    return [
      {
        id: 'default',
        label: 'Default (hf.co auto-select)',
        pullRef: `hf.co/${repoId}`,
        fit: estimateMemoryFit(undefined, hardware)
      }
    ];
  }

  return variants;
}
