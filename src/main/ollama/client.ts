import type { OllamaPingResult } from '@shared/types/ipc';
import type {
  CreateTunedModelInput,
  HardwareInfo,
  InstalledOllamaModel,
  LoadTunedModelInput,
  OllamaModelDetails,
  OllamaModelShowInfo,
  OllamaModelTuningParams,
  RunningOllamaModel
} from '@shared/types/ollama';
import { estimateMemoryFit } from '../hardware/detector';

export const DEFAULT_OLLAMA_HOST = 'http://127.0.0.1:11434';

export function normalizeHostUrl(hostUrl?: string): string {
  return (hostUrl?.trim() || DEFAULT_OLLAMA_HOST).replace(/\/+$/, '');
}

export function inferModelSource(
  name: string
): 'ollama-library' | 'huggingface' | 'custom' {
  const lower = name.toLowerCase();
  if (lower.startsWith('hf.co/') || lower.startsWith('huggingface.co/')) {
    return 'huggingface';
  }
  const slashIndex = lower.indexOf('/');
  if (slashIndex > 0) {
    const firstSegment = lower.slice(0, slashIndex);
    if (firstSegment.includes('.') || firstSegment.includes(':')) {
      return 'custom';
    }
  }
  return 'ollama-library';
}

export function parseNumericParameter(
  parameters: string | undefined,
  key: string
): number | null {
  if (!parameters) return null;
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = parameters.match(new RegExp(`^\\s*${escapedKey}\\s+(-?\\d+(?:\\.\\d+)?)`, 'im'));
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseNumCtxFromParameters(parameters?: string): number | null {
  const val = parseNumericParameter(parameters, 'num_ctx');
  return val !== null && val > 0 ? Math.round(val) : null;
}

export function parseShowModelResponse(
  modelName: string,
  payload: Record<string, unknown>
): OllamaModelShowInfo {
  const details = (payload.details as OllamaModelDetails | undefined) ?? {};
  const modelInfo = (payload.model_info as Record<string, unknown> | undefined) ?? {};
  const capabilities = Array.isArray(payload.capabilities)
    ? payload.capabilities.filter((c): c is string => typeof c === 'string')
    : [];

  let contextLength: number | null = null;
  let parameterCount: number | null = null;
  let architecture: string | null = null;

  for (const [key, value] of Object.entries(modelInfo)) {
    if (key === 'general.architecture' && typeof value === 'string') {
      architecture = value;
    } else if (key === 'general.parameter_count' && typeof value === 'number') {
      parameterCount = value;
    } else if (key.endsWith('.context_length') && typeof value === 'number') {
      contextLength = value;
    }
  }

  const parametersStr =
    typeof payload.parameters === 'string' ? payload.parameters : undefined;

  return {
    name: modelName,
    license: typeof payload.license === 'string' ? payload.license : undefined,
    modelfile: typeof payload.modelfile === 'string' ? payload.modelfile : undefined,
    parameters: parametersStr,
    template: typeof payload.template === 'string' ? payload.template : undefined,
    system: typeof payload.system === 'string' ? payload.system : undefined,
    details,
    capabilities,
    contextLength,
    tunedNumCtx: parseNumCtxFromParameters(parametersStr),
    tunedTemperature: parseNumericParameter(parametersStr, 'temperature'),
    tunedNumGpu: parseNumericParameter(parametersStr, 'num_gpu'),
    parameterCount,
    architecture
  };
}

export async function pingOllamaHost(
  hostUrl?: string,
  headers?: Record<string, string>
): Promise<OllamaPingResult> {
  const target = normalizeHostUrl(hostUrl);
  const started = performance.now();

  try {
    const response = await fetch(`${target}/api/version`, {
      headers,
      signal: AbortSignal.timeout(2500)
    });
    const latencyMs = Math.round(performance.now() - started);

    if (!response.ok) {
      return {
        hostUrl: target,
        connected: false,
        version: null,
        latencyMs,
        error: `HTTP ${response.status} ${response.statusText}`
      };
    }

    const data = (await response.json()) as { version?: string };
    return {
      hostUrl: target,
      connected: true,
      version: data.version ?? 'unknown',
      latencyMs,
      error: null
    };
  } catch (err) {
    return {
      hostUrl: target,
      connected: false,
      version: null,
      latencyMs: null,
      error: err instanceof Error ? err.message : 'Unable to reach Ollama host'
    };
  }
}

export async function listOllamaModels(
  hardware: HardwareInfo,
  hostUrl?: string,
  headers?: Record<string, string>
): Promise<InstalledOllamaModel[]> {
  const target = normalizeHostUrl(hostUrl);
  const response = await fetch(`${target}/api/tags`, {
    headers,
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(`Failed to list models: HTTP ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as {
    models?: Array<{
      name: string;
      model?: string;
      modified_at?: string;
      size?: number;
      digest?: string;
      details?: OllamaModelDetails;
    }>;
  };

  return (data.models ?? []).map((item) => {
    const size = item.size ?? 0;
    return {
      name: item.name,
      model: item.model ?? item.name,
      modified_at: item.modified_at ?? '',
      size,
      digest: item.digest ?? '',
      details: item.details ?? {},
      source: inferModelSource(item.name),
      fit: estimateMemoryFit(size, hardware)
    };
  });
}

export async function showOllamaModel(
  modelName: string,
  hostUrl?: string,
  headers?: Record<string, string>
): Promise<OllamaModelShowInfo> {
  const target = normalizeHostUrl(hostUrl);
  const response = await fetch(`${target}/api/show`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ name: modelName }),
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(`Failed to inspect model "${modelName}": HTTP ${response.status}`);
  }

  const payload = (await response.json()) as Record<string, unknown>;
  return parseShowModelResponse(modelName, payload);
}

export async function listRunningOllamaModels(
  hostUrl?: string,
  headers?: Record<string, string>
): Promise<RunningOllamaModel[]> {
  const target = normalizeHostUrl(hostUrl);
  const response = await fetch(`${target}/api/ps`, {
    headers,
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(`Failed to query running models: HTTP ${response.status}`);
  }

  const data = (await response.json()) as { models?: RunningOllamaModel[] };
  return data.models ?? [];
}

/**
 * Resolves the effective context length for an Ollama model by checking:
 * 1) Active loaded runner in /api/ps (context_length)
 * 2) Baked-in PARAMETER num_ctx in /api/show
 */
export async function resolveEffectiveOllamaContextLength(
  modelName: string,
  hostUrl?: string,
  headers?: Record<string, string>
): Promise<number | null> {
  const cleanName = modelName.trim();
  if (!cleanName) return null;

  try {
    const running = await listRunningOllamaModels(hostUrl, headers);
    const match = running.find(
      (item) => item.name === cleanName || item.model === cleanName
    );
    if (match?.context_length && match.context_length > 0) {
      return match.context_length;
    }
  } catch {
    // Ignore and fall back to /api/show
  }

  try {
    const info = await showOllamaModel(cleanName, hostUrl, headers);
    if (info.tunedNumCtx && info.tunedNumCtx > 0) {
      return info.tunedNumCtx;
    }
  } catch {
    // Ignore if host offline or model unavailable
  }

  return null;
}

async function finishModelRequest(response: Response): Promise<void> {
  const result = await response.json() as { error?: string };
  if (result.error) throw new Error(result.error);
}

export async function loadOllamaModelDefault(
  modelName: string,
  hostUrl?: string,
  headers?: Record<string, string>
): Promise<void> {
  const target = normalizeHostUrl(hostUrl);
  const response = await fetch(`${target}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ model: modelName, prompt: '', stream: false }),
    signal: AbortSignal.timeout(60000)
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(
      `Failed to load "${modelName}" (HTTP ${response.status}): ${bodyText || response.statusText}`
    );
  }
  await finishModelRequest(response);
}

export async function unloadOllamaModel(
  modelName: string,
  hostUrl?: string,
  headers?: Record<string, string>
): Promise<void> {
  const target = normalizeHostUrl(hostUrl);
  const response = await fetch(`${target}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ model: modelName, prompt: '', keep_alive: 0, stream: false }),
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error(`Failed to unload "${modelName}": HTTP ${response.status}`);
  }
  await finishModelRequest(response);
}

export function buildOllamaTuningOptions(
  tuning: OllamaModelTuningParams
): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  if (Number.isFinite(tuning.numCtx) && tuning.numCtx > 0) {
    options.num_ctx = Math.round(tuning.numCtx);
  }
  if (tuning.temperature !== undefined && tuning.temperature !== null) {
    options.temperature = tuning.temperature;
  }
  if (tuning.topP !== undefined && tuning.topP !== null) {
    options.top_p = tuning.topP;
  }
  if (tuning.repeatPenalty !== undefined && tuning.repeatPenalty !== null) {
    options.repeat_penalty = tuning.repeatPenalty;
  }
  if (tuning.numGpu !== undefined && tuning.numGpu !== null) {
    options.num_gpu = Math.round(tuning.numGpu);
  }
  return options;
}

/**
 * Loads or reloads a model in Ollama memory with explicit runtime options (e.g. num_ctx, num_gpu, keep_alive).
 */
export async function loadOllamaModelWithTuning(
  input: LoadTunedModelInput,
  headers?: Record<string, string>
): Promise<void> {
  const target = normalizeHostUrl(input.hostUrl);
  const options = buildOllamaTuningOptions(input.tuning);

  const response = await fetch(`${target}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      model: input.modelName,
      prompt: '',
      stream: false,
      keep_alive: input.tuning.keepAlive || '15m',
      options
    }),
    signal: AbortSignal.timeout(60000)
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(
      `Failed to reload "${input.modelName}" (HTTP ${response.status}): ${bodyText || response.statusText}`
    );
  }
  await finishModelRequest(response);
}

/**
 * Creates a lightweight, zero-copy tuned model alias in Ollama with custom default parameters
 * (e.g. baked-in num_ctx so external OpenAI-compatible harnesses like OpenCode automatically get large context).
 */
export async function createTunedOllamaModel(
  input: CreateTunedModelInput,
  headers?: Record<string, string>
): Promise<{ modelName: string }> {
  const target = normalizeHostUrl(input.hostUrl);
  const newName = input.newModelName.trim();
  if (!newName) {
    throw new Error('New tuned model name is required');
  }

  const parameters = buildOllamaTuningOptions(input.tuning);
  const response = await fetch(`${target}/api/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      model: newName,
      from: input.baseModel,
      parameters,
      stream: false
    }),
    signal: AbortSignal.timeout(30000)
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(
      `Failed to create tuned model "${newName}" (HTTP ${response.status}): ${bodyText || response.statusText}`
    );
  }

  await finishModelRequest(response);
  return { modelName: newName };
}

export async function deleteOllamaModel(
  modelName: string,
  hostUrl?: string,
  headers?: Record<string, string>
): Promise<void> {
  const target = normalizeHostUrl(hostUrl);
  const response = await fetch(`${target}/api/delete`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ name: modelName }),
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error(`Failed to delete "${modelName}": HTTP ${response.status}`);
  }
}

export async function copyOllamaModel(
  source: string,
  destination: string,
  hostUrl?: string,
  headers?: Record<string, string>
): Promise<void> {
  const target = normalizeHostUrl(hostUrl);
  const response = await fetch(`${target}/api/copy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ source, destination }),
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error(`Failed to copy "${source}" to "${destination}": HTTP ${response.status}`);
  }
}

export interface PullProgressChunk {
  status: string;
  digest?: string;
  total?: number;
  completed?: number;
  error?: string;
}

export async function pullOllamaModelStream(
  modelRef: string,
  hostUrl: string,
  options: {
    signal?: AbortSignal;
    headers?: Record<string, string>;
    onChunk: (chunk: PullProgressChunk) => void;
  }
): Promise<void> {
  const target = normalizeHostUrl(hostUrl);
  const response = await fetch(`${target}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    body: JSON.stringify({ name: modelRef, stream: true }),
    signal: options.signal
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(
      `Pull failed with HTTP ${response.status}${bodyText ? `: ${bodyText}` : ''}`
    );
  }

  if (!response.body) {
    throw new Error('Ollama pull response had no stream body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = done ? '' : lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line) as PullProgressChunk;
      if (chunk.error) throw new Error(chunk.error);
      options.onChunk(chunk);
      if (chunk.status === 'success') {
        await reader.cancel();
        return;
      }
    }
    if (done) throw new Error('Pull stream ended before Ollama reported success');
  }
}
