// Client state store (no external lib): bootstrap via `hello`, then live socket deltas.
// FROZEN API — pages use: initTachi(userId), useTachi(selector), tachi.* commands.
import { useSyncExternalStore } from 'react';
import type {
  ApiKeyResult, ReplyRef, SendAck,
  Artifact, ArtifactPatch, Bootstrap, Locale, Contact, DemoState, GraphDelta, GraphEdge, GraphNode, HealthSummary, ID,
  Memory, Message, ModelKey, ModelState, Poll, Presence, PrivacyCategory, PrivacySettings, ProactiveKind, Room,
  TaskActionKind, TaskStatus, Trip, User, Visibility,
} from '../../../shared/types';
import { getSocket, uploadPhoto } from './socket';

export interface TachiState {
  status: 'idle' | 'connecting' | 'ready' | 'error';
  error?: string;
  meId: ID | null;
  me: User | null;
  users: Record<ID, User>;
  contacts: Contact[];
  rooms: Room[];
  messages: Record<ID, Message[]>;
  memories: Memory[];
  artifacts: Record<ID, Artifact>;
  polls: Record<ID, Poll>;
  trips: Record<ID, Trip>;
  privacy: PrivacySettings | null;
  health: HealthSummary | null;
  models: ModelState | null;
  demo: DemoState | null;
  presence: Presence;
  graph: { nodes: Record<ID, GraphNode>; edges: Record<ID, GraphEdge> };
  /** ids of graph nodes/edges that arrived in the last delta (for highlight animation) */
  freshGraphIds: ID[];
  typing: Record<ID, { userId: ID; until: number }>;
  toasts: { id: number; text: string }[];
  /** bumps on every message:new — useful for scroll effects */
  messageTick: number;
  /** product language (from the server); before bootstrap: ?lang= or the browser language */
  locale: Locale;
  // ── messenger (additive) ──
  /** room id → older messages exist on the server (room:history) */
  hasMore: Record<ID, boolean>;
  /** the store was filled from the device cache and the server has not answered yet */
  cached: boolean;
}

/** Client-only flags on optimistic messages. */
export type LocalMessage = Message & { _pending?: boolean; _failed?: boolean; _localUrl?: string };

const initial: TachiState = {
  status: 'idle', meId: null, me: null, users: {}, contacts: [], rooms: [], messages: {}, memories: [],
  artifacts: {}, polls: {}, trips: {}, privacy: null, health: null, models: null, demo: null,
  presence: { claimed: [], online: [] }, graph: { nodes: {}, edges: {} }, freshGraphIds: [], typing: {},
  toasts: [], messageTick: 0, locale: initialLocale(), hasMore: {}, cached: false,
};

function initialLocale(): Locale {
  try {
    const q = new URLSearchParams(window.location.search).get('lang');
    if (q === 'en' || q === 'ko') return q;
    return (navigator.language || '').toLowerCase().startsWith('ko') ? 'ko' : 'en';
  } catch { return 'en'; }
}

let state: TachiState = initial;
const listeners = new Set<() => void>();

function set(patch: Partial<TachiState> | ((s: TachiState) => Partial<TachiState>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach(l => l());
}

export function getState(): TachiState { return state; }
/** Non-React subscription (messenger cache writer). */
export function subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; }

export function useTachi<T>(selector: (s: TachiState) => T): T {
  return useSyncExternalStore(
    cb => { listeners.add(cb); return () => listeners.delete(cb); },
    () => selector(state),
    () => selector(state),
  );
}

function byId<T extends { id: ID }>(list: T[]): Record<ID, T> {
  return Object.fromEntries(list.map(x => [x.id, x]));
}

function upsertList<T extends { id: ID }>(list: T[], item: T): T[] {
  const i = list.findIndex(x => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice(); next[i] = item; return next;
}

function mergeGraph(g: TachiState['graph'], d: GraphDelta): TachiState['graph'] {
  return {
    nodes: { ...g.nodes, ...byId(d.nodes) },
    edges: { ...g.edges, ...byId(d.edges) },
  };
}

function applyBootstrap(b: Bootstrap) {
  // optimistic messages not yet confirmed survive a reconnect (they are re-sent by their own ack/timeout logic)
  const messages: Record<ID, Message[]> = { ...b.messages };
  for (const [rid, list] of Object.entries(state.messages)) {
    const local = (list as LocalMessage[]).filter(m => m._pending || m._failed);
    if (local.length && messages[rid]) messages[rid] = [...messages[rid].filter(m => !local.some(l => l.clientId && l.clientId === m.clientId)), ...local];
  }
  const hasMore: Record<ID, boolean> = {};
  for (const [rid, list] of Object.entries(b.messages)) hasMore[rid] = list.length >= (helloLimit ?? 200);
  set({
    status: 'ready', error: undefined, meId: b.me.id, me: b.me, users: byId(b.users), contacts: b.contacts, cached: false, hasMore,
    rooms: b.rooms, messages, memories: b.memories, artifacts: byId(b.artifacts), polls: byId(b.polls),
    trips: byId(b.trips), privacy: b.privacy, health: b.health, models: b.models, demo: b.demo, presence: b.presence,
    graph: mergeGraph({ nodes: {}, edges: {} }, b.graph), freshGraphIds: [], typing: {},
    locale: b.locale ?? b.demo?.locale ?? state.locale,
  });
  try { document.documentElement.lang = b.locale ?? 'en'; } catch { /* ignore */ }
}

let wired = false;
let currentUser: ID | null = null;
/** messenger: messages per room in the bootstrap (older ones are paged in with room:history) */
let helloLimit: number | undefined;
export function setHelloLimit(n: number | undefined): void { helloLimit = n; }

let helloSeq = 0;
function hello() {
  if (!currentUser) return;
  const seq = ++helloSeq;
  set({ status: 'connecting' });
  // No ack within 8s → recoverable error state (the retry button calls initTachi(id, true)).
  const timer = setTimeout(() => { if (seq === helloSeq && state.status === 'connecting') set({ status: 'error', error: '서버 응답이 없어요' }); }, 8000);
  getSocket().timeout(8000).emit('hello', { userId: currentUser, assisted: isEmbedded(), key: directorKey(), ...(helloLimit ? { limit: helloLimit } : {}) }, (err: Error | null, res: Bootstrap | { error: string }) => {
    clearTimeout(timer);
    if (seq !== helloSeq) return;
    if (err) set({ status: 'error', error: '서버 응답이 없어요' });
    else if ('error' in res) set({ status: 'error', error: res.error });
    else applyBootstrap(res);
  });
}

function wire() {
  if (wired) return;
  wired = true;
  const s = getSocket();
  s.on('connect', hello);
  s.on('disconnect', () => set({ status: 'connecting' }));
  s.on('connect_error', () => { if (state.status !== 'ready') set({ status: 'error', error: '서버에 연결하지 못했어요' }); });
  s.on('reset', hello);
  s.on('message:new', m => set(st => {
    const list = st.messages[m.roomId] ?? [];
    // my own optimistic bubble is swapped in place (no jump, no duplicate)
    const i = m.clientId ? list.findIndex(x => x.clientId === m.clientId) : -1;
    const next = i >= 0 ? list.map((x, j) => (j === i ? m : x)).filter((x, j) => j === i || x.id !== m.id) : [...list.filter(x => x.id !== m.id), m];
    return {
    messages: { ...st.messages, [m.roomId]: next },
    rooms: st.rooms.map(r => (r.id === m.roomId ? { ...r, lastMessageAt: m.createdAt, reads: m.senderId !== 'system' ? { ...r.reads, [m.senderId]: m.createdAt } : r.reads } : r)),
    typing: Object.fromEntries(Object.entries(st.typing).filter(([rid, t]) => !(rid === m.roomId && t.userId === m.senderId))),
    messageTick: st.messageTick + 1,
  }; }));
  s.on('room:read', ({ roomId, userId, at }) => set(st => ({
    rooms: st.rooms.map(r => (r.id === roomId && !((r.reads?.[userId] ?? '') >= at) ? { ...r, reads: { ...r.reads, [userId]: at } } : r)),
  })));
  s.on('message:update', m => set(st => ({
    messages: { ...st.messages, [m.roomId]: (st.messages[m.roomId] ?? []).map(x => (x.id === m.id ? m : x)) },
  })));
  s.on('typing', ({ roomId, userId }) => set(st => ({ typing: { ...st.typing, [roomId]: { userId, until: Date.now() + 6000 } } })));
  // a room that appears live has no older history than what arrives live
  s.on('room:upsert', r => set(st => ({ rooms: upsertList(st.rooms, r), hasMore: r.id in st.hasMore ? st.hasMore : { ...st.hasMore, [r.id]: false } })));
  s.on('user:upsert', u => set(st => ({ users: { ...st.users, [u.id]: u }, me: st.meId === u.id ? u : st.me })));
  s.on('contact:upsert', c => set(st => ({ contacts: upsertList(st.contacts, c) })));
  s.on('memory:upsert', m => set(st => ({ memories: upsertList(st.memories, m) })));
  s.on('memory:remove', ({ memoryId }) => set(st => ({ memories: st.memories.filter(m => m.id !== memoryId) })));
  s.on('graph:replace', d => set({ graph: mergeGraph({ nodes: {}, edges: {} }, d), freshGraphIds: [] }));
  s.on('graph:delta', d => set(st => ({ graph: mergeGraph(st.graph, d), freshGraphIds: [...d.nodes.map(n => n.id), ...d.edges.map(e => e.id)] })));
  s.on('artifact:upsert', a => set(st => ({ artifacts: { ...st.artifacts, [a.id]: a } })));
  s.on('poll:upsert', p => set(st => ({ polls: { ...st.polls, [p.id]: p } })));
  s.on('trip:upsert', t => set(st => ({ trips: { ...st.trips, [t.id]: t } })));
  s.on('privacy:update', privacy => set({ privacy }));
  s.on('health:update', health => set({ health }));
  s.on('model:update', models => set({ models }));
  s.on('demo:update', demo => set(st => ({ demo, locale: demo.locale ?? st.locale })));
  s.on('presence:update', presence => set({ presence }));
  let toastId = 0;
  s.on('toast', ({ text }) => {
    const id = ++toastId;
    set(st => ({ toasts: [...st.toasts, { id, text }] }));
    setTimeout(() => set(st => ({ toasts: st.toasts.filter(t => t.id !== id) })), 3200);
  });
  // expire typing indicators
  setInterval(() => {
    const now = Date.now();
    const t = state.typing;
    if (Object.values(t).some(x => x.until < now)) {
      set({ typing: Object.fromEntries(Object.entries(t).filter(([, x]) => x.until >= now)) });
    }
  }, 1000);
}

/** Connect this page as a persona. Safe to call repeatedly; switching persona re-bootstraps; `force` retries after an error. */
export function initTachi(userId: ID, force = false) {
  wire();
  if (currentUser === userId && state.status !== 'idle' && !(force || state.status === 'error')) return;
  currentUser = userId;
  const s = getSocket();
  if (s.connected) hello();
  else { set({ status: 'connecting' }); s.connect(); }
}

// ── Messenger helpers ───────────────────────────────────────────────────────
const newClientId = (): string => `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
function patchLocal(roomId: ID, clientId: string, patch: Partial<LocalMessage>) {
  set(st => ({ messages: { ...st.messages, [roomId]: (st.messages[roomId] ?? []).map(x => (x.clientId === clientId && (x as LocalMessage)._pending !== undefined ? { ...x, ...patch } : x)) } }));
}
function emitSend(roomId: ID, clientId: string, p: { text?: string; photoUrl?: string; replyToId?: ID }) {
  (getSocket().timeout(10000) as unknown as { emit: (ev: 'message:send', p: unknown, cb: (err: Error | null, r?: SendAck) => void) => void })
    .emit('message:send', { roomId, clientId, ...p }, (err, r) => {
      if (err || !r?.ok) { patchLocal(roomId, clientId, { _pending: false, _failed: true }); return; }
      // the echo usually arrives first and already replaced the bubble; otherwise confirm it in place
      patchLocal(roomId, clientId, { id: r.id!, createdAt: r.createdAt!, _pending: false, _failed: false });
    });
}
function writeAck(ev: 'message:edit' | 'message:delete' | 'message:react', p: unknown): Promise<SendAck> {
  return new Promise(resolve => {
    (getSocket().timeout(8000) as unknown as { emit: (ev: string, p: unknown, cb: (err: Error | null, r?: SendAck) => void) => void })
      .emit(ev, p, (err, r) => resolve(err ? { ok: false, error: 'timeout' } : (r ?? { ok: false })));
  });
}

/** Fill the store from the device cache so the messenger paints instantly; the server bootstrap replaces it. */
export function hydrateFromCache(c: { me: User; users: User[]; rooms: Room[]; messages: Record<ID, Message[]> }): void {
  if (state.status === 'ready') return;
  set({ me: c.me, meId: c.me.id, users: byId(c.users), rooms: c.rooms, messages: c.messages, cached: true });
}

// ── Commands ────────────────────────────────────────────────────────────────
export const tachi = {
  /** Optimistic send (messenger): the bubble appears now, is confirmed by the ack/echo, and can be retried if it failed. */
  sendMessage(roomId: ID, text: string, opts: { replyTo?: Message } = {}): string | undefined {
    const t = text.trim();
    const me = state.meId;
    if (!t || !me) return undefined;
    const clientId = newClientId();
    const replyTo: ReplyRef | undefined = opts.replyTo ? { id: opts.replyTo.id, senderId: opts.replyTo.senderId, kind: opts.replyTo.kind, text: opts.replyTo.text.slice(0, 140) } : undefined;
    const local: LocalMessage = { id: clientId, clientId, roomId, senderId: me, kind: 'text', text: t, createdAt: new Date().toISOString(), _pending: true, ...(replyTo ? { replyTo } : {}) };
    set(st => ({ messages: { ...st.messages, [roomId]: [...(st.messages[roomId] ?? []), local] }, messageTick: st.messageTick + 1 }));
    emitSend(roomId, clientId, { text: t, replyToId: opts.replyTo?.id });
    return clientId;
  },
  /** Optimistic photo: local preview right away, upload, then send. */
  async sendPhotoMessage(roomId: ID, file: File | Blob): Promise<void> {
    const me = state.meId;
    if (!me) return;
    const clientId = newClientId();
    const localUrl = URL.createObjectURL(file);
    const local: LocalMessage = { id: clientId, clientId, roomId, senderId: me, kind: 'photo', text: '', payload: { type: 'photo', url: localUrl }, createdAt: new Date().toISOString(), _pending: true, _localUrl: localUrl };
    set(st => ({ messages: { ...st.messages, [roomId]: [...(st.messages[roomId] ?? []), local] }, messageTick: st.messageTick + 1 }));
    try { emitSend(roomId, clientId, { photoUrl: await uploadPhoto(file) }); }
    catch { patchLocal(roomId, clientId, { _pending: false, _failed: true }); }
  },
  retryMessage(roomId: ID, clientId: string) {
    const m = (state.messages[roomId] ?? []).find(x => x.clientId === clientId) as LocalMessage | undefined;
    if (!m || !m._failed || m.kind !== 'text') return;
    patchLocal(roomId, clientId, { _failed: false, _pending: true });
    emitSend(roomId, clientId, { text: m.text, replyToId: m.replyTo?.id });
  },
  discardMessage(roomId: ID, clientId: string) {
    set(st => ({ messages: { ...st.messages, [roomId]: (st.messages[roomId] ?? []).filter(x => !(x.clientId === clientId && ((x as LocalMessage)._failed || (x as LocalMessage)._pending))) } }));
  },
  editMessage(messageId: ID, text: string) { return writeAck('message:edit', { messageId, text }); },
  deleteMessage(messageId: ID) { return writeAck('message:delete', { messageId }); },
  /** Optimistic reaction toggle (the server's update overwrites it a moment later). */
  react(roomId: ID, messageId: ID, emoji: string) {
    const me = state.meId;
    if (me) {
      set(st => ({ messages: { ...st.messages, [roomId]: (st.messages[roomId] ?? []).map(m => {
        if (m.id !== messageId) return m;
        const had = m.reactions?.[emoji]?.includes(me);
        const next: Record<string, ID[]> = {};
        for (const [e, ids] of Object.entries(m.reactions ?? {})) { const left = ids.filter(id => id !== me); if (left.length) next[e] = left; }
        if (!had) next[emoji] = [...(next[emoji] ?? []), me];
        return { ...m, reactions: Object.keys(next).length ? next : undefined };
      }) } }));
    }
    return writeAck('message:react', { messageId, emoji });
  },
  /** Tell the room I've read it (local first, so badges clear instantly). */
  markRead(roomId: ID) {
    const me = state.meId;
    const room = state.rooms.find(r => r.id === roomId);
    const last = [...(state.messages[roomId] ?? [])].reverse().find(m => !(m as LocalMessage)._pending && !(m as LocalMessage)._failed);
    if (!me || !room || !last || (room.reads?.[me] ?? '') >= last.createdAt) return;
    set(st => ({ rooms: st.rooms.map(r => (r.id === roomId ? { ...r, reads: { ...r.reads, [me]: last.createdAt } } : r)) }));
    getSocket().emit('room:read', { roomId, at: last.createdAt });
  },
  /** Page in older messages (prepended). Resolves with how many arrived. */
  loadOlder(roomId: ID, limit = 50): Promise<number> {
    const list = state.messages[roomId] ?? [];
    const oldest = list.find(m => !(m as LocalMessage)._pending && !(m as LocalMessage)._failed);
    if (!oldest || state.hasMore[roomId] === false) return Promise.resolve(0);
    return new Promise(resolve => {
      getSocket().timeout(8000).emit('room:history', { roomId, before: oldest.createdAt, limit }, (err: Error | null, r: { messages: Message[]; hasMore: boolean } | { error: string }) => {
        if (err || !r || 'error' in r) { resolve(0); return; }
        set(st => {
          const cur = st.messages[roomId] ?? [];
          const known = new Set(cur.map(m => m.id));
          const older = r.messages.filter(m => !known.has(m.id));
          return { messages: { ...st.messages, [roomId]: [...older, ...cur] }, hasMore: { ...st.hasMore, [roomId]: r.hasMore } };
        });
        resolve(r.messages.length);
      });
    });
  },
  search(q: string, roomId?: ID): Promise<Message[]> {
    return new Promise(resolve => {
      getSocket().timeout(8000).emit('message:search', { q, ...(roomId ? { roomId } : {}) }, (err: Error | null, r: { hits: Message[] } | { error: string }) => resolve(err || !r || 'error' in r ? [] : r.hits));
    });
  },
  /** Get-or-create my private room with Tachi. */
  personalRoom(): Promise<Room> {
    return new Promise((resolve, reject) => getSocket().emit('room:personal', {}, r => {
      if ('error' in r) { reject(new Error(r.error)); return; }
      set(st => ({ rooms: upsertList(st.rooms, r), hasMore: r.id in st.hasMore ? st.hasMore : { ...st.hasMore, [r.id]: false } }));
      resolve(r);
    }));
  },
  send(roomId: ID, text: string) {
    const t = text.trim();
    if (t) getSocket().emit('message:send', { roomId, text: t });
  },
  async sendPhoto(roomId: ID, file: File | Blob) {
    const photoUrl = await uploadPhoto(file);
    getSocket().emit('message:send', { roomId, photoUrl });
    return photoUrl;
  },
  sendPhotoUrl(roomId: ID, photoUrl: string) { getSocket().emit('message:send', { roomId, photoUrl }); },
  /** Resolves when the server finished the action ({ok:false} on failure or after 20s without an ack) so buttons can recover. */
  action(roomId: ID, messageId: ID, actionId: string, data?: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
    return new Promise(resolve => {
      // optional-ack events aren't typed for .timeout(); the server always acks `action`
      (getSocket().timeout(20000) as unknown as { emit: (ev: 'action', p: unknown, cb: (err: Error | null, r?: { ok: boolean; error?: string }) => void) => void })
        .emit('action', { roomId, messageId, actionId, data }, (err, r) => {
        resolve(err ? { ok: false, error: 'timeout' } : (r ?? { ok: true }));
      });
    });
  },
  typing(roomId: ID) { getSocket().emit('typing', { roomId }); },
  createRoom(title: string, memberIds: ID[]): Promise<Room> {
    return new Promise((resolve, reject) => getSocket().emit('room:create', { title, memberIds }, r => ('error' in r ? reject(new Error(r.error)) : resolve(r))));
  },
  invite(roomId: ID, contactId: ID) { getSocket().emit('room:invite', { roomId, contactId }); },
  /** Get or create my 1:1 room with a family member (person-to-person, no Tachi). */
  openDm(userId: ID): Promise<Room> {
    return new Promise((resolve, reject) => getSocket().emit('room:dm', { userId }, r => ('error' in r ? reject(new Error(r.error)) : resolve(r))));
  },
  /** Switch the product language (server re-seeds demo data in that language; clients re-bootstrap). */
  setLocale(locale: Locale) { getSocket().emit('locale:set', { locale }); },
  updateArtifact(artifactId: ID, patch: ArtifactPatch) { getSocket().emit('artifact:update', { artifactId, patch }); },
  artifactTask(artifactId: ID, op: 'add' | 'toggle' | 'assign' | 'remove', opts: { taskId?: ID; text?: string; assigneeId?: ID } = {}) {
    getSocket().emit('artifact:task', { artifactId, op, ...opts });
  },
  assistArtifact(artifactId: ID) { getSocket().emit('artifact:assist', { artifactId }); },
  /** Run a to-do's action (booking link / reminder). Resolves with the server's answer (or a timeout) so buttons can recover. */
  executeTask(artifactId: ID, taskId: ID, kind?: TaskActionKind): Promise<{ ok: boolean; error?: string; message?: string }> {
    return new Promise(resolve => {
      (getSocket().timeout(20000) as unknown as { emit: (ev: 'artifact:task:execute', p: unknown, cb: (err: Error | null, r?: { ok: boolean; error?: string; message?: string }) => void) => void })
        .emit('artifact:task:execute', { artifactId, taskId, kind }, (err, r) => resolve(err ? { ok: false, error: 'timeout' } : (r ?? { ok: true })));
    });
  },
  setTaskStatus(artifactId: ID, taskId: ID, status: TaskStatus) { getSocket().emit('artifact:task:status', { artifactId, taskId, status }); },
  setPrivacy(category: PrivacyCategory, visibility: Visibility) { getSocket().emit('privacy:set', { category, visibility }); },
  setMemoryVisibility(memoryId: ID, visibility: Visibility) { getSocket().emit('memory:visibility', { memoryId, visibility }); },
  /** delete a saved memory for real (her, or the Director) */
  deleteMemory(memoryId: ID): Promise<{ ok: true } | { error: string }> { return new Promise(r => getSocket().emit('memory:delete', { memoryId }, r)); },
  setModel(key: ModelKey) { getSocket().emit('model:set', { key }); },
  /** The server tests the key against the provider first (up to two models × 6 s), hence the long wait. */
  setApiKey(provider: 'gemini' | 'anthropic' | 'openai', key: string, remember = false): Promise<ApiKeyResult> {
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 20_000);
      getSocket().emit('model:apikey', { provider, key, remember }, r => { clearTimeout(timer); resolve(r); });
    });
  },
  demo: {
    proactive(kind?: ProactiveKind) { getSocket().emit('demo:proactive', { kind }); },
    report() { getSocket().emit('demo:report'); },
    reset() { getSocket().emit('demo:reset'); },
    bots(enabled: boolean) { getSocket().emit('demo:bots', { enabled }); },
    closePoll() { getSocket().emit('demo:closePoll'); },
    say(userId: ID, roomId: ID, text?: string, photoUrl?: string) { getSocket().emit('demo:say', { userId, roomId, text, photoUrl }); },
    clock(time: string | null) { getSocket().emit('demo:clock', { time }); },
    invite(roomId: ID, contactId: ID) { getSocket().emit('demo:invite', { roomId, contactId }); },
    followups() { getSocket().emit('demo:followups'); },
  },
};

// ── Selectors / helpers ─────────────────────────────────────────────────────
export const selectRoomMessages = (roomId: ID) => (s: TachiState) => s.messages[roomId] ?? EMPTY;
const EMPTY: Message[] = [];

/** Persona from `?as=` (iframes / quick device setup) or localStorage. */
export function resolvePersona(fallback?: ID): ID | null {
  const q = new URLSearchParams(window.location.search).get('as');
  if (q) return q;
  try { return localStorage.getItem('tachi.persona') ?? fallback ?? null; } catch { return fallback ?? null; }
}
export function rememberPersona(id: ID) { try { localStorage.setItem('tachi.persona', id); } catch { /* private mode */ } }
/** Optional director key from `?key=` (remembered for the session) — only needed when the server sets TACHI_DIRECTOR_KEY. */
export function directorKey(): string | undefined {
  const q = new URLSearchParams(window.location.search).get('key');
  try { if (q) sessionStorage.setItem('tachi.key', q); return q ?? sessionStorage.getItem('tachi.key') ?? undefined; } catch { return q ?? undefined; }
}
export function isEmbedded(): boolean { return new URLSearchParams(window.location.search).get('embed') === '1'; }
