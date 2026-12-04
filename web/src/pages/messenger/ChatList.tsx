// Left column: the menu and search on one line, then the chats (pinned first, then newest) with unread badges, typing
// and ticks on my last message. Typing in search shows matching chats and message hits in place of the list.
// Fewer buttons: no folder tabs and no header actions. Text size and new chats live in the menu.
import { forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { BadgeCheck, Check, CheckCheck, Menu, Pin, Search, UserRound, Users, X } from 'lucide-react';
import { TACHI_ID } from '../../../../shared/constants';
import type { ID, Message, Room, User } from '../../../../shared/types';
import { tachi, useTachi } from '../../lib/store';
import { useLocale } from '../../lib/i18n';
import { Avatar } from '../../components/common/Avatar';
import type { TextSize } from './Messenger';
import { useM } from './strings';
import { chatAvatar, chatTitle, isTachiChat, lastMessage, listTime, peerOf, preview, receipt, unreadCount, withImpliedReads } from './util';

export interface ChatListHandle { focusSearch: () => void }
export type OpenMode = 'replace' | 'popout';

interface Props {
  focusedId: ID | null; pins: ID[];
  onOpen: (roomId: ID, mode?: OpenMode, jumpTo?: ID) => void; onTogglePin: (roomId: ID) => void; onToast: (t: string) => void;
  size: TextSize; onSize: (s: TextSize) => void;
}

export const ChatList = forwardRef<ChatListHandle, Props>(function ChatList({ focusedId, pins, onOpen, onTogglePin, onToast, size, onSize }, ref) {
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
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Message[]>([]);
  const [rowMenu, setRowMenu] = useState<{ id: ID; x: number; y: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [newMode, setNewMode] = useState<'group' | 'dm' | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({ focusSearch: () => searchRef.current?.focus() }), []);

  // server search (debounced) for message hits
  useEffect(() => {
    const v = q.trim();
    if (v.length < 2) { setHits([]); return; }
    const id = window.setTimeout(() => { void tachi.search(v).then(setHits); }, 180);
    return () => window.clearTimeout(id);
  }, [q]);

  useEffect(() => {
    if (!menuOpen && !rowMenu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setMenuOpen(false); setRowMenu(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen, rowMenu]);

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
  const shown = needle ? sorted.filter(r => chatTitle(r, meId, users, locale).toLowerCase().includes(needle)) : sorted;
  const labels = useMemo(() => ({ you: t('you'), photo: t('photo'), tachi: t('tachi') }), [t]);
  const family = useMemo(() => Object.values(users).filter(u => u.id !== meId && u.role !== 'ai' && sorted.some(r => r.memberIds.includes(u.id))), [users, meId, sorted]);
  const avSize = size === 'xl' ? 60 : 54;

  return (
    <aside className="tm-left" aria-label={t('chats')}>
      <div className="tm-left-head">
        <button type="button" className={`tm-icon${menuOpen ? ' tm-on' : ''}`} aria-label={t('menu')} aria-expanded={menuOpen} aria-haspopup="dialog" onClick={() => setMenuOpen(v => !v)}><Menu size={24} /></button>
        <div className="tm-search">
          <Search size={19} aria-hidden />
          <input ref={searchRef} type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={t('searchPh')} aria-label={t('search')}
            onKeyDown={e => { if (e.key === 'Escape') { setQ(''); (e.target as HTMLInputElement).blur(); } if (e.key === 'Enter' && shown[0]) { onOpen(shown[0].id); setQ(''); } }} />
          {q && <button type="button" className="tm-icon tm-icon-sm" aria-label={t('cancel')} onClick={() => setQ('')}><X size={18} /></button>}
        </div>
      </div>
      {status !== 'ready' && <div className="tm-conn" role="status">{cached ? t('updating') : t('connecting')}</div>}

      {menuOpen && (
        <>
          <div className="tm-menu-scrim" onMouseDown={() => setMenuOpen(false)} />
          <div className="tm-menu tm-mainmenu" role="dialog" aria-label={t('menu')}>
            <div className="tm-me">
              <Avatar user={me ?? undefined} size={48} decorative />
              <div><b>{me?.name}</b>{me?.role !== 'senior' && <span>{me?.relation}</span>}</div>
            </div>
            <div className="tm-sizes" role="group" aria-label={t('textSize')}>
              <span className="tm-label">{t('textSize')}</span>
              <div className="tm-seg">
                {(['l', 'xl'] as TextSize[]).map(s => (
                  <button type="button" key={s} aria-pressed={size === s} onClick={() => onSize(s)}>
                    <span className={`tm-seg-aa tm-seg-${s}`} aria-hidden>가</span>{t(s === 'l' ? 'sizeL' : 'sizeXL')}
                  </button>
                ))}
              </div>
            </div>
            {family.length > 0 && (
              <>
                <button type="button" className="tm-menuitem" onClick={() => { setMenuOpen(false); setNewMode('dm'); }}><UserRound size={22} aria-hidden />{t('newDm')}</button>
                <button type="button" className="tm-menuitem" onClick={() => { setMenuOpen(false); setNewMode('group'); }}><Users size={22} aria-hidden />{t('newGroup')}</button>
              </>
            )}
          </div>
        </>
      )}
      {newMode && <NewChat mode={newMode} family={family} onDone={(id, err) => { setNewMode(null); if (id) onOpen(id); if (err) onToast(err); }} />}

      <div className="tm-rows" role="list">
        {needle && shown.length > 0 && <div className="tm-sec">{t('chats')}</div>}
        {shown.map(r => (
          <ChatRow key={r.id} room={r} list={messages[r.id]} users={users} meId={meId} labels={labels} locale={locale} avSize={avSize}
            focused={focusedId === r.id} pinned={pins.includes(r.id)}
            typingUser={typing[r.id] && typing[r.id].userId !== meId && typing[r.id].until > Date.now() ? typing[r.id].userId : null}
            online={r.type === 'dm' && presence.online.includes(peerOf(r, meId) ?? '')}
            typingLabel={t('typing')} yesterday={t('yesterday')}
            onOpen={(id, mode) => { onOpen(id, mode); if (needle) setQ(''); }} onMenu={(x, y) => setRowMenu({ id: r.id, x, y })} />
        ))}
        {needle && !shown.length && !hits.length && <div className="tm-none">{t('noResults')}</div>}
        {hits.length > 0 && <div className="tm-sec">{t('messages')}</div>}
        {hits.map(h => {
          const r = rooms.find(x => x.id === h.roomId);
          if (!r) return null;
          return (
            <button type="button" key={h.id} className="tm-hit" onClick={() => { onOpen(r.id, 'replace', h.id); setQ(''); }}>
              <b>{chatTitle(r, meId, users, locale)}</b><span className="tm-time">{listTime(h.createdAt, locale, t('yesterday'))}</span>
              <span className="tm-hit-text">{highlight(h.text, q.trim())}</span>
            </button>
          );
        })}
      </div>

      {rowMenu && (
        <>
          <div className="tm-menu-scrim" onMouseDown={() => setRowMenu(null)} />
          <div className="tm-menu" role="menu" style={{ left: Math.min(rowMenu.x, window.innerWidth - 250), top: Math.min(rowMenu.y, window.innerHeight - 140) }}>
            <button type="button" role="menuitem" onClick={() => { onTogglePin(rowMenu.id); setRowMenu(null); }}><Pin size={20} />{pins.includes(rowMenu.id) ? t('unpin') : t('pin')}</button>
            <button type="button" role="menuitem" onClick={() => { onOpen(rowMenu.id, 'popout'); setRowMenu(null); }}>{t('popOut')}</button>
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
  avSize: number; focused: boolean; pinned: boolean; typingUser: ID | null; online: boolean; typingLabel: string; yesterday: string;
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
    <button type="button" role="listitem" data-room={r.id} className={`tm-chatrow${p.focused ? ' tm-focus' : ''}`}
      aria-current={p.focused ? 'true' : undefined} aria-label={`${title}${n ? `, ${n}` : ''}`}
      onClick={e => p.onOpen(r.id, e.metaKey || e.ctrlKey || e.shiftKey ? 'popout' : 'replace')}
      onAuxClick={e => { if (e.button === 1) { e.preventDefault(); p.onOpen(r.id, 'popout'); } }}
      onContextMenu={e => { e.preventDefault(); p.onMenu(e.clientX, e.clientY); }}>
      <span className="tm-rowav">
        <Avatar user={chatAvatar(r, p.meId, p.users)} size={p.avSize} decorative />
        {p.online && <i className="tm-dot" aria-hidden />}
      </span>
      <span className="tm-rowmain">
        <span className="tm-rowtop">
          <b>{r.type === 'family' && <Users size={16} className="tm-gmark" aria-hidden />}<span>{title}</span>{isTachiChat(r) && <BadgeCheck size={17} className="tm-verified" aria-hidden />}</b>
          {rc && (rc === 'read' ? <CheckCheck size={17} className="tm-read" aria-hidden /> : rc === 'sent' ? <Check size={17} className="tm-sent" aria-hidden /> : null)}
          <span className="tm-time">{listTime(last?.createdAt ?? r.lastMessageAt, p.locale, p.yesterday)}</span>
        </span>
        <span className="tm-rowbot">
          <span className={`tm-prev${p.typingUser ? ' tm-live' : ''}`}>{text}</span>
          {p.pinned && !n && <Pin size={15} className="tm-pin" aria-hidden />}
          {n > 0 && <span className="tm-badge">{n > 99 ? '99+' : n}</span>}
        </span>
      </span>
    </button>
  );
});

function NewChat({ mode, family, onDone }: { mode: 'group' | 'dm'; family: User[]; onDone: (roomId?: ID, err?: string) => void }) {
  const t = useM();
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<ID[]>([]);
  const fail = (e: { message?: string }) => onDone(undefined, String(e.message ?? e));
  if (mode === 'group') {
    return (
      <form className="tm-new" onSubmit={e => { e.preventDefault(); if (!name.trim()) return; void tachi.createRoom(name.trim(), picked).then(r => onDone(r.id)).catch(fail); }}>
        <label className="tm-label" htmlFor="tm-gname">{t('groupName')}</label>
        <input id="tm-gname" className="tm-field" value={name} onChange={e => setName(e.target.value)} maxLength={40} autoFocus />
        <span className="tm-label">{t('pickMembers')}</span>
        <div className="tm-picks">
          {family.map(u => (
            <button type="button" key={u.id} aria-pressed={picked.includes(u.id)} onClick={() => setPicked(p => (p.includes(u.id) ? p.filter(x => x !== u.id) : [...p, u.id]))}>
              <Avatar user={u} size={30} decorative />{u.shortName}
            </button>
          ))}
        </div>
        <div className="tm-new-actions"><button type="button" className="tm-btn" onClick={() => onDone()}>{t('cancel')}</button><button type="submit" className="tm-btn tm-primary" disabled={!name.trim()}>{t('create')}</button></div>
      </form>
    );
  }
  return (
    <div className="tm-new">
      <span className="tm-label">{t('pickPerson')}</span>
      {family.map(u => (
        <button type="button" key={u.id} className="tm-person" onClick={() => { void tachi.openDm(u.id).then(r => onDone(r.id)).catch(fail); }}>
          <Avatar user={u} size={40} decorative /><b>{u.shortName}</b><span>{u.role === 'senior' ? '' : u.relation}</span>
        </button>
      ))}
      <div className="tm-new-actions"><button type="button" className="tm-btn" onClick={() => onDone()}>{t('cancel')}</button></div>
    </div>
  );
}
