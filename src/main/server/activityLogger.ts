import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { randomUUID } from 'crypto';
import type {
  ActivityCategory,
  ActivityLevel,
  ActivityLogEntry,
  ActivityStreamState
} from '@shared/types/server';
import { buildHostSpawnCommand } from '../env/runtime';

const MAX_ACTIVITY_ENTRIES = 500;
const MAX_PAYLOAD_CHARS = 16_000;

type ActivityListener = (state: ActivityStreamState) => void;

export function formatLogPayload(value: unknown): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const pretty = JSON.stringify(JSON.parse(trimmed), null, 2);
        return pretty.length > MAX_PAYLOAD_CHARS
          ? `${pretty.slice(0, MAX_PAYLOAD_CHARS)}\n… [truncated]`
          : pretty;
      } catch {
        // Return raw text if not valid JSON
      }
    }
    return value.length > MAX_PAYLOAD_CHARS
      ? `${value.slice(0, MAX_PAYLOAD_CHARS)}\n… [truncated]`
      : value;
  }

  try {
    const pretty = JSON.stringify(
      value,
      (_key, val: unknown) => {
        if (typeof val === 'string' && val.length > 4000) {
          return `${val.slice(0, 4000)}… [${val.length} chars]`;
        }
        return val;
      },
      2
    );
    return pretty.length > MAX_PAYLOAD_CHARS
      ? `${pretty.slice(0, MAX_PAYLOAD_CHARS)}\n… [truncated]`
      : pretty;
  } catch {
    return String(value);
  }
}

export function inferOllamaLogLevel(line: string): ActivityLevel {
  const lower = line.toLowerCase();
  if (
    lower.includes('level=error') ||
    lower.includes(' error:') ||
    lower.includes('failed') ||
    lower.includes('out of memory') ||
    /\b5\d{2}\b/.test(line)
  ) {
    return 'error';
  }
  if (lower.includes('level=warn') || lower.includes('warn:') || /\b4\d{2}\b/.test(line)) {
    return 'warn';
  }
  if (lower.includes('level=debug') || lower.includes('debug:')) {
    return 'debug';
  }
  return 'info';
}

export class ActivityLogger {
  private entries: ActivityLogEntry[] = [];
  private readonly listeners = new Set<ActivityListener>();
  private journalProc: ChildProcessWithoutNullStreams | null = null;
  private systemTailError: string | null = null;

  subscribe(listener: ActivityListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): ActivityStreamState {
    return {
      entries: [...this.entries],
      tailingSystemOllama: Boolean(
        this.journalProc && !this.journalProc.killed && this.journalProc.exitCode === null
      ),
      systemTailError: this.systemTailError
    };
  }

  log(input: {
    category: ActivityCategory;
    level?: ActivityLevel;
    model?: string | null;
    message: string;
    detail?: string;
    payloadLabel?: string;
    payload?: unknown;
  }): ActivityLogEntry {
    const formattedPayload =
      input.payload !== undefined && input.payload !== null
        ? formatLogPayload(input.payload)
        : undefined;

    const entry: ActivityLogEntry = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      category: input.category,
      level: input.level ?? 'info',
      model: input.model ?? null,
      message: input.message,
      detail: input.detail,
      payloadLabel: input.payloadLabel,
      payload: formattedPayload
    };

    this.entries.push(entry);
    if (this.entries.length > MAX_ACTIVITY_ENTRIES) {
      this.entries = this.entries.slice(-MAX_ACTIVITY_ENTRIES);
    }

    this.emit();
    return entry;
  }

  clear(): ActivityStreamState {
    this.entries = [];
    this.emit();
    return this.getState();
  }

  startSystemOllamaTail(): ActivityStreamState {
    if (this.journalProc && this.journalProc.exitCode === null) {
      return this.getState();
    }

    this.systemTailError = null;
    const hostCmd = buildHostSpawnCommand('journalctl', [
      '-u',
      'ollama',
      '-f',
      '-n',
      '25',
      '--no-pager',
      '-o',
      'cat'
    ]);

    try {
      const child = spawn(hostCmd.command, hostCmd.args, {
        stdio: ['pipe', 'pipe', 'pipe']
      });
      this.journalProc = child;

      this.log({
        category: 'ollama',
        level: 'info',
        message: 'Attached live tail to host ollama.service journal logs'
      });

      let stdoutBuf = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf-8');
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop() ?? '';
        for (const raw of lines) {
          const trimmed = raw.trim();
          if (!trimmed) continue;
          this.log({
            category: 'ollama',
            level: inferOllamaLogLevel(trimmed),
            message: trimmed
          });
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        const msg = chunk.toString('utf-8').trim();
        if (msg) {
          this.systemTailError = msg;
          this.log({
            category: 'ollama',
            level: 'warn',
            message: `journalctl: ${msg}`
          });
        }
      });

      child.on('error', (err) => {
        this.systemTailError = err.message;
        if (this.journalProc === child) {
          this.journalProc = null;
        }
        this.log({
          category: 'ollama',
          level: 'warn',
          message: `Unable to tail host ollama.service logs: ${err.message}`
        });
      });

      child.on('close', (code) => {
        if (this.journalProc === child) {
          this.journalProc = null;
        }
        if (code && code !== 0 && code !== 143) {
          this.systemTailError = `journalctl exited with code ${code}`;
        }
        this.emit();
      });
    } catch (err) {
      this.systemTailError =
        err instanceof Error ? err.message : 'Failed to start journalctl tail';
      this.journalProc = null;
    }

    this.emit();
    return this.getState();
  }

  stopSystemOllamaTail(): ActivityStreamState {
    const child = this.journalProc;
    this.journalProc = null;
    if (child) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore already exited
      }
      this.log({
        category: 'ollama',
        level: 'info',
        message: 'Detached live tail from host ollama.service logs'
      });
    }
    this.emit();
    return this.getState();
  }

  dispose(): void {
    const child = this.journalProc;
    this.journalProc = null;
    if (child) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
