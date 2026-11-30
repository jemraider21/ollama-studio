import { create } from 'zustand';
import { persist } from 'zustand/middleware';

type Capability = 'servers' | 'skills';
type Muted = Record<Capability, string[]>;
interface ChatCapabilities {
  bySession: Record<string, Muted>;
  toggle: (sessionId: string | null, kind: Capability, id: string) => void;
  adoptDraft: (sessionId: string) => void;
  forget: (sessionId: string) => void;
}
const defaults: Muted = { servers: [], skills: [] };
export const mutedFor = (state: ChatCapabilities, sessionId: string | null): Muted =>
  state.bySession[sessionId ?? 'draft'] ?? defaults;

export const useChatCapabilities = create<ChatCapabilities>()(persist((set) => ({
  bySession: {},
  toggle: (sessionId, kind, id) => set(state => {
    const muted = mutedFor(state, sessionId);
    const ids = muted[kind];
    return { bySession: { ...state.bySession, [sessionId ?? 'draft']: {
      ...muted, [kind]: ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]
    } } };
  }),
  adoptDraft: sessionId => set(state => {
    const { draft, ...sessions } = state.bySession;
    return draft ? { bySession: { ...sessions, [sessionId]: draft } } : state;
  }),
  forget: sessionId => set(state => {
    const sessions = { ...state.bySession };
    delete sessions[sessionId];
    return { bySession: sessions };
  })
}), { name: 'chat-muted-capabilities', partialize: state => ({ bySession: state.bySession }) }));
