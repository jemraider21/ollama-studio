import { describe, expect, it } from 'vitest';
import { PtySessionManager } from './ptyManager';

describe('PtySessionManager (Python 3 kernel PTY bridge)', () => {
  it('terminates an interactive shell that ignores SIGTERM when its pane closes', async () => {
    const manager = new PtySessionManager();
    let ready!: () => void;
    let exited!: () => void;
    const started = new Promise<void>((resolve) => { ready = resolve; });
    const stopped = new Promise<void>((resolve) => { exited = resolve; });
    manager.subscribe(event => {
      if (event.data?.includes('READY')) ready();
      if (event.type === 'exit') exited();
    });
    const session = manager.launch({
      projectId: 'fixture', harnessId: 'shell', harnessName: 'Shell',
      modelId: '', providerName: '', cols: 80, rows: 24,
      spec: { command: 'bash', args: ['-c', "trap '' TERM; echo READY; read -r line"],
        env: {}, cwd: process.cwd() }
    });
    try {
      await started;
      manager.killSession(session.sessionId);
      await stopped;
    } finally {
      manager.killAll();
    }
  });

  it('spawns a real PTY with injected env vars, streams output, and reports exit code', async () => {
    const manager = new PtySessionManager();
    let output = '';

    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('PTY test timed out')), 5000);
      manager.subscribe((event) => {
        if (event.type === 'data' && event.data) {
          output += event.data;
        } else if (event.type === 'exit') {
          clearTimeout(timeout);
          resolve(event.exitCode ?? null);
        } else if (event.type === 'error') {
          clearTimeout(timeout);
          reject(new Error(event.error));
        }
      });

      manager.launch({
        projectId: 'p1',
        harnessId: 'shell',
        harnessName: 'Shell',
        modelId: 'qwen3:8b',
        providerName: 'Local Ollama',
        spec: {
          command: 'sh',
          args: ['-c', 'echo "HELLO:$OLLAMA_STUDIO_MODEL"'],
          env: { OLLAMA_STUDIO_MODEL: 'qwen3:8b' },
          cwd: process.cwd()
        },
        cols: 80,
        rows: 24
      });
    });

    expect(exitCode).toBe(0);
    expect(output).toContain('HELLO:qwen3:8b');
    manager.killAll();
  });
});
