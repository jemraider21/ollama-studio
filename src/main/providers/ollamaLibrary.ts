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
    .replace(/&nbsp;/g, ' ')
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

export function parseContextStringToTokens(raw: string): number | undefined {
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*([KM])(?:\s*context(?:\s*window)?)?$/i);
  if (!match) return undefined;
  const value = Number.parseFloat(match[1]);
  const unit = match[2].toUpperCase();
  return Math.round(value * (unit === 'M' ? 1024 * 1024 : 1024));
}

function parseCompactNumber(raw: string): number | undefined {
  const match = raw.trim().replace(/,/g, '').match(/^(\d+(?:\.\d+)?)\s*([KMB])?/i);
  if (!match) return undefined;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return undefined;
  const suffix = (match[2] ?? '').toUpperCase();
  if (suffix === 'B') return Math.round(value * 1_000_000_000);
  if (suffix === 'M') return Math.round(value * 1_000_000);
  if (suffix === 'K') return Math.round(value * 1_000);
  return Math.round(value);
}

export function parseOllamaSearchHtml(html: string): ModelSearchResult[] {
  const results: ModelSearchResult[] = [];
  const seen = new Set<string>();

  // Parse each <li> model card (works for both 2026 ollama.com markup and legacy x-test-model)
  const liRegex = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;

  while ((match = liRegex.exec(html)) !== null) {
    const block = match[1];
    const hrefMatch = block.match(/href="\/library\/([^"/?#:]+)"/i);
    if (!hrefMatch) continue;

    const name = decodeHtmlEntities(hrefMatch[1]);
    if (!name || seen.has(name)) continue;
    seen.add(name);

    const summaryMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const summary = summaryMatch ? stripTags(summaryMatch[1]) : '';

    // Pull/download count (2026 title="... downloads" or legacy x-test-pull-count)
    let downloads: string | undefined;
    let rawDownloadCountText: string | undefined;
    let popularityScore: number | undefined;
    const downloadTitleMatch = block.match(
      /title="([^"]*)downloads"[^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i
    );
    const legacyPullsMatch = block.match(/x-test-pull-count[^>]*>([\s\S]*?)<\/span>/i);
    if (downloadTitleMatch) {
      const exactTitleCount = parseCompactNumber(downloadTitleMatch[1]);
      const displayCount = stripTags(downloadTitleMatch[2]);
      rawDownloadCountText = displayCount;
      if (displayCount) downloads = `${displayCount} pulls`;
      popularityScore = exactTitleCount ?? parseCompactNumber(displayCount);
    } else if (legacyPullsMatch) {
      const count = stripTags(legacyPullsMatch[1]);
      rawDownloadCountText = count;
      if (count) {
        downloads = count;
        popularityScore = parseCompactNumber(count);
      }
    }

    // Extract known capability pills and parameter size pills (lowercase e.g. "0.6b", "14b", "27b", "135m")
    const capabilities: ModelCapability[] = [];
    const parameterSizes: string[] = [];
    const spanMatches = block.matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gi);
    for (const spanMatch of spanMatches) {
      const text = stripTags(spanMatch[1]);
      const lower = text.toLowerCase();
      if (
        (lower === 'tools' ||
          lower === 'vision' ||
          lower === 'thinking' ||
          lower === 'embedding') &&
        !capabilities.includes(lower)
      ) {
        capabilities.push(lower);
      } else if (
        text !== rawDownloadCountText &&
        /^\d+(?:\.\d+)?[bm]$/.test(text)
      ) {
        const normalizedSize = text.toUpperCase();
        if (!parameterSizes.includes(normalizedSize)) {
          parameterSizes.push(normalizedSize);
        }
      }
    }

    const parsedBillions = parameterSizes
      .map((s) => parseParameterSizeToBillions(s))
      .filter((v): v is number => v !== undefined);
    const minParamBillions =
      parsedBillions.length > 0 ? Math.min(...parsedBillions) : undefined;

    // Updated timestamp (2026 title="Updated ..." or legacy x-test-updated)
    let updatedAt: string | undefined;
    const updatedTitleMatch = block.match(/title="(Updated [^"]+)"/i);
    const legacyUpdatedMatch = block.match(/x-test-updated[^>]*>([\s\S]*?)<\/span>/i);
    if (updatedTitleMatch) {
      updatedAt = decodeHtmlEntities(updatedTitleMatch[1]).replace(/^Updated\s+/i, '');
    } else if (legacyUpdatedMatch) {
      updatedAt = stripTags(legacyUpdatedMatch[1]);
    }

    results.push({
      id: name,
      providerId: 'ollama-library',
      name,
      summary,
      capabilities,
      downloads,
      popularityScore,
      updatedAt,
      parameterSizes: parameterSizes.length > 0 ? parameterSizes : undefined,
      minParamBillions,
      url: `${OLLAMA_SITE}/library/${name}`
    });
  }

  // Fallback parser if <li> markup changes significantly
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

function buildVariantFromSnippet(
  modelName: string,
  tag: string,
  snippet: string
): ModelVariant {
  // Prefer structured desktop grid columns (<p class="col-span-2 ...">18GB</p><p ...>256K</p>)
  const desktopSection = snippet.split(/class="hidden md:flex/i)[1] ?? snippet;
  const colValues = Array.from(
    desktopSection.matchAll(/<p\b[^>]*class="[^"]*col-span-2[^"]*"[^>]*>([\s\S]*?)<\/p>/gi)
  ).map((m) => stripTags(m[1]));

  let sizeBytes: number | undefined;
  let contextLength: number | undefined;

  if (colValues.length >= 1) {
    sizeBytes = parseSizeStringToBytes(colValues[0]);
  }
  if (colValues.length >= 2) {
    contextLength = parseContextStringToTokens(colValues[1]);
  }

  // Fallback to inline mobile/general text (e.g., "5.2GB • 40K context window")
  if (sizeBytes === undefined) {
    const sizeMatch = snippet.match(/\b(\d+(?:\.\d+)?\s*(?:KB|MB|GB|TB))\b/i);
    if (sizeMatch) {
      sizeBytes = parseSizeStringToBytes(sizeMatch[1]);
    }
  }
  if (contextLength === undefined) {
    const ctxMatch = snippet.match(/\b(\d+(?:\.\d+)?\s*[KM])\s*context(?:\s*window)?\b/i);
    if (ctxMatch) {
      contextLength = parseContextStringToTokens(ctxMatch[1]);
    }
  }

  const paramMatch = tag.match(/(?:^|-)(\d+(?:\.\d+)?[bm])(?:-|$)/i);
  const quantMatch = tag.match(
    /(?:^|-)(q\d(?:_[a-z0-9]+)*|iq\d(?:_[a-z0-9]+)*|fp16|bf16|nvfp4|mxfp4|mxfp8)(?:-|$)/i
  );

  return {
    id: tag,
    label: tag,
    parameterSize: paramMatch ? paramMatch[1].toUpperCase() : undefined,
    quantization: quantMatch ? quantMatch[1].toUpperCase() : undefined,
    sizeBytes,
    contextLength,
    pullRef: `${modelName}:${tag}`
  };
}

export function parseOllamaTagsHtml(modelName: string, html: string): ModelVariant[] {
  const variants: ModelVariant[] = [];
  const seen = new Set<string>();
  const escapedName = modelName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tagHrefRegex = new RegExp(`href="\\/library\\/${escapedName}:([^"]+)"`, 'i');

  // Primary strategy: split by ollama.com's tag table row container
  const rowChunks = html.split(/<div\s+class="group px-4 py-3">/i).slice(1);
  for (const chunk of rowChunks) {
    const hrefMatch = chunk.match(tagHrefRegex);
    if (!hrefMatch) continue;
    const tag = decodeHtmlEntities(hrefMatch[1]);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    variants.push(buildVariantFromSnippet(modelName, tag, chunk));
  }

  // Secondary strategy: split directly on tag hrefs (no fragile length cap)
  if (variants.length === 0) {
    const globalHrefRegex = new RegExp(`href="\\/library\\/${escapedName}:([^"]+)"`, 'gi');
    const matches = Array.from(html.matchAll(globalHrefRegex));
    for (let i = 0; i < matches.length; i += 1) {
      const current = matches[i];
      const tag = decodeHtmlEntities(current[1]);
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);

      const start = current.index ?? 0;
      const nextIndex = matches[i + 1]?.index ?? Math.min(html.length, start + 3000);
      const snippet = html.slice(start, Math.min(nextIndex, start + 3000));
      variants.push(buildVariantFromSnippet(modelName, tag, snippet));
    }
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
  query: ModelSearchQuery,
  hardware?: HardwareInfo
): Promise<ModelSearchResult[]> {
  const q = query.query.trim();
  const capability = query.capabilities?.[0];
  const cacheKey = `${q.toLowerCase()}::${capability ?? ''}`;

  const cached = searchCache.get(cacheKey);
  let results: ModelSearchResult[];

  if (cached && Date.now() < cached.expiresAt) {
    results = cached.value;
  } else {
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
    results = parseOllamaSearchHtml(html);

    searchCache.set(cacheKey, {
      value: results,
      expiresAt: Date.now() + CACHE_TTL_MS
    });
  }

  return results.slice(0, query.limit ?? 30).map((item) => ({
    ...item,
    estimatedFit:
      hardware && item.minParamBillions !== undefined
        ? estimateMemoryFit(estimateQ4BytesFromBillions(item.minParamBillions), hardware)
        : undefined
  }));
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
    const response = await fetch(
      `${OLLAMA_SITE}/library/${encodeURIComponent(modelName)}/tags`,
      {
        headers: {
          'User-Agent': 'OllamaStudio/0.1 (+https://github.com/jemraider21/ollama-studio)'
        },
        signal: AbortSignal.timeout(8000)
      }
    );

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
