import type { InstalledOllamaModel, ModelRole } from '@shared/types/ollama';

export type LibraryGroupMode = 'type' | 'family' | 'flat';

export type LibraryFilterFacet =
  | 'vision'
  | 'tools'
  | 'thinking'
  | 'reasoning'
  | 'embedding'
  | 'code'
  | 'completion'
  | 'loaded'
  | 'fits-vram'
  | 'tuned';

export const MODEL_ROLE_ORDER: ModelRole[] = [
  'llm',
  'vision',
  'reasoning',
  'embedding',
  'reranker',
  'drafter'
];

export const MODEL_ROLE_META: Record<
  ModelRole,
  { label: string; shortLabel: string; description: string; badgeClass: string }
> = {
  llm: {
    label: 'LLM',
    shortLabel: 'LLM',
    description: 'General-purpose chat, coding, and instruction-following language models',
    badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30'
  },
  vision: {
    label: 'Vision / Multimodal',
    shortLabel: 'Vision',
    description: 'Models capable of understanding image inputs alongside text',
    badgeClass: 'bg-violet-500/15 text-violet-400 border-violet-500/30'
  },
  reasoning: {
    label: 'Reasoning / Thinking',
    shortLabel: 'Reasoning',
    description: 'Chain-of-thought models emitting structured thinking traces',
    badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30'
  },
  embedding: {
    label: 'Text Embedding',
    shortLabel: 'Embedding',
    description: 'Vector embedding models for semantic search and RAG',
    badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
  },
  reranker: {
    label: 'Reranker / Decision',
    shortLabel: 'Reranker',
    description: 'Cross-encoder reranking, classification, and guardrail decision models',
    badgeClass: 'bg-rose-500/15 text-rose-400 border-rose-500/30'
  },
  drafter: {
    label: 'Drafter / Speculative',
    shortLabel: 'Drafter',
    description: 'Lightweight draft models for speculative decoding acceleration',
    badgeClass: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30'
  }
};

export interface CapabilityBadgeStyle {
  id: string;
  label: string;
  className: string;
}

export const CAPABILITY_BADGE_META: Record<string, CapabilityBadgeStyle> = {
  vision: {
    id: 'vision',
    label: 'Vision',
    className: 'bg-violet-500/15 text-violet-400 border-violet-500/30'
  },
  tools: {
    id: 'tools',
    label: 'Tools',
    className: 'bg-blue-500/15 text-blue-400 border-blue-500/30'
  },
  thinking: {
    id: 'thinking',
    label: 'Thinking',
    className: 'bg-amber-500/15 text-amber-400 border-amber-500/30'
  },
  reasoning: {
    id: 'reasoning',
    label: 'Reasoning',
    className: 'bg-orange-500/15 text-orange-400 border-orange-500/30'
  },
  embedding: {
    id: 'embedding',
    label: 'Embedding',
    className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
  },
  code: {
    id: 'code',
    label: 'Code',
    className: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30'
  },
  completion: {
    id: 'completion',
    label: 'Completion',
    className: 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
  },
  reranker: {
    id: 'reranker',
    label: 'Reranker',
    className: 'bg-rose-500/15 text-rose-400 border-rose-500/30'
  },
  drafter: {
    id: 'drafter',
    label: 'Drafter',
    className: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30'
  },
  tuned: {
    id: 'tuned',
    label: 'Tuned Variant',
    className: 'bg-fuchsia-500/15 text-fuchsia-400 border-fuchsia-500/30'
  }
};

export const FILTER_PILL_OPTIONS: Array<{
  id: LibraryFilterFacet;
  label: string;
  group: 'capability' | 'state';
}> = [
  { id: 'vision', label: 'Vision', group: 'capability' },
  { id: 'tools', label: 'Tools', group: 'capability' },
  { id: 'thinking', label: 'Thinking', group: 'capability' },
  { id: 'reasoning', label: 'Reasoning', group: 'capability' },
  { id: 'embedding', label: 'Embedding', group: 'capability' },
  { id: 'code', label: 'Code', group: 'capability' },
  { id: 'completion', label: 'Completion', group: 'capability' },
  { id: 'loaded', label: 'Loaded Only', group: 'state' },
  { id: 'fits-vram', label: 'Fits in VRAM', group: 'state' },
  { id: 'tuned', label: 'Tuned Variants', group: 'state' }
];

export interface ResolvedModelClassification {
  role: ModelRole;
  capabilities: string[];
  displayBadges: CapabilityBadgeStyle[];
  isTunedVariant: boolean;
  familyKey: string;
}

const DISPLAY_BADGE_ORDER = [
  'vision',
  'tools',
  'thinking',
  'reasoning',
  'embedding',
  'code',
  'reranker',
  'drafter',
  'tuned',
  'completion'
];

export function resolveModelClassification(
  model: InstalledOllamaModel
): ResolvedModelClassification {
  const lowerName = model.name.toLowerCase();
  const baseName = lowerName.split(':')[0] ?? lowerName;
  const familyLower = (model.details.family ?? '').toLowerCase();
  const familiesLower = (model.details.families ?? []).map((f) => f.toLowerCase());

  const capSet = new Set<string>(
    (model.capabilities ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean)
  );

  // Client-side fallback heuristics when backend didn't populate capabilities (e.g. Electron)
  if (capSet.size === 0) {
    if (
      baseName.includes('embed') ||
      baseName.includes('bge-m3') ||
      baseName.includes('all-minilm') ||
      familyLower === 'bert' ||
      familyLower === 'nomic-bert'
    ) {
      capSet.add('embedding');
    }
    if (
      baseName.includes('rerank') ||
      baseName.includes('cross-encoder') ||
      baseName.includes('decision') ||
      baseName.includes('shieldgemma') ||
      baseName.includes('llama-guard')
    ) {
      capSet.add('reranker');
    }
    if (
      baseName.includes('draft') ||
      baseName.includes('speculative') ||
      baseName.includes('-eagle') ||
      baseName.includes('-medusa')
    ) {
      capSet.add('drafter');
    }
    if (
      familiesLower.some(
        (f) =>
          ['clip', 'mllama', 'llava', 'qwen2vl', 'qwen25vl', 'qwen3vl', 'gemma3', 'gemma4'].includes(
            f
          ) ||
          f.includes('vision') ||
          f.includes('vl')
      ) ||
      baseName.includes('llava') ||
      baseName.includes('-vl') ||
      baseName.includes('vision')
    ) {
      capSet.add('vision');
    }
    if (
      baseName.includes('deepseek-r1') ||
      baseName.includes('qwq') ||
      baseName.includes('reasoning') ||
      baseName.includes('thinking') ||
      baseName.includes('gpt-oss') ||
      baseName.includes('cogito')
    ) {
      capSet.add('thinking');
      capSet.add('reasoning');
    }
    if (
      baseName.includes('coder') ||
      baseName.includes('codellama') ||
      baseName.includes('codestral') ||
      baseName.includes('devstral') ||
      baseName.includes('starcoder')
    ) {
      capSet.add('code');
    }
  }

  const isTunedVariant =
    model.isTunedVariant ??
    (Boolean(model.details.parent_model && model.details.parent_model !== model.name) ||
      lowerName.includes('-tuned') ||
      /-(32k|64k|128k|256k)$/.test(lowerName));
  if (isTunedVariant) {
    capSet.add('tuned');
  }

  let role: ModelRole;
  if (model.role && MODEL_ROLE_ORDER.includes(model.role)) {
    role = model.role;
  } else if (capSet.has('reranker')) {
    role = 'reranker';
  } else if (capSet.has('drafter')) {
    role = 'drafter';
  } else if (capSet.has('embedding') && !capSet.has('completion') && !capSet.has('tools')) {
    role = 'embedding';
  } else if (capSet.has('vision')) {
    role = 'vision';
  } else if (capSet.has('thinking') || capSet.has('reasoning')) {
    role = 'reasoning';
  } else {
    role = 'llm';
  }

  const capabilities = Array.from(capSet);
  // Hide redundant "completion" badge when richer badges exist, unless it's the only one
  const richCaps = DISPLAY_BADGE_ORDER.filter(
    (id) => id !== 'completion' && capSet.has(id) && CAPABILITY_BADGE_META[id]
  );
  const badgeIds =
    richCaps.length > 0
      ? richCaps
      : capSet.has('completion')
        ? ['completion']
        : [];
  const displayBadges = badgeIds.map((id) => CAPABILITY_BADGE_META[id]);

  // Normalize family key for "Group by Family"
  const rawFamily =
    model.details.family?.trim() ||
    model.architecture?.trim() ||
    baseName.split('/').pop()?.split(/[-_]/)[0] ||
    'other';
  const familyKey = rawFamily.toLowerCase();

  return {
    role,
    capabilities,
    displayBadges,
    isTunedVariant,
    familyKey
  };
}

export function matchesLibraryFilters(
  model: InstalledOllamaModel,
  classified: ResolvedModelClassification,
  search: string,
  activeFacets: LibraryFilterFacet[],
  runningNames: Set<string>
): boolean {
  const q = search.trim().toLowerCase();
  if (q) {
    const matchesText =
      model.name.toLowerCase().includes(q) ||
      (model.details.family?.toLowerCase().includes(q) ?? false) ||
      (model.details.quantization_level?.toLowerCase().includes(q) ?? false) ||
      classified.capabilities.some((c) => c.includes(q)) ||
      MODEL_ROLE_META[classified.role].label.toLowerCase().includes(q);
    if (!matchesText) return false;
  }

  for (const facet of activeFacets) {
    if (facet === 'loaded') {
      if (!runningNames.has(model.name)) return false;
    } else if (facet === 'fits-vram') {
      if (model.fit.level !== 'vram') return false;
    } else if (facet === 'tuned') {
      if (!classified.isTunedVariant) return false;
    } else if (!classified.capabilities.includes(facet)) {
      return false;
    }
  }

  return true;
}

export interface ModelGroupBucket {
  id: string;
  label: string;
  description?: string;
  badgeClass?: string;
  models: Array<{
    model: InstalledOllamaModel;
    classified: ResolvedModelClassification;
  }>;
  totalBytes: number;
}

export function countLibraryFacets(
  items: ModelGroupBucket['models'],
  runningNames: Set<string>
): Map<LibraryFilterFacet, number> {
  return new Map(FILTER_PILL_OPTIONS.map(({ id }) => [
    id,
    items.filter(({ model, classified }) =>
      matchesLibraryFilters(model, classified, '', [id], runningNames)
    ).length
  ]));
}

export function groupInstalledModels(
  items: Array<{
    model: InstalledOllamaModel;
    classified: ResolvedModelClassification;
  }>,
  mode: LibraryGroupMode
): ModelGroupBucket[] {
  if (mode === 'flat') {
    return [
      {
        id: 'all',
        label: 'All Models',
        models: items,
        totalBytes: items.reduce((sum, x) => sum + x.model.size, 0)
      }
    ];
  }

  if (mode === 'type') {
    const byRole = new Map<ModelRole, typeof items>();
    for (const item of items) {
      const list = byRole.get(item.classified.role) ?? [];
      list.push(item);
      byRole.set(item.classified.role, list);
    }
    return MODEL_ROLE_ORDER.filter((role) => (byRole.get(role)?.length ?? 0) > 0).map(
      (role) => {
        const list = byRole.get(role)!;
        const meta = MODEL_ROLE_META[role];
        return {
          id: `role:${role}`,
          label: meta.label,
          description: meta.description,
          badgeClass: meta.badgeClass,
          models: list,
          totalBytes: list.reduce((sum, x) => sum + x.model.size, 0)
        };
      }
    );
  }

  // Group by Family
  const byFamily = new Map<string, typeof items>();
  for (const item of items) {
    const key = item.classified.familyKey;
    const list = byFamily.get(key) ?? [];
    list.push(item);
    byFamily.set(key, list);
  }

  return Array.from(byFamily.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([family, list]) => ({
      id: `family:${family}`,
      label: family.charAt(0).toUpperCase() + family.slice(1),
      models: list,
      totalBytes: list.reduce((sum, x) => sum + x.model.size, 0)
    }));
}
