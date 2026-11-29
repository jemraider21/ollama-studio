import { randomUUID } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import http, { type IncomingMessage, type ServerResponse } from 'http';
import { join } from 'path';
import {
  DEFAULT_PROXY_CONFIG,
  type ProxyConfig,
  type ProxyStatus,
  type TrafficLogEntry
} from '@shared/types/server';
import { resolveXdgPaths } from '../env/runtime';
import { DEFAULT_OLLAMA_HOST, normalizeHostUrl } from '../ollama/client';

type TrafficListener = (logs: TrafficLogEntry[]) => void;

const MAX_TRAFFIC_ENTRIES = 200;
const MAX_BODY_CAPTURE_CHARS = 32_000;

function redactHeaders(
  raw: IncomingMessage['headers']
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    const strVal = Array.isArray(value) ? value.join(', ') : value;
    if (/^(authorization|x-api-key|cookie)$/i.test(key)) {
      result[key] = '••••••••';
    } else {
      result[key] = strVal;
    }
  }
  return result;
}

function classifyEndpoint(path: string): TrafficLogEntry['endpointKind'] {
  if (path.startsWith('/api/')) return 'ollama';
  if (path.startsWith('/v1/')) return 'openai';
  return 'other';
}

function readIncomingBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function extractTokensFromResponseText(text: string): {
  promptTokens: number | null;
  completionTokens: number | null;
} {
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;

  const lines = text.split('\n').reverse();
  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/^data:\s*/, '');
    if (!line || line === '[DONE]' || !line.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(line) as {
        prompt_eval_count?: number;
        eval_count?: number;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      if (typeof parsed.prompt_eval_count === 'number') {
        promptTokens = parsed.prompt_eval_count;
      }
      if (typeof parsed.eval_count === 'number') {
        completionTokens = parsed.eval_count;
      }
      if (parsed.usage) {
        if (typeof parsed.usage.prompt_tokens === 'number') {
          promptTokens = parsed.usage.prompt_tokens;
        }
        if (typeof parsed.usage.completion_tokens === 'number') {
          completionTokens = parsed.usage.completion_tokens;
        }
      }
      if (promptTokens !== null || completionTokens !== null) break;
    } catch {
      // Ignore partial JSON lines
    }
  }

  return { promptTokens, completionTokens };
}

export class InspectingProxyServer {
  private server: http.Server | null = null;
  private config: ProxyConfig;
  private targetHostUrl: string = DEFAULT_OLLAMA_HOST;
  private lastError: string | null = null;
  private logs: TrafficLogEntry[] = [];
  private readonly listeners = new Set<TrafficListener>();
  private readonly configPath: string | null;

  constructor(options: { configDir?: string; persist?: boolean } = {}) {
    if (options.persist === false) {
      this.configPath = null;
      this.config = { ...DEFAULT_PROXY_CONFIG };
    } else {
      const dir = options.configDir ?? resolveXdgPaths().configDir;
      this.configPath = join(dir, 'proxy.json');
      this.config = this.loadConfig();
    }
  }

  private loadConfig(): ProxyConfig {
    if (!this.configPath || !existsSync(this.configPath)) {
      return { ...DEFAULT_PROXY_CONFIG };
    }
    try {
      const parsed = JSON.parse(readFileSync(this.configPath, 'utf-8')) as Partial<ProxyConfig>;
      return { ...DEFAULT_PROXY_CONFIG, ...parsed };
    } catch {
      return { ...DEFAULT_PROXY_CONFIG };
    }
  }

  private saveConfig(): void {
    if (!this.configPath) return;
    const dir = resolveXdgPaths().configDir;
    mkdirSync(dir, { recursive: true });
    writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf-8');
  }

  subscribe(listener: TrafficListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatus(): ProxyStatus {
    const running = Boolean(this.server && this.server.listening);
    const addr = this.server?.address();
    const actualPort =
      addr && typeof addr === 'object' ? addr.port : this.config.port;
    const hostDisplay =
      this.config.bindAddress === '0.0.0.0' ? '127.0.0.1' : this.config.bindAddress;

    return {
      running,
      listenUrl: `http://${hostDisplay}:${actualPort}`,
      targetHostUrl: this.targetHostUrl,
      config: { ...this.config, port: actualPort },
      requestCount: this.logs.length,
      error: this.lastError
    };
  }

  setTargetHostUrl(hostUrl: string): ProxyStatus {
    this.targetHostUrl = normalizeHostUrl(hostUrl);
    return this.getStatus();
  }

  async updateConfig(patch: Partial<ProxyConfig>): Promise<ProxyStatus> {
    const wasRunning = Boolean(this.server?.listening);
    const needsRestart =
      wasRunning &&
      ((patch.port !== undefined && patch.port !== this.config.port) ||
        (patch.bindAddress !== undefined && patch.bindAddress !== this.config.bindAddress));

    this.config = { ...this.config, ...patch };
    this.saveConfig();

    if (needsRestart) {
      await this.stop();
      return this.start(this.targetHostUrl);
    }

    return this.getStatus();
  }

  listLogs(): TrafficLogEntry[] {
    return [...this.logs];
  }

  clearLogs(): void {
    this.logs = [];
    this.emitLogs();
  }

  async start(targetHostUrl?: string): Promise<ProxyStatus> {
    if (targetHostUrl) {
      this.targetHostUrl = normalizeHostUrl(targetHostUrl);
    }
    if (this.server && this.server.listening) {
      return this.getStatus();
    }

    this.lastError = null;
    const srv = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      srv.once('error', (err) => {
        this.lastError = err.message;
        reject(err);
      });
      srv.listen(this.config.port, this.config.bindAddress, () => {
        this.server = srv;
        resolve();
      });
    });

    return this.getStatus();
  }

  async stop(): Promise<ProxyStatus> {
    const srv = this.server;
    this.server = null;
    if (!srv) return this.getStatus();

    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
    return this.getStatus();
  }

  private upsertLog(entry: TrafficLogEntry): void {
    const idx = this.logs.findIndex((item) => item.id === entry.id);
    if (idx >= 0) {
      this.logs[idx] = entry;
    } else {
      this.logs.unshift(entry);
      if (this.logs.length > MAX_TRAFFIC_ENTRIES) {
        this.logs = this.logs.slice(0, MAX_TRAFFIC_ENTRIES);
      }
    }
    this.emitLogs();
  }

  private emitLogs(): void {
    const snapshot = this.listLogs();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private async handleRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    if (this.config.enableCors) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
    }

    const reqPath = req.url ?? '/';
    const method = req.method ?? 'GET';
    const targetUrl = `${this.targetHostUrl}${reqPath}`;
    const startedMs = performance.now();
    const id = randomUUID();

    let rawBodyBuf: Buffer = Buffer.alloc(0);
    if (method !== 'GET' && method !== 'HEAD') {
      rawBodyBuf = await readIncomingBody(req);
    }

    let model: string | null = null;
    let streamed = false;
    let forwardBody: Buffer | undefined =
      rawBodyBuf.length > 0 ? rawBodyBuf : undefined;
    let capturedRequestBody: string | null =
      rawBodyBuf.length > 0
        ? rawBodyBuf.toString('utf-8').slice(0, MAX_BODY_CAPTURE_CHARS)
        : null;

    // Inspect JSON payload for model name, streaming flag, and optional num_ctx injection
    const contentType = String(req.headers['content-type'] ?? '');
    if (rawBodyBuf.length > 0 && contentType.includes('application/json')) {
      try {
        const parsed = JSON.parse(rawBodyBuf.toString('utf-8')) as Record<string, unknown>;
        if (typeof parsed.model === 'string') {
          model = parsed.model;
        }
        if (typeof parsed.stream === 'boolean') {
          streamed = parsed.stream;
        }

        if (
          this.config.injectDefaultNumCtx &&
          this.config.injectDefaultNumCtx > 0 &&
          (reqPath.startsWith('/api/chat') || reqPath.startsWith('/api/generate'))
        ) {
          const opts =
            parsed.options && typeof parsed.options === 'object'
              ? (parsed.options as Record<string, unknown>)
              : {};
          if (opts.num_ctx === undefined) {
            parsed.options = { ...opts, num_ctx: Math.round(this.config.injectDefaultNumCtx) };
            const serialized = JSON.stringify(parsed);
            forwardBody = Buffer.from(serialized, 'utf-8');
            capturedRequestBody = serialized.slice(0, MAX_BODY_CAPTURE_CHARS);
          }
        }
      } catch {
        // Forward non-JSON body untouched
      }
    }

    const entry: TrafficLogEntry = {
      id,
      timestamp: new Date().toISOString(),
      method,
      path: reqPath,
      targetUrl,
      endpointKind: classifyEndpoint(reqPath),
      model,
      status: 'in-flight',
      statusCode: null,
      streamed,
      ttftMs: null,
      latencyMs: null,
      promptTokens: null,
      completionTokens: null,
      requestHeaders: redactHeaders(req.headers),
      requestBody: capturedRequestBody,
      responsePreview: '',
      error: null
    };

    this.upsertLog(entry);

    const upstreamHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (!v) continue;
      const lower = k.toLowerCase();
      if (lower === 'host' || lower === 'content-length' || lower === 'connection') {
        continue;
      }
      upstreamHeaders[k] = Array.isArray(v) ? v.join(', ') : v;
    }

    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const upstreamResponse = await fetch(targetUrl, {
        method,
        headers: upstreamHeaders,
        body: forwardBody ? new Uint8Array(forwardBody) : undefined,
        signal: controller.signal
      });

      const responseHeaders: Record<string, string> = {};
      upstreamResponse.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (lower === 'transfer-encoding' || lower === 'content-encoding' || lower === 'content-length') {
          return;
        }
        responseHeaders[key] = value;
      });
      if (this.config.enableCors) {
        responseHeaders['access-control-allow-origin'] = '*';
      }

      res.writeHead(upstreamResponse.status, responseHeaders);

      let ttftMs: number | null = null;
      let capturedResponse = '';
      const decoder = new TextDecoder();

      if (upstreamResponse.body) {
        const reader = upstreamResponse.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (ttftMs === null) {
            ttftMs = Math.round(performance.now() - startedMs);
          }
          res.write(Buffer.from(value));
          if (capturedResponse.length < MAX_BODY_CAPTURE_CHARS) {
            capturedResponse += decoder.decode(value, { stream: true });
            if (capturedResponse.length > MAX_BODY_CAPTURE_CHARS) {
              capturedResponse = capturedResponse.slice(0, MAX_BODY_CAPTURE_CHARS);
            }
          }
        }
      }

      res.end();

      const latencyMs = Math.round(performance.now() - startedMs);
      const tokens = extractTokensFromResponseText(capturedResponse);

      this.upsertLog({
        ...entry,
        status: upstreamResponse.ok ? 'completed' : 'error',
        statusCode: upstreamResponse.status,
        ttftMs,
        latencyMs,
        promptTokens: tokens.promptTokens,
        completionTokens: tokens.completionTokens,
        responsePreview: capturedResponse,
        error: upstreamResponse.ok
          ? null
          : `Upstream returned HTTP ${upstreamResponse.status}`
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Proxy request failed';
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ error: errorMessage }));
      }

      this.upsertLog({
        ...entry,
        status: 'error',
        statusCode: 502,
        latencyMs: Math.round(performance.now() - startedMs),
        error: errorMessage
      });
    }
  }
}
