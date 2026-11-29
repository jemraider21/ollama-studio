import http from 'http';
import { afterEach, describe, expect, it } from 'vitest';
import { InspectingProxyServer } from './inspectingProxy';

describe('InspectingProxyServer', () => {
  let upstream: http.Server | null = null;
  let proxy: InspectingProxyServer | null = null;

  afterEach(async () => {
    if (proxy) {
      await proxy.stop();
      proxy = null;
    }
    if (upstream) {
      await new Promise<void>((resolve) => upstream!.close(() => resolve()));
      upstream = null;
    }
  });

  it('forwards /api/chat, injects default num_ctx, streams response, and captures token metrics', async () => {
    let seenBody: Record<string, unknown> | null = null;

    upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        seenBody = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as Record<
          string,
          unknown
        >;
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        res.write(
          `${JSON.stringify({ message: { role: 'assistant', content: 'Hello ' }, done: false })}\n`
        );
        res.end(
          `${JSON.stringify({
            message: { role: 'assistant', content: 'world!' },
            done: true,
            prompt_eval_count: 14,
            eval_count: 6
          })}\n`
        );
      });
    });

    await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve));
    const upstreamAddr = upstream.address();
    const upstreamPort =
      upstreamAddr && typeof upstreamAddr === 'object' ? upstreamAddr.port : 0;

    proxy = new InspectingProxyServer({ persist: false });
    await proxy.updateConfig({
      port: 0,
      bindAddress: '127.0.0.1',
      injectDefaultNumCtx: 32768
    });
    const status = await proxy.start(`http://127.0.0.1:${upstreamPort}`);
    expect(status.running).toBe(true);

    const response = await fetch(`${status.listenUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemma-4:latest',
        stream: true,
        messages: [{ role: 'user', content: 'Hi' }]
      })
    });

    expect(response.status).toBe(200);
    const bodyText = await response.text();
    expect(bodyText).toContain('Hello ');
    expect(bodyText).toContain('world!');

    // Verify default num_ctx injection
    expect(seenBody).toMatchObject({
      model: 'gemma-4:latest',
      options: { num_ctx: 32768 }
    });

    const logs = proxy.listLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      method: 'POST',
      path: '/api/chat',
      endpointKind: 'ollama',
      model: 'gemma-4:latest',
      status: 'completed',
      statusCode: 200,
      promptTokens: 14,
      completionTokens: 6
    });
  });
});
