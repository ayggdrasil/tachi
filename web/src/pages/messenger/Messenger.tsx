// /m — Tachi Messenger (Telegram-grade): chat list + up to 3 chat windows side by side, pop-out windows, phone window strip.
//   ?as=<persona>          who is using it (else the remembered persona, else a picker)
//   ?solo=<roomId|personal> a single chat window (pop-out windows, the multi-window stage)
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FAMILY_ROOM_ID, SENIOR_ID, SENIOR_ROOM_ID, usersFor } from '../../../../shared/constants';
import type { ID } from '../../../../shared/types';
import { initTachi, rememberPersona, resolvePersona, setHelloLimit, tachi, useTachi } from '../../lib/store';
import { useLocale } from '../../lib/i18n';
import { Avatar } from '../../components/common/Avatar';
import { ChatList, type ChatListHandle, type OpenMode } from './ChatList';
import { ChatPane } from './ChatPane';
import { hydrate, persist } from './cache';
import { useM } from './strings';
import { chatAvatar, chatTitle, loadPref, savePref, unreadCount } from './util';
import './messenger.css';

const BOOT_LIMIT = 40;

function useWidth(): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => { const on = () => setW(window.innerWidth); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  return w;
}

export default function Messenger() {
  const [sp] = useSearchParams();
  const solo = sp.get('solo');
  const asParam = sp.get('as');
  const [persona, setPersona] = useState<ID | null>(() => asParam ?? resolvePersona() ?? null);
  if (!persona) return <PersonaPicker onPick={id => { rememberPersona(id); setPersona(id); }} />;
  return <MessengerFor key={persona} persona={persona} solo={solo} remember={!asParam || !solo} />;
}

function MessengerFor({ persona, solo, remember }: { persona: ID; solo: string | null; remember: boolean }) {
  const t = useM();
  const locale = useLocale();
  const width = useWidth();
  const narrow = width < 760;
  const maxPanes = solo ? 1 : width >= 1500 ? 3 : width >= 1080 ? 2 : 1;

  // instant paint from the device cache, then connect (40 newest per room; older pages on scroll)
  useState(() => { setHelloLimit(BOOT_LIMIT); hydrate(persona); return null; });
  useEffect(() => { if (remember) rememberPersona(persona); initTachi(persona); return persist(persona); }, [persona, remember]);

  const status = useTachi(s => s.status);
  const error = useTachi(s => s.error);
  const rooms = useTachi(s => s.rooms);
  const messages = useTachi(s => s.messages);
  const meId = useTachi(s => s.meId);
  const me = useTachi(s => s.me);
  const users = useTachi(s => s.users);

  // 그룹원:타치 — make sure every family member has their own Tachi room
  const askedPersonal = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || askedPersonal.current || !me || me.role === 'senior') return;
    if (!rooms.some(r => r.type === 'personal' && r.memberIds.includes(me.id))) { askedPersonal.current = true; void tachi.personalRoom().catch(() => undefined); }
  }, [status, rooms, me]);

  const myTachiId = useMemo(() => (me?.role === 'senior' ? SENIOR_ROOM_ID : rooms.find(r => r.type === 'personal' && meId && r.memberIds.includes(meId))?.id), [rooms, me, meId]);
  const winKey = `tachi.m.windows.${persona}`;
  const pinKey = `tachi.m.pins.${persona}`;
  const [win, setWin] = useState<{ panes: ID[]; focus: number }>(() => loadPref(winKey, { panes: [], focus: 0 }));
  const [pins, setPins] = useState<ID[]>(() => loadPref(pinKey, []));
  const [mobileChat, setMobileChat] = useState(false);
  const [large, setLarge] = useState(() => loadPref(`tachi.m.large.${persona}`, persona === SENIOR_ID));
  const [toast, setToast] = useState<string | null>(null);
  const [jump, setJump] = useState<{ roomId: ID; id: ID } | null>(null);
  const list = useRef<ChatListHandle>(null);
  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(x => (x === m ? null : x)), 2400); }, []);

  useEffect(() => savePref(winKey, win), [win, winKey]);
  useEffect(() => savePref(pinKey, pins), [pins, pinKey]);
  useEffect(() => savePref(`tachi.m.large.${persona}`, large), [large, persona]);

  const mine = useMemo(() => rooms.filter(r => meId && r.memberIds.includes(meId)), [rooms, meId]);
  const exists = useCallback((id: ID) => mine.some(r => r.id === id), [mine]);

  // first visit: my Tachi pinned, and (desktop) my Tachi + the family room side by side
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !myTachiId || !mine.length) return;
    seeded.current = true;
    setPins(p => (p.length ? p : [myTachiId]));
    setWin(w => {
      const kept = w.panes.filter(exists);
      if (kept.length) return { panes: kept, focus: Math.min(w.focus, kept.length - 1) };
      const fam = mine.find(r => r.id === FAMILY_ROOM_ID) ?? mine.find(r => r.type === 'family');
      return { panes: [myTachiId, ...(fam ? [fam.id] : [])], focus: 0 };
    });
  }, [myTachiId, mine, exists]);

  // solo windows resolve 'personal' / 'tachi'
  const soloId = solo === 'personal' || solo === 'tachi' ? myTachiId : solo;

  const panes = useMemo(() => win.panes.filter(exists).slice(-maxPanes), [win.panes, exists, maxPanes]);
  const focusId = panes[Math.min(win.focus, panes.length - 1)] ?? null;

  const open = useCallback((roomId: ID, mode: OpenMode, jumpTo?: ID) => {
    if (jumpTo) setJump({ roomId, id: jumpTo });
    if (mode === 'popout') {
      window.open(`/m?as=${encodeURIComponent(persona)}&solo=${encodeURIComponent(roomId)}`, `tachi-${persona}-${roomId}`, 'popup=yes,width=460,height=800');
      return;
    }
    setWin(w => {
      const cur = w.panes.filter(exists).slice(-maxPanes);
      const at = cur.indexOf(roomId);
      if (at >= 0) return { panes: cur, focus: at };
      if (mode === 'split' || !cur.length) {
        const next = [...cur, roomId].slice(-Math.max(maxPanes, narrow ? 3 : 1));
        return { panes: next, focus: next.length - 1 };
      }
      const f = Math.min(w.focus, cur.length - 1);
      const next = cur.map((id, i) => (i === f ? roomId : id));
      return { panes: next, focus: f };
    });
    setMobileChat(true);
  }, [persona, exists, maxPanes, narrow]);
  const close = (i: number) => setWin(w => { const p = w.panes.filter(exists).slice(-maxPanes).filter((_, j) => j !== i); return { panes: p, focus: Math.max(0, Math.min(w.focus, p.length - 1)) }; });

  // keyboard: ⌘/Ctrl+K search · Alt+↑/↓ next chat in the focused window
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setMobileChat(false); list.current?.focusSearch(); return; }
      if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const rows = [...document.querySelectorAll<HTMLElement>('.tm-chatrow[data-room]')].map(x => x.dataset.room!);
        if (!rows.length) return;
        e.preventDefault();
        const i = focusId ? rows.indexOf(focusId) : -1;
        const next = rows[(i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
        open(next, 'replace');
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [focusId, open]);

  const unreadTotal = useMemo(() => mine.reduce((a, r) => a + unreadCount(r, messages[r.id], meId), 0), [mine, messages, meId]);
  useEffect(() => { document.title = `${unreadTotal ? `(${unreadTotal}) ` : ''}${t('title')} · Tachi`; }, [unreadTotal, t]);

  if (status === 'error' && !me) return <div className="tm-center"><p>{error}</p><button type="button" className="tm-btn" onClick={() => initTachi(persona, true)}>{t('retry')}</button></div>;
  if (!me) return <div className="tm-center" role="status">{t('connecting')}</div>;

  const toastEl = toast && <div className="tm-toast" role="status">{toast}</div>;

  if (solo) {
    const r = mine.find(x => x.id === soloId);
    return (
      <div className={`tm tm-solo${large ? ' tm-large-root' : ''}`}>
        {r ? <ChatPane room={r} persona={persona} active multi={false} narrow={narrow} large={large} onFocus={() => undefined} onToast={showToast}
          jumpTo={jump?.roomId === r.id ? jump.id : null} onJumped={() => setJump(null)} />
          : <div className="tm-center" role="status">{t('connecting')}</div>}
        {toastEl}
      </div>
    );
  }

  const sidebar = (
    <ChatList ref={list} openIds={narrow ? [] : panes} focusedId={narrow ? null : focusId} pins={pins} onOpen={open} onToast={showToast}
      onTogglePin={id => setPins(p => (p.includes(id) ? p.filter(x => x !== id) : [id, ...p]))} large={large} onLarge={() => setLarge(v => !v)} />
  );
  const pane = (id: ID, i: number) => {
    const r = mine.find(x => x.id === id);
    if (!r) return null;
    return (
      <ChatPane key={id} room={r} persona={persona} active={id === focusId} multi={panes.length > 1} narrow={narrow} large={large}
        onFocus={() => setWin(w => (w.focus === i ? w : { ...w, focus: i }))} onClose={() => close(i)} onBack={() => setMobileChat(false)}
        onPopOut={() => open(id, 'popout')} onToast={showToast} jumpTo={jump?.roomId === id ? jump.id : null} onJumped={() => setJump(null)} />
    );
  };

  if (narrow) {
    return (
      <div className={`tm tm-narrow${large ? ' tm-large-root' : ''}`}>
        {mobileChat && focusId ? (
          <div className="tm-mobile-chat">
            {panes.length > 1 && (
              <nav className="tm-strip" aria-label={t('windows')}>
                {panes.map((id, i) => {
                  const r = mine.find(x => x.id === id); if (!r) return null;
                  const n = unreadCount(r, messages[id], meId);
                  return (
                    <button type="button" key={id} aria-current={id === focusId ? 'true' : undefined} onClick={() => setWin(w => ({ ...w, focus: i }))}>
                      <Avatar user={chatAvatar(r, meId, users)} size={22} decorative /><span>{chatTitle(r, meId, users, locale)}</span>{n > 0 && <b>{n}</b>}
                    </button>
                  );
                })}
              </nav>
            )}
            {pane(focusId, panes.indexOf(focusId))}
          </div>
        ) : sidebar}
        {toastEl}
      </div>
    );
  }

  return (
    <div className={`tm${large ? ' tm-large-root' : ''}`}>
      {sidebar}
      <main className="tm-panes" style={{ gridTemplateColumns: `repeat(${Math.max(1, panes.length)}, minmax(0, 1fr))` }}>
        {panes.length ? panes.map(pane) : (
          <div className="tm-center tm-emptypane"><p><b>{t('emptyPane')}</b></p><p>{t('emptyPaneHint')}</p></div>
        )}
      </main>
      {toastEl}
    </div>
  );
}

function PersonaPicker({ onPick }: { onPick: (id: ID) => void }) {
  const t = useM();
  const locale = useLocale();
  const people = usersFor(locale).filter(u => u.role !== 'ai');
  return (
    <div className="tm-center tm-picker">
      <h1>{t('pickPersona')}</h1>
      <div className="tm-picker-list">
        {people.map(u => (
          <button type="button" key={u.id} onClick={() => onPick(u.id)}><Avatar user={u} size={44} decorative /><b>{u.shortName}</b><span>{u.relation}</span></button>
        ))}
      </div>
      <a className="tm-link" href="/m/stage">{t('stage')} →</a>
    </div>
  );
}
