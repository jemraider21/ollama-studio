import { randomUUID } from 'crypto';
import type { PullJob } from '@shared/types/ollama';
import { pullOllamaModelStream } from './client';

type PullListener = (jobs: PullJob[]) => void;

export class PullQueueManager {
  private readonly jobs = new Map<string, PullJob>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly listeners = new Set<PullListener>();
  private readonly lastEmitByJob = new Map<string, number>();

  subscribe(listener: PullListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  listJobs(): PullJob[] {
    return Array.from(this.jobs.values()).sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt)
    );
  }

  clearFinishedJobs(): void {
    for (const [id, job] of this.jobs.entries()) {
      if (job.status === 'completed' || job.status === 'cancelled' || job.status === 'error') {
        this.jobs.delete(id);
      }
    }
    this.emit();
  }

  startPull(input: {
    modelRef: string;
    hostId: string;
    hostUrl: string;
    providerId: string;
    headers?: Record<string, string>;
  }): PullJob {
    // Prevent duplicate active pulls of the exact same model on the same host
    for (const existing of this.jobs.values()) {
      if (
        existing.modelRef === input.modelRef &&
        existing.hostUrl === input.hostUrl &&
        (existing.status === 'queued' || existing.status === 'pulling' || existing.status === 'verifying')
      ) {
        return existing;
      }
    }

    const id = randomUUID();
    const job: PullJob = {
      id,
      hostId: input.hostId,
      hostUrl: input.hostUrl,
      modelRef: input.modelRef,
      providerId: input.providerId,
      status: 'pulling',
      statusText: 'Starting pull...',
      completedBytes: 0,
      totalBytes: 0,
      percent: 0,
      bytesPerSec: 0,
      startedAt: new Date().toISOString()
    };

    const controller = new AbortController();
    this.jobs.set(id, job);
    this.controllers.set(id, controller);
    this.emit();

    const layers = new Map<string, { completed: number; total: number }>();
    let lastBytes = 0;
    let lastTimestamp = Date.now();

    void pullOllamaModelStream(input.modelRef, input.hostUrl, {
      signal: controller.signal,
      headers: input.headers,
      onChunk: (chunk) => {
        const current = this.jobs.get(id);
        if (!current) return;

        const now = Date.now();
        let completed = current.completedBytes;
        let total = current.totalBytes;
        if (chunk.digest) {
          const previous = layers.get(chunk.digest) ?? { completed: 0, total: 0 };
          const layer = {
            completed: chunk.completed ?? previous.completed,
            total: chunk.total ?? previous.total
          };
          layers.set(chunk.digest, layer);
          completed += layer.completed - previous.completed;
          total += layer.total - previous.total;
        }

        let bytesPerSec = current.bytesPerSec;
        const dtSec = (now - lastTimestamp) / 1000;
        if (dtSec >= 0.4 && completed >= lastBytes) {
          bytesPerSec = Math.round((completed - lastBytes) / dtSec);
          lastBytes = completed;
          lastTimestamp = now;
        }

        const percent =
          total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : current.percent;

        const lowerStatus = chunk.status.toLowerCase();
        const status = lowerStatus.includes('verifying')
          ? 'verifying'
          : lowerStatus === 'success'
            ? 'completed'
            : 'pulling';

        this.jobs.set(id, {
          ...current,
          status,
          statusText: chunk.status,
          digest: chunk.digest ?? current.digest,
          completedBytes: completed,
          totalBytes: total,
          percent: status === 'completed' ? 100 : percent,
          bytesPerSec: status === 'completed' ? 0 : bytesPerSec,
          finishedAt: status === 'completed' ? new Date().toISOString() : undefined
        });

        const lastEmit = this.lastEmitByJob.get(id) ?? 0;
        if (status === 'completed' || now - lastEmit >= 120) {
          this.lastEmitByJob.set(id, now);
          this.emit();
        }
      }
    })
      .then(() => {
        const current = this.jobs.get(id);
        if (current && current.status !== 'cancelled' && current.status !== 'error') {
          this.jobs.set(id, {
            ...current,
            status: 'completed',
            statusText: 'Pull completed',
            percent: 100,
            bytesPerSec: 0,
            finishedAt: new Date().toISOString()
          });
          this.emit();
        }
      })
      .catch((err) => {
        const current = this.jobs.get(id);
        if (!current) return;

        if (controller.signal.aborted) {
          this.jobs.set(id, {
            ...current,
            status: 'cancelled',
            statusText: 'Cancelled',
            bytesPerSec: 0,
            finishedAt: new Date().toISOString()
          });
        } else {
          this.jobs.set(id, {
            ...current,
            status: 'error',
            statusText: 'Pull failed',
            bytesPerSec: 0,
            error: err instanceof Error ? err.message : 'Unknown pull error',
            finishedAt: new Date().toISOString()
          });
        }
        this.emit();
      })
      .finally(() => {
        this.controllers.delete(id);
        this.lastEmitByJob.delete(id);
      });

    return job;
  }

  cancelPull(jobId: string): void {
    const controller = this.controllers.get(jobId);
    if (controller) {
      controller.abort();
    }
  }

  private emit(): void {
    const snapshot = this.listJobs();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
