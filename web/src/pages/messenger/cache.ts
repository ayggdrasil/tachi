// Device cache (Telegram-style instant open): the last chats and messages are painted from localStorage before the
// socket answers, then replaced by the server's bootstrap (the server stays the source of truth, incl. privacy projection).
import type { ID, Message } from '../../../../shared/types';
import { getState, hydrateFromCache, subscribe, type LocalMessage } from '../../lib/store';

const KEY = (persona: ID) => `tachi.m.cache.${persona}`;
const PER_ROOM = 30;
const MAX_BYTES = 1_500_000;

interface Snapshot { v: 1; at: number; me: NonNullable<ReturnType<typeof getState>['me']>; users: ReturnType<typeof getState>['users'][string][]; rooms: ReturnType<typeof getState>['rooms']; messages: Record<ID, Message[]> }

/** Paint from cache (returns true when something was hydrated). */
export function hydrate(persona: ID): boolean {
  try {
    const raw = localStorage.getItem(KEY(persona));
    if (!raw) return false;
    const s = JSON.parse(raw) as Snapshot;
    if (s.v !== 1 || s.me?.id !== persona || Date.now() - s.at > 7 * 86400_000) return false;
    hydrateFromCache({ me: s.me, users: s.users, rooms: s.rooms, messages: s.messages });
    return true;
  } catch { return false; }
}

/** Keep the cache fresh while the page is open (debounced; only real, confirmed messages). */
export function persist(persona: ID): () => void {
  let timer: number | undefined;
  const write = () => {
    const st = getState();
    if (st.status !== 'ready' || !st.me || st.me.id !== persona) return;
    const messages: Record<ID, Message[]> = {};
    for (const [rid, list] of Object.entries(st.messages)) {
      messages[rid] = (list as LocalMessage[]).filter(m => !m._pending && !m._failed && !m.deleted).slice(-PER_ROOM);
    }
    const snap: Snapshot = { v: 1, at: Date.now(), me: st.me, users: Object.values(st.users), rooms: st.rooms, messages };
    try {
      const json = JSON.stringify(snap);
      if (json.length < MAX_BYTES) localStorage.setItem(KEY(persona), json);
    } catch { /* quota / private mode: the cache is only a speed-up */ }
  };
  const unsub = subscribe(() => { window.clearTimeout(timer); timer = window.setTimeout(write, 800); });
  const onHide = () => { if (document.visibilityState === 'hidden') write(); };
  document.addEventListener('visibilitychange', onHide);
  return () => { unsub(); window.clearTimeout(timer); document.removeEventListener('visibilitychange', onHide); };
}

export function clearCache(persona: ID): void { try { localStorage.removeItem(KEY(persona)); } catch { /* ignore */ } }
