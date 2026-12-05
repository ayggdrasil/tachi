// Real deletion (ARCHITECTURE §6): a deleted memory and a forgotten conversation leave the record, the memory brain,
// the vectors, every screen and the family's GBrain (purged there, not soft-deleted). No soft delete, no grace period. The audit log keeps who, what id,
// when and how much — never the content.
import fs from 'node:fs';
import path from 'node:path';
import { DIRECTOR_ID, FAMILY_ROOM_ID, SENIOR_ID, SENIOR_ROOM_ID } from '../../shared/constants';
import type { ID, Memory, Message, ReportPayload, Trip } from '../../shared/types';
import { st } from '../i18n';
import { ctx } from './ctx';
import { forViewers, memoryVisibleToFamily, reportHighlight, seesAll, updateMessage, viewerIsKin } from './core';
import { warn } from '../util/misc';

export interface DeleteResult { memoryId: ID; entries: number; links: number; pages: number; messages: number; sessions: number; trips: number; vectors: number; photo: boolean }

/** May this user delete memories? Her own; the Director runs the demo. */
export const mayDelete = (userId: ID) => userId === SENIOR_ID || userId === DIRECTOR_ID;

/** Delete one saved memory everywhere. Throws on an unknown id. */
export function deleteMemory(memoryId: ID, actor: ID): DeleteResult {
  const m = ctx.db.memories.get(memoryId);
  if (!m) throw new Error('unknown memory');
  const wasShared = memoryVisibleToFamily(m);
  const out: DeleteResult = { memoryId, entries: 0, links: 0, pages: 0, messages: 0, sessions: 0, trips: 0, vectors: 0, photo: false };

  // 1 · the record and its photo (a demo photo shipped with the app stays; an uploaded one is her file and goes)
  ctx.db.memories.delete(memoryId);
  if (m.photoUrl?.startsWith('/uploads/')) {
    const file = path.join(ctx.dataDir, 'uploads', path.basename(decodeURIComponent(m.photoUrl.split('?')[0])));
    try { fs.unlinkSync(file); out.photo = true; } catch { /* already gone */ }
  }

  // 2 · every card that showed it, and every line Tachi wrote from it, becomes a plain note (her room, and the family's)
  for (const room of ctx.db.rooms.all()) {
    for (const msg of ctx.db.messages.byRoom(room.id, 100000)) {
      const p = msg.payload as { memoryId?: ID } | undefined;
      const about = p?.memoryId === memoryId || msg.meta?.memoryId === memoryId || msg.meta?.memoryIdsUsed?.includes(memoryId)
        || msg.actions?.some(a => a.data?.memoryId === memoryId);
      if (!about || msg.deleted) continue;
      const { payload: _p, actions: _a, quickReplies: _q, ...rest } = msg;
      // the note no longer points at the memory (nothing is left to point at)
      const { memoryId: _m, memoryIdsUsed: used, ...meta } = msg.meta ?? {};
      const others = used?.filter(id => id !== memoryId);
      updateMessage({ ...rest, kind: 'text', text: st('memory.deletedCard'), meta: { ...meta, ...(others?.length ? { memoryIdsUsed: others } : {}) } } as Message);
      out.messages++;
    }
  }

  // 2b · reports: the rows about it leave, the one-line highlight is rewritten from what is left; its session logs go
  for (const msg of ctx.db.messages.byRoom(FAMILY_ROOM_ID, 100000)) {
    const p = msg.payload as ReportPayload | undefined;
    if (msg.kind !== 'report' || p?.type !== 'report' || !p.sessions.some(r => r.memoryId === memoryId)) continue;
    const sessions = p.sessions.filter(r => r.memoryId !== memoryId);
    const highlight = reportHighlight(sessions, { past: true });
    updateMessage({ ...msg, text: highlight, payload: { ...p, sessions, highlight } });
    out.messages++;
  }
  for (const s of ctx.db.sessions.all()) if (s.memoryId === memoryId) { ctx.db.sessions.delete(s.id); out.sessions++; }

  // 3 · trips that came from it keep the plan, lose the memory (and become private unless she shared the trip itself)
  for (const t of ctx.db.trips.all()) {
    if (t.memoryId !== memoryId) continue;
    const { memoryId: _m, ...rest } = t;
    const next: Trip = { ...rest, visibility: t.sharedSeparately ? t.visibility : 'private', suggestion: { ...t.suggestion, reason: '' } };
    ctx.db.trips.put(next);
    out.trips++;
  }

  // 4 · whatever pointed at it
  if (ctx.db.kv.get<ID>('last-memory') === memoryId) ctx.db.kv.del('last-memory');
  for (const k of ['proactive-memory']) if (ctx.db.kv.get<{ memoryId?: ID }>(k)?.memoryId === memoryId) ctx.db.kv.del(k);
  const pend = ctx.db.kv.get<{ memoryId?: ID }>(`pending:${SENIOR_ROOM_ID}`);
  if (pend?.memoryId === memoryId) ctx.db.kv.del(`pending:${SENIOR_ROOM_ID}`);

  // 5 · the memory brain (evidence, links, pages that knew only this memory, tellings citing it) and the vectors
  const f = ctx.memory.forgetMemory(memoryId);
  out.entries = f.entries; out.links = f.links; out.pages = f.pages;
  if (ctx.db.vectors.get('memory', memoryId)) { ctx.db.vectors.delete('memory', memoryId); out.vectors++; }
  for (const s of f.deleted) if (ctx.db.vectors.get('page', s)) { ctx.db.vectors.delete('page', s); out.vectors++; }
  ctx.embeddings?.touchPages(f.touched);
  ctx.sync?.changed([...f.deleted, ...f.touched]);

  // 6 · every screen that could see it
  forViewers((s, v) => {
    if (!seesAll(v) && !(wasShared && viewerIsKin(v))) return;
    s.emit('memory:remove', { memoryId });
  });
  pushGraphs();

  const { memoryId: _id, photo, ...counts } = out;
  ctx.db.audit.add({ actor, action: 'memory.delete', target: memoryId, counts: { ...counts, photo: photo ? 1 : 0 } });
  return out;
}

/** Each viewer's graph, whole (a deletion removes nodes; deltas only ever add). */
export function pushGraphs(): void {
  const shared = ctx.db.memories.all().filter(memoryVisibleToFamily).map(x => x.id);
  forViewers((s, v) => {
    if (seesAll(v)) s.emit('graph:replace', ctx.graph.subgraph());
    else if (viewerIsKin(v)) s.emit('graph:replace', shared.length ? ctx.graph.subgraph(shared) : { nodes: [], edges: [] });
  });
}

export interface ForgetMessageResult { messageId: ID; entries: number; links: number; pages: number; aliases: number }

/** Forget one of her messages: what the brain learned from it, and the words themselves. */
export function forgetMessage(messageId: ID, actor: ID): ForgetMessageResult {
  const msg = ctx.db.messages.get(messageId);
  if (!msg || msg.roomId !== SENIOR_ROOM_ID || msg.senderId !== SENIOR_ID) throw new Error('not her message');
  const f = ctx.memory.forgetMessage(messageId);
  for (const s of f.deleted) if (ctx.db.vectors.get('page', s)) ctx.db.vectors.delete('page', s);
  ctx.embeddings?.touchPages(f.touched);
  ctx.sync?.changed([...f.deleted, ...f.touched]); // her conversation is not in the family projection: normally writes nothing
  const { payload: _p, quickReplies: _q, actions: _a, reactions: _r, replyTo: _rt, ...rest } = msg;
  updateMessage({ ...rest, text: '', deleted: true }); // gone from her chat, from Tachi's history, and from any rebuild
  const out = { messageId, entries: f.entries, links: f.links, pages: f.pages, aliases: f.aliases };
  ctx.db.audit.add({ actor, action: 'chat.forget', target: messageId, counts: { entries: out.entries, links: out.links, pages: out.pages, aliases: out.aliases } });
  return out;
}

/** The message of hers that "그 얘기" means: the latest one, before this, that taught the brain something. */
export function lastToldMessage(beforeId: ID, withinMs = 30 * 60_000): Message | undefined {
  const all = ctx.db.messages.byRoom(SENIOR_ROOM_ID, 60);
  const idx = all.findIndex(m => m.id === beforeId);
  const before = (idx >= 0 ? all.slice(0, idx) : all).filter(m => m.senderId === SENIOR_ID && !m.deleted && m.text?.trim());
  const t0 = Date.now();
  for (const m of before.reverse().slice(0, 8)) {
    if (t0 - Date.parse(m.createdAt) > withinMs) break;
    if (ctx.memory.store.allEntries().some(e => e.source.kind === 'chat' && e.source.ref === m.id)) return m;
  }
  return undefined;
}

export const FORGET_RE = /(?:그|방금|아까|그런|이)\s*(?:얘기|이야기|말)(?:은|는|을|를|도)?\s*(?:좀\s*)?(?:잊어|지워|없던\s*걸로)|(?:^|\s)잊어\s*(?:줘|주세요|버려|줄래)|없던\s*걸로\s*(?:해|하자)|\bforget (?:that|it|what i (?:just )?said)\b|\bplease forget\b/i;
export const DELETE_MEMORY_RE = /(?:기억|추억|사진)(?:은|는|을|를|도)?\s*(?:좀\s*)?(?:지워|삭제|없애)|\b(?:delete|remove) (?:that|the|this|my)? ?(?:memory|photo)\b/i;

/** For the reply: a short count, never what was forgotten. */
export function forgetSummary(r: { entries: number }): string { return st('senior.forget.done', { n: r.entries }); }

export function logForgetFailure(e: unknown): void { warn('forget failed:', e); }
export type { Memory };
