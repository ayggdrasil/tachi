// Messenger helpers: chat identity, previews, unread counts, receipts, time labels.
import { SYSTEM_ID, TACHI_ID } from '../../../../shared/constants';
import type { ID, Locale, Message, Room, User } from '../../../../shared/types';
import type { LocalMessage } from '../../lib/store';

export type Folder = 'all' | 'tachi' | 'groups' | 'direct';
export const folderOf = (r: Room): Exclude<Folder, 'all'> => (r.type === 'family' ? 'groups' : r.type === 'dm' ? 'direct' : 'tachi');
export const isTachiChat = (r: Room): boolean => r.type === 'tachi' || r.type === 'personal' || r.type === 'side';

export function peerOf(r: Room, me: ID | null): ID | undefined {
  return r.type === 'dm' ? r.memberIds.find(id => id !== me) : undefined;
}

export function chatTitle(r: Room, me: ID | null, users: Record<ID, User>, locale: Locale): string {
  if (r.type === 'dm') { const p = users[peerOf(r, me) ?? '']; return p?.shortName ?? p?.name ?? 'DM'; }
  if (r.type === 'tachi') return me && users[me]?.role === 'senior' ? (locale === 'ko' ? '타치' : 'Tachi') : (locale === 'ko' ? '어머니 · 타치' : 'Mom · Tachi');
  if (r.type === 'personal') return locale === 'ko' ? '타치' : 'Tachi';
  return r.title;
}

/** A pseudo user for avatars of groups / Tachi rooms. */
export function chatAvatar(r: Room, me: ID | null, users: Record<ID, User>): User | undefined {
  if (r.type === 'dm') return users[peerOf(r, me) ?? ''];
  if (r.type === 'tachi' || r.type === 'personal' || r.type === 'side') return users[TACHI_ID];
  const initials = (r.title || '?').replace(/^[^\p{L}\p{N}]+/u, '').charAt(0) || '#';
  return { id: `g:${r.id}`, name: r.title, shortName: r.title, role: 'family', relation: '', phone: '', initials, isBot: false };
}

export const visibleMessages = (list: Message[] | undefined): Message[] => (list ?? []).filter(m => !m.deleted);

export function lastMessage(list: Message[] | undefined): Message | undefined {
  if (!list) return undefined;
  for (let i = list.length - 1; i >= 0; i--) if (!list[i].deleted) return list[i];
  return undefined;
}

export function unreadCount(r: Room, list: Message[] | undefined, me: ID | null): number {
  if (!me || !list) return 0;
  const seen = r.reads?.[me] ?? '';
  let n = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m.createdAt <= seen) break;
    if (!m.deleted && m.senderId !== me && m.senderId !== SYSTEM_ID) n++;
  }
  return n;
}

/** Reads implied by the conversation itself: whoever wrote later has read everything before (covers history from before receipts existed). */
export function withImpliedReads(r: Room, list: Message[] | undefined): Room {
  if (!list?.length) return r;
  const reads: Record<ID, string> = { ...r.reads };
  for (const m of list) {
    if (m.senderId === SYSTEM_ID || (m as LocalMessage)._pending || (m as LocalMessage)._failed) continue;
    if ((reads[m.senderId] ?? '') < m.createdAt) reads[m.senderId] = m.createdAt;
  }
  return { ...r, reads };
}

/** 'pending' | 'failed' | 'sent' | 'read' for my own messages. Groups: read by any other person (not Tachi); Tachi rooms: by Tachi. */
export function receipt(m: Message, r: Room | undefined, me: ID | null): 'pending' | 'failed' | 'sent' | 'read' {
  const l = m as LocalMessage;
  if (l._failed) return 'failed';
  if (l._pending) return 'pending';
  if (!r) return 'sent';
  const others = r.memberIds.filter(id => id !== me && (isTachiChat(r) ? id === TACHI_ID : id !== TACHI_ID));
  return others.some(id => (r.reads?.[id] ?? '') >= m.createdAt) ? 'read' : 'sent';
}

export function preview(m: Message | undefined, me: ID | null, users: Record<ID, User>, r: Room, labels: { you: string; photo: string; tachi: string }): string {
  if (!m) return '';
  const body = m.kind === 'photo' ? `📷 ${m.text && m.text !== labels.photo ? m.text : labels.photo}` : m.text.replace(/\s+/g, ' ');
  if (m.senderId === SYSTEM_ID) return body;
  const showWho = r.type === 'family' || r.type === 'side';
  const who = m.senderId === me ? labels.you : m.senderId === TACHI_ID ? labels.tachi : users[m.senderId]?.shortName;
  return showWho || m.senderId === me ? `${who}: ${body}` : body;
}

const pad = (n: number) => String(n).padStart(2, '0');
export function hhmm(iso: string): string { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
export function listTime(iso: string | undefined, locale: Locale, yesterday: string): string {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return hhmm(iso);
  if (diff === 1) return yesterday;
  if (diff < 7) return d.toLocaleDateString(locale === 'ko' ? 'ko-KR' : 'en-US', { weekday: 'short' });
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
export function dayPill(iso: string, locale: Locale, today: string, yesterday: string): string {
  const d = new Date(iso), now = new Date();
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, now)) return today;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (same(d, y)) return yesterday;
  return d.toLocaleDateString(locale === 'ko' ? 'ko-KR' : 'en-US', { month: 'long', day: 'numeric', weekday: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
export function agoLabel(iso: string, locale: Locale): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (locale === 'ko') return s < 60 ? '방금' : s < 3600 ? `${Math.floor(s / 60)}분 전` : s < 86400 ? `${Math.floor(s / 3600)}시간 전` : `${Math.floor(s / 86400)}일 전`;
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
}

// ── per-device prefs (pins, drafts, windows) ───────────────────────────────
export function loadPref<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
export function savePref(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode / full */ }
}
