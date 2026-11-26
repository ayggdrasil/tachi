// Messenger operations (Telegram-style): edit, delete for everyone, reactions, read receipts, history pages, search.
// Every read goes through messageFor() so privacy projection applies to history and search exactly as to live messages.
import { DIRECTOR_ID, SYSTEM_ID } from '../../shared/constants';
import { REACTIONS, type ID, type ISODate, type Message, type SendAck } from '../../shared/types';
import { ctx } from './ctx';
import { isMember, markRead, messageFor, updateMessage } from './core';

const EDIT_WINDOW_MS = 48 * 3600_000;
const ok = (m: Message): SendAck => ({ ok: true, id: m.id, createdAt: m.createdAt });
const no = (error: string): SendAck => ({ ok: false, error });

function ownMessage(userId: ID, messageId: unknown): Message | string {
  if (typeof messageId !== 'string') return 'bad request';
  const m = ctx.db.messages.get(messageId);
  if (!m) return 'not found';
  const room = ctx.db.rooms.get(m.roomId);
  if (!room || !isMember(room, userId)) return 'not found';
  if (m.senderId !== userId || userId === DIRECTOR_ID) return 'not yours';
  if (m.deleted) return 'deleted';
  return m;
}

export function editMessage(userId: ID, p: { messageId?: unknown; text?: unknown }): SendAck {
  const m = ownMessage(userId, p?.messageId);
  if (typeof m === 'string') return no(m);
  if (m.kind !== 'text') return no('only text can be edited');
  if (Date.now() - Date.parse(m.createdAt) > EDIT_WINDOW_MS) return no('too old to edit');
  const text = typeof p.text === 'string' ? p.text.trim().slice(0, 2000) : '';
  if (!text) return no('empty');
  if (text === m.text) return ok(m);
  return ok(updateMessage({ ...m, text, editedAt: new Date().toISOString() }));
}

export function deleteMessage(userId: ID, p: { messageId?: unknown }): SendAck {
  const m = ownMessage(userId, p?.messageId);
  if (typeof m === 'string') return no(m);
  const { payload: _p, quickReplies: _q, actions: _a, reactions: _r, replyTo: _rt, ...rest } = m;
  return ok(updateMessage({ ...rest, text: '', deleted: true }));
}

export function reactMessage(userId: ID, p: { messageId?: unknown; emoji?: unknown }): SendAck {
  if (typeof p?.messageId !== 'string' || typeof p.emoji !== 'string' || !(REACTIONS as readonly string[]).includes(p.emoji)) return no('bad request');
  if (userId === DIRECTOR_ID) return no('observer');
  const m = ctx.db.messages.get(p.messageId);
  const room = m && ctx.db.rooms.get(m.roomId);
  if (!m || !room || !room.memberIds.includes(userId)) return no('not found');
  if (m.deleted || m.senderId === SYSTEM_ID) return no('not reactable');
  const had = m.reactions?.[p.emoji]?.includes(userId);
  // one reaction per person (Telegram default): picking another replaces it; picking the same one again removes it
  const next: Record<string, ID[]> = {};
  for (const [e, ids] of Object.entries(m.reactions ?? {})) {
    const left = ids.filter(id => id !== userId);
    if (left.length) next[e] = left;
  }
  if (!had) next[p.emoji] = [...(next[p.emoji] ?? []), userId];
  return ok(updateMessage({ ...m, reactions: Object.keys(next).length ? next : undefined }));
}

export function readRoom(userId: ID, p: { roomId?: unknown; at?: unknown }): void {
  if (typeof p?.roomId !== 'string') return;
  const room = ctx.db.rooms.get(p.roomId);
  if (!room || !room.memberIds.includes(userId)) return;
  const latest = room.lastMessageAt ?? ctx.db.messages.byRoom(room.id, 1)[0]?.createdAt;
  if (!latest) return;
  const at = typeof p.at === 'string' && !Number.isNaN(Date.parse(p.at)) && p.at < latest ? p.at : latest;
  markRead(room.id, userId, at as ISODate);
}

export function roomHistory(userId: ID, p: { roomId?: unknown; before?: unknown; limit?: unknown }): { messages: Message[]; hasMore: boolean } | { error: string } {
  if (typeof p?.roomId !== 'string' || typeof p.before !== 'string' || Number.isNaN(Date.parse(p.before))) return { error: 'bad request' };
  const room = ctx.db.rooms.get(p.roomId);
  if (!room || !isMember(room, userId)) return { error: 'not found' };
  const limit = Math.max(1, Math.min(100, Number(p.limit) || 40));
  const rows = ctx.db.messages.byRoomBefore(room.id, p.before, limit + 1);
  const hasMore = rows.length > limit;
  return { messages: rows.slice(-limit).map(m => messageFor(userId, m)), hasMore };
}

export function searchMessages(userId: ID, p: { q?: unknown; roomId?: unknown }): { hits: Message[] } | { error: string } {
  const q = typeof p?.q === 'string' ? p.q.trim().slice(0, 50) : '';
  if (q.length < 1) return { hits: [] };
  const rooms = ctx.db.rooms.all().filter(r => isMember(r, userId) && (typeof p.roomId !== 'string' || r.id === p.roomId)).map(r => r.id);
  const needle = q.toLowerCase();
  const hits = ctx.db.messages.search(rooms, q, 120)
    .filter(m => !m.deleted && m.senderId !== SYSTEM_ID)
    .map(m => messageFor(userId, m))
    // match on what THIS viewer may see: a retracted / redacted message never surfaces through search
    .filter(m => m.text.toLowerCase().includes(needle))
    .slice(0, 40);
  return { hits };
}
