// Left column: folders, search (chats + server message search), pinned chats, unread badges, typing, my-last ticks.
import { forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { BadgeCheck, Check, CheckCheck, Pin, Search, SquarePen, Users, X } from 'lucide-react';
import { TACHI_ID } from '../../../../shared/constants';
import type { ID, Message, Room, User } from '../../../../shared/types';
import { tachi, useTachi } from '../../lib/store';
import { useLocale } from '../../lib/i18n';
import { Avatar } from '../../components/common/Avatar';
import { useM } from './strings';
import { chatAvatar, chatTitle, folderOf, isTachiChat, lastMessage, listTime, peerOf, preview, receipt, type Folder, unreadCount, withImpliedReads } from './util';

export interface ChatListHandle { focusSearch: () => void }
export type OpenMode = 'replace' | 'split' | 'popout';

interface Props {
  openIds: ID[]; focusedId: ID | null; pins: ID[];
  onOpen: (roomId: ID, mode: OpenMode, jumpTo?: ID) => void; onTogglePin: (roomId: ID) => void; onToast: (t: string) => void;
  large: boolean; onLarge: () => void;
}

export const ChatList = forwardRef<ChatListHandle, Props>(function ChatList({ openIds, focusedId, pins, onOpen, onTogglePin, onToast, large, onLarge }, ref) {
  const t = useM();
  const locale = useLocale();
  const rooms = useTachi(s => s.rooms);
  const messages = useTachi(s => s.messages);
  const users = useTachi(s => s.users);
  const meId = useTachi(s => s.meId);
  const me = useTachi(s => s.me);
  const typing = useTachi(s => s.typing);
  const presence = useTachi(s => s.presence);
  const status = useTachi(s => s.status);
  const cached = useTachi(s => s.cached);
  const [folder, setFolder] = useState<Folder>('all');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Message[]>([]);
  const [rowMenu, setRowMenu] = useState<{ id: ID; x: number; y: number } | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({ focusSearch: () => searchRef.current?.focus() }), []);

  // server search (debounced) for message hits
  useEffect(() => {
    const v = q.trim();
    if (v.length < 2) { setHits([]); return; }
    const id = window.setTimeout(() => { void tachi.search(v).then(setHits); }, 180);
    return () => window.clearTimeout(id);
  }, [q]);

  const sorted = useMemo(() => {
    const mine = rooms.filter(r => meId && r.memberIds.includes(meId));
    const last = (r: Room) => lastMessage(messages[r.id])?.createdAt ?? r.lastMessageAt ?? r.createdAt;
    return mine.sort((a, b) => {
      const pa = pins.indexOf(a.id), pb = pins.indexOf(b.id);
      if (pa !== pb) return (pa < 0 ? 1e9 : pa) - (pb < 0 ? 1e9 : pb);
      return last(b).localeCompare(last(a));
    });
  }, [rooms, messages, meId, pins]);

  const needle = q.trim().toLowerCase();
  const shown = sorted.filter(r => (folder === 'all' || folderOf(r) === folder) && (!needle || chatTitle(r, meId, users, locale).toLowerCase().includes(needle)));
  const counts = useMemo(() => {
    const c: Record<Folder, number> = { all: 0, tachi: 0, groups: 0, direct: 0 };
    for (const r of sorted) { const n = unreadCount(r, messages[r.id], meId); if (n) { c.all += n; c[folderOf(r)] += n; } }
    return c;
  }, [sorted, messages, meId]);
  const labels = useMemo(() => ({ you: t('you'), photo: t('photo'), tachi: t('tachi') }), [t]);
  const family = useMemo(() => Object.values(users).filter(u => u.id !== meId && u.role !== 'ai' && sorted.some(r => r.memberIds.includes(u.id))), [users, meId, sorted]);

  return (
    <aside className="tm-side" aria-label={t('chats')}>
      <div className="tm-side-head">
        <Avatar user={me ?? undefined} size={34} decorative />
        <div className="tm-side-title">
          <b>{t('title')}</b>
          <span className="tm-conn">{status === 'ready' ? `${me?.shortName ?? ''}` : cached ? t('updating') : t('connecting')}</span>
        </div>
        <button type="button" className={`tm-icon${large ? ' tm-on' : ''}`} aria-pressed={large} aria-label={t('largeText')} title={t('largeText')} onClick={onLarge}><span className="tm-aa">가</span></button>
        <button type="button" className="tm-icon" aria-label={t('newChat')} title={t('newChat')} aria-expanded={newOpen} onClick={() => setNewOpen(v => !v)}><SquarePen size={20} /></button>
      </div>
      {newOpen && <NewChat family={family} onDone={(id, err) => { setNewOpen(false); if (id) onOpen(id, 'replace'); if (err) onToast(err); }} />}
      <div className="tm-search">
        <Search size={16} aria-hidden />
        <input ref={searchRef} type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={t('searchPh')} aria-label={t('search')}
          onKeyDown={e => { if (e.key === 'Escape') { setQ(''); (e.target as HTMLInputElement).blur(); } if (e.key === 'Enter' && shown[0]) onOpen(shown[0].id, 'replace'); }} />
        {q && <button type="button" className="tm-icon" aria-label={t('cancel')} onClick={() => setQ('')}><X size={16} /></button>}
      </div>
      <div className="tm-folders" role="tablist" aria-label={t('chats')}>
        {(['all', 'tachi', 'groups', 'direct'] as Folder[]).map(f => (
          <button key={f} type="button" role="tab" aria-selected={folder === f} onClick={() => setFolder(f)}>
            {t(f === 'all' ? 'all' : f === 'tachi' ? 'tachi' : f === 'groups' ? 'groups' : 'direct')}{counts[f] > 0 && <span className="tm-fcount">{counts[f]}</span>}
          </button>
        ))}
      </div>
      <div className="tm-rows" role="list">
        {needle && shown.length > 0 && <div className="tm-sec">{t('chats')}</div>}
        {shown.map(r => (
          <ChatRow key={r.id} room={r} list={messages[r.id]} users={users} meId={meId} labels={labels} locale={locale}
            open={openIds.includes(r.id)} focused={focusedId === r.id} pinned={pins.includes(r.id)}
            typingUser={typing[r.id] && typing[r.id].userId !== meId && typing[r.id].until > Date.now() ? typing[r.id].userId : null}
            online={r.type === 'dm' && presence.online.includes(peerOf(r, meId) ?? '')}
            typingLabel={t('typing')} yesterday={t('yesterday')}
            onOpen={onOpen} onMenu={(x, y) => setRowMenu({ id: r.id, x, y })} />
        ))}
        {needle && !shown.length && !hits.length && <div className="tm-none">{t('noResults')}</div>}
        {hits.length > 0 && <div className="tm-sec">{t('messages')}</div>}
        {hits.map(h => {
          const r = rooms.find(x => x.id === h.roomId);
          if (!r) return null;
          return (
            <button type="button" key={h.id} className="tm-hit" onClick={() => onOpen(r.id, 'replace', h.id)}>
              <b>{chatTitle(r, meId, users, locale)}</b><span className="tm-time">{listTime(h.createdAt, locale, t('yesterday'))}</span>
              <span className="tm-hit-text">{highlight(h.text, q.trim())}</span>
            </button>
          );
        })}
      </div>
      <p className="tm-shortcuts">{t('shortcuts')}</p>
      {rowMenu && (
        <>
          <div className="tm-menu-scrim" onMouseDown={() => setRowMenu(null)} />
          <div className="tm-menu" role="menu" style={{ left: Math.min(rowMenu.x, window.innerWidth - 230), top: Math.min(rowMenu.y, window.innerHeight - 160) }}>
            <button type="button" role="menuitem" onClick={() => { onOpen(rowMenu.id, 'split'); setRowMenu(null); }}>{t('openSplit')}</button>
            <button type="button" role="menuitem" onClick={() => { onOpen(rowMenu.id, 'popout'); setRowMenu(null); }}>{t('popOut')}</button>
            <button type="button" role="menuitem" onClick={() => { onTogglePin(rowMenu.id); setRowMenu(null); }}>{pins.includes(rowMenu.id) ? t('unpin') : t('pin')}</button>
          </div>
        </>
      )}
    </aside>
  );
});

function highlight(text: string, q: string) {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0 || !q) return text.slice(0, 80);
  const from = Math.max(0, i - 20);
  return <>{from > 0 ? '…' : ''}{text.slice(from, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length, i + q.length + 50)}</>;
}

interface RowProps {
  room: Room; list?: Message[]; users: Record<ID, User>; meId: ID | null; labels: { you: string; photo: string; tachi: string }; locale: 'ko' | 'en';
  open: boolean; focused: boolean; pinned: boolean; typingUser: ID | null; online: boolean; typingLabel: string; yesterday: string;
  onOpen: (id: ID, mode: OpenMode) => void; onMenu: (x: number, y: number) => void;
}
const ChatRow = memo(function ChatRow(p: RowProps) {
  const { room: r } = p;
  const last = lastMessage(p.list);
  const n = unreadCount(r, p.list, p.meId);
  const mineLast = last && last.senderId === p.meId;
  const rc = mineLast ? receipt(last!, withImpliedReads(r, p.list), p.meId) : undefined;
  const title = chatTitle(r, p.meId, p.users, p.locale);
  const text = p.typingUser ? `${r.type === 'family' && p.typingUser !== TACHI_ID ? `${p.users[p.typingUser]?.shortName ?? ''} ` : ''}${p.typingLabel}` : preview(last, p.meId, p.users, r, p.labels);
  return (
    <button type="button" role="listitem" data-room={r.id} className={`tm-chatrow${p.focused ? ' tm-focus' : p.open ? ' tm-openrow' : ''}`}
      aria-current={p.focused ? 'true' : undefined} aria-label={`${title}${n ? `, ${n}` : ''}`}
      onClick={e => p.onOpen(r.id, e.metaKey || e.ctrlKey ? 'split' : e.shiftKey ? 'popout' : 'replace')}
      onAuxClick={e => { if (e.button === 1) { e.preventDefault(); p.onOpen(r.id, 'popout'); } }}
      onContextMenu={e => { e.preventDefault(); p.onMenu(e.clientX, e.clientY); }}>
      <span className="tm-rowav">
        <Avatar user={chatAvatar(r, p.meId, p.users)} size={50} decorative />
        {p.online && <i className="tm-dot" aria-hidden />}
        {r.type === 'family' && <Users size={13} className="tm-gmark" aria-hidden />}
      </span>
      <span className="tm-rowmain">
        <span className="tm-rowtop">
          <b><span>{title}</span>{isTachiChat(r) && <BadgeCheck size={15} className="tm-verified" aria-hidden />}</b>
          {rc && (rc === 'read' ? <CheckCheck size={15} className="tm-read" aria-hidden /> : rc === 'sent' ? <Check size={15} aria-hidden /> : null)}
          <span className="tm-time">{listTime(last?.createdAt ?? r.lastMessageAt, p.locale, p.yesterday)}</span>
        </span>
        <span className="tm-rowbot">
          <span className={`tm-prev${p.typingUser ? ' tm-live' : ''}`}>{text}</span>
          {p.pinned && !n && <Pin size={13} className="tm-pin" aria-hidden />}
          {n > 0 && <span className="tm-badge">{n > 99 ? '99+' : n}</span>}
        </span>
      </span>
    </button>
  );
});

function NewChat({ family, onDone }: { family: User[]; onDone: (roomId?: ID, err?: string) => void }) {
  const t = useM();
  const [mode, setMode] = useState<'menu' | 'group'>('menu');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<ID[]>([]);
  if (mode === 'group') {
    return (
      <form className="tm-new" onSubmit={e => { e.preventDefault(); if (!name.trim()) return; void tachi.createRoom(name.trim(), picked).then(r => onDone(r.id)).catch(err => onDone(undefined, String(err.message ?? err))); }}>
        <label className="tm-label" htmlFor="tm-gname">{t('groupName')}</label>
        <input id="tm-gname" className="tm-field" value={name} onChange={e => setName(e.target.value)} maxLength={40} autoFocus />
        <span className="tm-label">{t('pickMembers')}</span>
        <div className="tm-picks">
          {family.map(u => (
            <button type="button" key={u.id} aria-pressed={picked.includes(u.id)} onClick={() => setPicked(p => (p.includes(u.id) ? p.filter(x => x !== u.id) : [...p, u.id]))}>
              <Avatar user={u} size={24} decorative />{u.shortName}
            </button>
          ))}
        </div>
        <div className="tm-new-actions"><button type="button" className="tm-btn" onClick={() => onDone()}>{t('cancel')}</button><button type="submit" className="tm-btn tm-primary" disabled={!name.trim()}>{t('create')}</button></div>
      </form>
    );
  }
  return (
    <div className="tm-new">
      <button type="button" className="tm-newitem" onClick={() => { void tachi.personalRoom().then(r => onDone(r.id)).catch(e => onDone(undefined, String(e.message ?? e))); }}>🤖 {t('myTachi')}</button>
      <button type="button" className="tm-newitem" onClick={() => setMode('group')}>👥 {t('newGroup')}</button>
      <span className="tm-label">{t('newDm')}</span>
      <div className="tm-picks">
        {family.map(u => (
          <button type="button" key={u.id} onClick={() => { void tachi.openDm(u.id).then(r => onDone(r.id)).catch(e => onDone(undefined, String(e.message ?? e))); }}>
            <Avatar user={u} size={24} decorative />{u.shortName}
          </button>
        ))}
      </div>
    </div>
  );
}
