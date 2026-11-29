import type { HardwareInfo } from '@shared/types/ollama';
import type {
  ModelCapability,
  ModelSearchQuery,
  ModelSearchResult,
  ModelVariant
} from '@shared/types/providers';
import { estimateMemoryFit } from '../hardware/detector';

const OLLAMA_SITE = 'https://ollama.com';
const CACHE_TTL_MS = 5 * 60_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const searchCache = new Map<string, CacheEntry<ModelSearchResult[]>>();
const variantCache = new Map<string, CacheEntry<ModelVariant[]>>();

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '));
}

export function parseSizeStringToBytes(raw: string): number | undefined {
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(KB|MB|GB|TB|B)$/i);
  if (!match) return undefined;
  const value = Number.parseFloat(match[1]);
  const unit = match[2].toUpperCase();
  const multipliers: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4
  };
  return Math.round(value * (multipliers[unit] ?? 1));
}

export function parseOllamaSearchHtml(html: string): ModelSearchResult[] {
  const results: ModelSearchResult[] = [];
  const seen = new Set<string>();

  // Match each model card anchor pointing to /library/<name>
  const cardRegex = /<li[^>]*x-test-model[^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;

  while ((match = cardRegex.exec(html)) !== null) {
    const block = match[1];
    const hrefMatch = block.match(/href="\/library\/([^"/?#]+)"/i);
    if (!hrefMatch) continue;
    const name = decodeHtmlEntities(hrefMatch[1]);
    if (!name || seen.has(name)) continue;
    seen.add(name);

    const summaryMatch = block.match(/<p[^>]*class="[^"]*max-w-lg[^"]*"[^>]*>([\s\S]*?)<\/p>/i)
      ?? block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const summary = summaryMatch ? stripTags(summaryMatch[1]) : '';

    const capabilities: ModelCapability[] = [];
    const capMatches = block.matchAll(/x-test-capability[^>]*>([\s\S]*?)<\/span>/gi);
    for (const capMatch of capMatches) {
      const capText = stripTags(capMatch[1]).toLowerCase();
      if (capText === 'tools' || capText === 'vision' || capText === 'thinking' || capText === 'embedding') {
        if (!capabilities.includes(capText)) capabilities.push(capText);
      }
    }

    const pullsMatch = block.match(/x-test-pull-count[^>]*>([\s\S]*?)<\/span>/i);
    const updatedMatch = block.match(/x-test-updated[^>]*>([\s\S]*?)<\/span>/i);

    results.push({
      id: name,
      providerId: 'ollama-library',
      name,
      summary,
      capabilities,
      downloads: pullsMatch ? stripTags(pullsMatch[1]) : undefined,
      updatedAt: updatedMatch ? stripTags(updatedMatch[1]) : undefined,
      url: `${OLLAMA_SITE}/library/${name}`
    });
  }

  // Fallback parser if x-test-model attribute changes in markup
  if (results.length === 0) {
    const linkRegex = /href="\/library\/([a-z0-9._-]+)"/gi;
    while ((match = linkRegex.exec(html)) !== null) {
      const name = match[1];
      if (!name || seen.has(name)) continue;
      seen.add(name);
      results.push({
        id: name,
        providerId: 'ollama-library',
        name,
        summary: 'Ollama Library model',
        capabilities: [],
        url: `${OLLAMA_SITE}/library/${name}`
      });
    }
  }

  return results;
}

export function parseOllamaTagsHtml(modelName: string, html: string): ModelVariant[] {
  const variants: ModelVariant[] = [];
  const seen = new Set<string>();

  // Match anchors pointing to /library/<model>:<tag>
  const escapedName = modelName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rowRegex = new RegExp(
    `href="\\/library\\/${escapedName}:([^"]+)"[\\s\\S]{0,1200}?(?=href="\\/library\\/${escapedName}:|<\\/section>|$)`,
    'gi'
  );

  let match: RegExpExecArray | null;
  while ((match = rowRegex.exec(html)) !== null) {
    const tag = decodeHtmlEntities(match[1]);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);

    const snippet = match[0];
    const sizeMatch = snippet.match(/(\d+(?:\.\d+)?\s*(?:KB|MB|GB|TB))/i);
    const sizeBytes = sizeMatch ? parseSizeStringToBytes(sizeMatch[1]) : undefined;

    const contextMatch = snippet.match(/(\d+)\s*K\s*context/i);
    const contextLength = contextMatch ? Number.parseInt(contextMatch[1], 10) * 1024 : undefined;

    const paramMatch = tag.match(/(\d+(?:\.\d+)?[bm])/i);
    const quantMatch = tag.match(/(q\d(?:_[a-z0-9]+)*|fp16|bf16)/i);

    variants.push({
      id: tag,
      label: tag,
      parameterSize: paramMatch ? paramMatch[1].toUpperCase() : undefined,
      quantization: quantMatch ? quantMatch[1].toUpperCase() : undefined,
      sizeBytes,
      contextLength,
      pullRef: `${modelName}:${tag}`
    });
  }

  if (variants.length === 0) {
    variants.push({
      id: 'latest',
      label: 'latest',
      pullRef: `${modelName}:latest`
    });
  }

  return variants;
}

export async function searchOllamaLibrary(
  query: ModelSearchQuery
): Promise<ModelSearchResult[]> {
  const q = query.query.trim();
  const capability = query.capabilities?.[0];
  const cacheKey = `${q.toLowerCase()}::${capability ?? ''}`;

  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value.slice(0, query.limit ?? 30);
  }

  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (capability) params.set('c', capability);
  const url = `${OLLAMA_SITE}/search${params.toString() ? `?${params.toString()}` : ''}`;

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'OllamaStudio/0.1 (+https://github.com/jemraider21/ollama-studio)'
    },
    signal: AbortSignal.timeout(8000)
  });

  if (!response.ok) {
    throw new Error(`Ollama Library search failed: HTTP ${response.status}`);
  }

  const html = await response.text();
  const parsed = parseOllamaSearchHtml(html);

  searchCache.set(cacheKey, {
    value: parsed,
    expiresAt: Date.now() + CACHE_TTL_MS
  });

  return parsed.slice(0, query.limit ?? 30);
}

export async function getOllamaLibraryVariants(
  modelName: string,
  hardware: HardwareInfo
): Promise<ModelVariant[]> {
  const cacheKey = modelName.toLowerCase();
  const cached = variantCache.get(cacheKey);

  let variants: ModelVariant[];
  if (cached && Date.now() < cached.expiresAt) {
    variants = cached.value;
  } else {
    const response = await fetch(`${OLLAMA_SITE}/library/${encodeURIComponent(modelName)}/tags`, {
      headers: {
        'User-Agent': 'OllamaStudio/0.1 (+https://github.com/jemraider21/ollama-studio)'
      },
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch tags for "${modelName}": HTTP ${response.status}`);
    }

    const html = await response.text();
    variants = parseOllamaTagsHtml(modelName, html);
    variantCache.set(cacheKey, {
      value: variants,
      expiresAt: Date.now() + CACHE_TTL_MS
    });
  }

  return variants.map((variant) => ({
    ...variant,
    fit: estimateMemoryFit(variant.sizeBytes, hardware)
  }));
}
