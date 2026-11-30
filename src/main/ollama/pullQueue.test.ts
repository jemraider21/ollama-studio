import { afterEach, expect, it, vi } from 'vitest';
import { PullQueueManager } from './pullQueue';

const input = {
  modelRef: 'test-model',
  hostUrl: 'http://localhost',
  hostId: 'test-host',
  providerId: 'ollama-library'
};

afterEach(() => vi.restoreAllMocks());

it('reuses an active pull and counts each layer once across repeated progress frames', async () => {
  const frames = [
    { status: 'pulling', digest: 'a', completed: 3, total: 10 },
    { status: 'pulling', digest: 'b', completed: 5, total: 5 },
    { status: 'pulling', digest: 'a', completed: 10 },
    { status: 'pulling', digest: 'b', completed: 5, total: 5 },
    { status: 'verifying' },
    { status: 'success' }
  ];
  const body = frames.map(frame => JSON.stringify(frame)).join('\n');
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));
  const queue = new PullQueueManager();
  const job = queue.startPull(input);
  expect(queue.startPull(input).id).toBe(job.id);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(queue.listJobs()).toMatchObject([{
    status: 'completed', completedBytes: 15, totalBytes: 15, percent: 100
  }]));
});

it('exposes an incomplete pull as failed and allows the same model to be retried', async () => {
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response('{"status":"pulling manifest"}\n'))
    .mockResolvedValueOnce(new Response('{"status":"success"}'));
  const queue = new PullQueueManager();
  const failed = queue.startPull(input);
  await vi.waitFor(() => expect(queue.listJobs()[0]).toMatchObject({
    status: 'error', error: expect.stringContaining('before Ollama reported success')
  }));
  const retry = queue.startPull(input);
  expect(retry.id).not.toBe(failed.id);
  await vi.waitFor(() => expect(queue.listJobs().find(job => job.id === retry.id)?.status)
    .toBe('completed'));
  queue.clearFinishedJobs();
  expect(queue.listJobs()).toEqual([]);
});
