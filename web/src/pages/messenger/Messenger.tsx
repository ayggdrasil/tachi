// /m — Tachi Messenger v3. A wide screen has three columns: the chat list, the open chat, and the chat's info. On a
// phone there is one column, and the list, the chat and the info slide over each other; the system back gesture steps
// back through them. Text is large by default. The few settings live in one menu so the screen keeps few buttons.
//   ?as=<persona>            who is using it (else the remembered persona, else a picker)
//   ?solo=<roomId|personal>  one chat on its own (pop-out windows, the everyone-at-once stage)
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SENIOR_ID, SENIOR_ROOM_ID, usersFor } from '../../../../shared/constants';
import type { ID } from '../../../../shared/types';
import { initTachi, rememberPersona, resolvePersona, setHelloLimit, tachi, useTachi } from '../../lib/store';
import { useLocale } from '../../lib/i18n';
import { Avatar } from '../../components/common/Avatar';
import { ChatList, type ChatListHandle, type OpenMode } from './ChatList';
import { ChatPane } from './ChatPane';
import { InfoPanel, type Side } from './InfoPanel';
import { hydrate, persist } from './cache';
import { useM } from './strings';
import { loadPref, savePref, unreadCount } from './util';
import './messenger.css';

const BOOT_LIMIT = 40;
/** Message text: 'l' 18px (everyone's default), 'xl' 21px (the senior's default). */
export type TextSize = 'l' | 'xl';
const NARROW = 760;   // below: one column
const WIDE = 1280;    // from here the info column sits beside the chat; below it slides over the chat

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

/** The chat that was open last time (v2 kept a list of side-by-side windows: take the focused one). */
function lastOpen(persona: ID): ID | null {
  const v3 = loadPref<ID | null>(`tachi.m.open.${persona}`, null);
  if (v3) return v3;
  const v2 = loadPref<{ panes: ID[]; focus: number } | null>(`tachi.m.windows.${persona}`, null);
  return v2?.panes?.[Math.min(v2.focus ?? 0, v2.panes.length - 1)] ?? null;
}

function MessengerFor({ persona, solo, remember }: { persona: ID; solo: string | null; remember: boolean }) {
  const t = useM();
  const width = useWidth();
  const narrow = width < NARROW;
  const wide = width >= WIDE;

  // instant paint from the device cache, then connect (40 newest per room; older pages on scroll)
  useState(() => { setHelloLimit(BOOT_LIMIT); hydrate(persona); return null; });
  useEffect(() => { if (remember) rememberPersona(persona); initTachi(persona); return persist(persona); }, [persona, remember]);

  const status = useTachi(s => s.status);
  const error = useTachi(s => s.error);
  const rooms = useTachi(s => s.rooms);
  const messages = useTachi(s => s.messages);
  const meId = useTachi(s => s.meId);
  const me = useTachi(s => s.me);

  // 그룹원:타치 — make sure every family member has their own Tachi room
  const askedPersonal = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || askedPersonal.current || !me || me.role === 'senior') return;
    if (!rooms.some(r => r.type === 'personal' && r.memberIds.includes(me.id))) { askedPersonal.current = true; void tachi.personalRoom().catch(() => undefined); }
  }, [status, rooms, me]);

  const myTachiId = useMemo(() => (me?.role === 'senior' ? SENIOR_ROOM_ID : rooms.find(r => r.type === 'personal' && meId && r.memberIds.includes(meId))?.id), [rooms, me, meId]);
  const pinKey = `tachi.m.pins.${persona}`;
  const sizeKey = `tachi.m.size.${persona}`;
  const [openId, setOpenId] = useState<ID | null>(() => lastOpen(persona));
  const [pins, setPins] = useState<ID[]>(() => loadPref(pinKey, []));
  const [size, setSize] = useState<TextSize>(() => loadPref<TextSize | null>(sizeKey, null) ?? (loadPref(`tachi.m.large.${persona}`, persona === SENIOR_ID) ? 'xl' : 'l'));
  const [side, setSide] = useState<Side>(() => (loadPref(`tachi.m.info.${persona}`, false) ? { kind: 'info' } : null));
  const [chatOpen, setChatOpen] = useState(false); // phone only: the chat layer is over the list
  const [toast, setToast] = useState<string | null>(null);
  const [jump, setJump] = useState<{ roomId: ID; id: ID } | null>(null);
  const list = useRef<ChatListHandle>(null);
  const showToast = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast(x => (x === m ? null : x)), 2400); }, []);

  useEffect(() => { if (openId) savePref(`tachi.m.open.${persona}`, openId); }, [openId, persona]);
  useEffect(() => savePref(pinKey, pins), [pins, pinKey]);
  useEffect(() => savePref(sizeKey, size), [size, sizeKey]);
  useEffect(() => { if (!narrow && !solo) savePref(`tachi.m.info.${persona}`, side?.kind === 'info'); }, [side, narrow, solo, persona]);

  const mine = useMemo(() => rooms.filter(r => meId && r.memberIds.includes(meId)), [rooms, meId]);
  const exists = useCallback((id: ID) => mine.some(r => r.id === id), [mine]);

  // first visit: my Tachi pinned and open
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !myTachiId || !mine.length) return;
    seeded.current = true;
    setPins(p => (p.length ? p : [myTachiId]));
    setOpenId(id => (id && exists(id) ? id : myTachiId));
  }, [myTachiId, mine, exists]);

  // solo windows resolve 'personal' / 'tachi'
  const soloId = solo === 'personal' || solo === 'tachi' ? myTachiId : solo;
  const currentId: ID | null = (solo ? soloId : openId && exists(openId) ? openId : null) ?? null;
  const current = mine.find(r => r.id === currentId);

  // ── phone: list → chat → info are layers; each step forward is one history entry, so "back" steps back ──
  const pushed = useRef(0);
  const sideRef = useRef(side); sideRef.current = side;
  const chatOpenRef = useRef(chatOpen); chatOpenRef.current = chatOpen;
  const layered = narrow && !solo;
  const pushStep = useCallback(() => {
    if (!layered) return;
    try { window.history.pushState({ ...(window.history.state ?? {}), tm: pushed.current + 1 }, ''); pushed.current++; } catch { /* sandboxed frame */ }
  }, [layered]);
  const popTop = useCallback(() => { if (sideRef.current) setSide(null); else setChatOpen(false); }, []);
  const stepBack = useCallback(() => { if (layered && pushed.current > 0) window.history.back(); else popTop(); }, [layered, popTop]);
  useEffect(() => {
    const on = () => { if (pushed.current > 0) { pushed.current--; popTop(); } };
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, [popTop]);

  const open = useCallback((roomId: ID, mode: OpenMode = 'replace', jumpTo?: ID) => {
    if (mode === 'popout') {
      window.open(`/m?as=${encodeURIComponent(persona)}&solo=${encodeURIComponent(roomId)}`, `tachi-${persona}-${roomId}`, 'popup=yes,width=480,height=820');
      return;
    }
    if (jumpTo) setJump({ roomId, id: jumpTo });
    setOpenId(roomId);
    if (sideRef.current?.kind === 'artifact') setSide(null); // a plan belongs to the chat it came from
    if (layered && !chatOpenRef.current) { pushStep(); setChatOpen(true); }
  }, [persona, layered, pushStep]);

  const toggleInfo = useCallback(() => {
    if (sideRef.current?.kind === 'info') { stepBack(); return; }
    if (!sideRef.current) pushStep();
    setSide({ kind: 'info' });
  }, [pushStep, stepBack]);
  const openArtifact = useCallback((id: string) => { if (!sideRef.current) pushStep(); setSide({ kind: 'artifact', id }); }, [pushStep]);
  const closeSide = useCallback(() => { if (sideRef.current) stepBack(); }, [stepBack]);
  const jumpFromInfo = useCallback((id: ID) => {
    if (!current) return;
    setJump({ roomId: current.id, id });
    if (!wide) closeSide();
  }, [current, wide, closeSide]);

  // keyboard: ⌘/Ctrl+K search · Alt+↑/↓ next chat · Esc closes the info column
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (layered) { setSide(null); setChatOpen(false); }
        list.current?.focusSearch();
        return;
      }
      if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const rows = [...document.querySelectorAll<HTMLElement>('.tm-chatrow[data-room]')].map(x => x.dataset.room!);
        if (!rows.length) return;
        e.preventDefault();
        const i = currentId ? rows.indexOf(currentId) : -1;
        open(rows[(i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]);
        return;
      }
      if (e.key === 'Escape' && sideRef.current && !e.defaultPrevented) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !document.querySelector('.tm-menu')) closeSide();
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [currentId, open, layered, closeSide]);

  const unreadTotal = useMemo(() => mine.reduce((a, r) => a + unreadCount(r, messages[r.id], meId), 0), [mine, messages, meId]);
  useEffect(() => { document.title = `${unreadTotal ? `(${unreadTotal}) ` : ''}${t('title')} · Tachi`; }, [unreadTotal, t]);

  // the info column keeps showing what it showed while it slides away
  const lastSide = useRef<Side>(null);
  if (side) lastSide.current = side;
  const panelSide = side ?? lastSide.current;

  if (status === 'error' && !me) return <div className="tm-center"><p>{error}</p><button type="button" className="tm-btn" onClick={() => initTachi(persona, true)}>{t('retry')}</button></div>;
  if (!me) return <div className="tm-center" role="status">{t('connecting')}</div>;

  const toastEl = toast && <div className="tm-toast" role="status">{toast}</div>;
  const root = `tm${size === 'xl' ? ' tm-xl' : ''}`;

  const chat = current ? (
    <ChatPane key={current.id} room={current} persona={persona} size={size} narrow={narrow}
      infoOpen={side?.kind === 'info'} onInfo={toggleInfo} onBack={layered ? stepBack : undefined}
      onOpenArtifact={openArtifact} onToast={showToast}
      jumpTo={jump?.roomId === current.id ? jump.id : null} onJumped={() => setJump(null)} />
  ) : null;
  const panel = panelSide && current ? (
    <InfoPanel room={current} side={panelSide} onClose={closeSide} onJump={jumpFromInfo} back={layered}
      pinned={pins.includes(current.id)} onTogglePin={solo ? undefined : () => setPins(p => (p.includes(current.id) ? p.filter(x => x !== current.id) : [current.id, ...p]))} />
  ) : null;

  if (solo) {
    return (
      <div className={`${root} tm-solo`}>
        <main className="tm-middle">{chat ?? <div className="tm-center" role="status">{t('connecting')}</div>}</main>
        <div className={`tm-right tm-over${side ? ' tm-show' : ''}`} inert={!side}>{panel}</div>
        {toastEl}
      </div>
    );
  }

  const sidebar = (
    <ChatList ref={list} focusedId={layered ? null : currentId} pins={pins} onOpen={open} onToast={showToast}
      onTogglePin={id => setPins(p => (p.includes(id) ? p.filter(x => x !== id) : [id, ...p]))} size={size} onSize={setSize} />
  );

  if (layered) {
    const view = chatOpen && side ? 'info' : chatOpen ? 'chat' : 'list';
    return (
      <div className={`${root} tm-narrow`} data-view={view}>
        <div className="tm-layer tm-l-list" inert={view !== 'list'}>{sidebar}</div>
        <div className="tm-layer tm-l-chat" inert={view !== 'chat'}>{chat}</div>
        <div className="tm-layer tm-l-info" inert={view !== 'info'}>{panel}</div>
        {toastEl}
      </div>
    );
  }

  return (
    <div className={root}>
      {sidebar}
      <main className="tm-middle">
        {chat ?? <div className="tm-center tm-emptypane"><p><b>{t('emptyPane')}</b></p><p>{t('emptyPaneHint')}</p></div>}
      </main>
      <div className={`tm-right ${wide ? 'tm-beside' : 'tm-over'}${side ? ' tm-show' : ''}`} inert={!side}>{panel}</div>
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
          <button type="button" key={u.id} onClick={() => onPick(u.id)}><Avatar user={u} size={56} decorative /><b>{u.shortName}</b><span>{u.relation}</span></button>
        ))}
      </div>
      <a className="tm-link" href="/m/stage">{t('stage')} →</a>
    </div>
  );
}
