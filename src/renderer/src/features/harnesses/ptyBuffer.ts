type PtyDataSubscriber = (data: string) => void;

const MAX_BUFFER_CHARS = 200_000;
const buffers = new Map<string, string>();
const subscribers = new Map<string, Set<PtyDataSubscriber>>();

export function pushPtyBufferData(sessionId: string, data: string): void {
  const existing = buffers.get(sessionId) ?? '';
  let next = existing + data;
  if (next.length > MAX_BUFFER_CHARS) {
    next = next.slice(next.length - MAX_BUFFER_CHARS);
  }
  buffers.set(sessionId, next);

  const subs = subscribers.get(sessionId);
  if (subs) {
    for (const cb of subs) {
      cb(data);
    }
  }
}

export function getPtyBufferSnapshot(sessionId: string): string {
  return buffers.get(sessionId) ?? '';
}

export function subscribePtyBuffer(
  sessionId: string,
  cb: PtyDataSubscriber
): () => void {
  let set = subscribers.get(sessionId);
  if (!set) {
    set = new Set();
    subscribers.set(sessionId, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
  };
}

export function clearPtyBuffer(sessionId: string): void {
  buffers.delete(sessionId);
  subscribers.delete(sessionId);
}
