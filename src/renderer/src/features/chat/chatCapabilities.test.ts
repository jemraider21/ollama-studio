import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

it('keeps muted tools and skills with their chat, including the first message of a draft', async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  });
  vi.stubGlobal('window', { localStorage: globalThis.localStorage });
  const { mutedFor, useChatCapabilities } = await import('./chatCapabilities');
  const { toggle, adoptDraft, forget } = useChatCapabilities.getState();
  toggle(null, 'skills', 'research');
  adoptDraft('first');
  toggle('first', 'servers', 'web');
  toggle('second', 'skills', 'summary');
  vi.resetModules();
  const reloaded = await import('./chatCapabilities');
  expect(reloaded.mutedFor(reloaded.useChatCapabilities.getState(), 'first')).toEqual({
    servers: ['web'], skills: ['research']
  });
  expect(mutedFor(useChatCapabilities.getState(), null).skills).toEqual([]);
  toggle('first', 'skills', 'research');
  forget('first');
  expect(mutedFor(useChatCapabilities.getState(), 'first').servers).toEqual([]);
  expect(mutedFor(useChatCapabilities.getState(), 'second').skills).toEqual(['summary']);
  forget('second');
});
