// The scrolling message list of one window: windowed rendering, older pages on scroll-up, sticky day pills,
// unread divider, jump-to-latest with a counter, read receipts while the bottom is in view.
import { toneOf } from '../../lib/tone';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import { SYSTEM_ID, TACHI_ID } from '../../../../shared/constants';
import type { Message, Room } from '../../../../shared/types';
import { selectRoomMessages, tachi, useTachi, type LocalMessage } from '../../lib/store';
import { useLocale } from '../../lib/i18n';
import { Bubble } from './Bubble';
import { useM } from './strings';
import { dayPill, receipt, visibleMessages, withImpliedReads } from './util';

const WINDOW = 60;
const RUN_GAP_MS = 5 * 60_000;
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();

export interface MessageViewHandle { jumpTo: (id: string) => void }

export function MessageView({ room, variant, onReply, onMenu, onOpenArtifact, jumpRef, active }: {
  room: Room; variant: 'senior' | 'family'; active: boolean;
  onReply: (m: Message) => void; onMenu: (m: Message, x: number, y: number) => void; onOpenArtifact?: (id: string) => void;
  jumpRef?: React.MutableRefObject<MessageViewHandle | null>;
}) {
  const t = useM();
  const locale = useLocale();
  const raw = useTachi(selectRoomMessages(room.id));
  const users = useTachi(s => s.users);
  const meId = useTachi(s => s.meId);
  const hasMore = useTachi(s => s.hasMore[room.id] !== false);
  const ready = useTachi(s => s.status === 'ready');
  const typing = useTachi(s => s.typing[room.id]);
  const list = useMemo(() => visibleMessages(raw), [raw]);
  const readRoom = useMemo(() => withImpliedReads(room, raw), [room, raw]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const anchor = useRef<{ h: number; top: number } | null>(null);
  const loading = useRef(false);
  const [start, setStart] = useState(() => Math.max(0, list.length - WINDOW));
  const [newCount, setNewCount] = useState(0);
  const [showJump, setShowJump] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // unread divider: fixed when the window opens (it stays until you leave)
  const [unreadFrom] = useState<string | null>(() => {
    const seen = room.reads?.[meId ?? ''] ?? '';
    return list.find(m => m.createdAt > seen && m.senderId !== meId && m.senderId !== SYSTEM_ID)?.id ?? null;
  });
  const group = room.type === 'family' || room.type === 'side';

  const labels = useMemo(() => ({ edited: t('edited'), tachi: t('tachi'), deleted: t('deleted'), retry: t('retry'), discard: t('discard'), failed: t('failed'), reply: t('reply'), sending: t('sending') }), [t]);

  const toBottom = useCallback(() => { const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight; }, []);

  // first paint: unread divider or the bottom
  useLayoutEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const div = unreadFrom ? el.querySelector<HTMLElement>('.tm-unread') : null;
    if (div) { el.scrollTop = Math.max(0, div.offsetTop - 60); atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }
    else toBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keep the window including the unread divider
  useEffect(() => {
    if (!unreadFrom) return;
    const i = list.findIndex(m => m.id === unreadFrom);
    if (i >= 0 && i < start) setStart(Math.max(0, i - 10));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const prevLen = useRef(list.length);
  const prevLast = useRef(list.at(-1)?.id);
  useLayoutEffect(() => {
    const el = scrollRef.current; if (!el) return;
    if (anchor.current) { // older content was prepended: keep what the reader was looking at in place
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.h);
      anchor.current = null;
    } else {
      const last = list.at(-1);
      const appended = last && last.id !== prevLast.current;
      if (appended) {
        if (atBottom.current || last.senderId === meId) toBottom();
        else if (last.senderId !== meId) setNewCount(n => n + 1);
      }
    }
    prevLen.current = list.length;
    prevLast.current = list.at(-1)?.id;
  }, [list, meId, toBottom]);

  // late-growing content (photos, cards) and a shrinking view (reply buttons, a reply bar, the phone keyboard) keep a
  // list that was at the bottom at the bottom
  useEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const ro = new ResizeObserver(() => { if (atBottom.current) toBottom(); });
    ro.observe(el);
    const inner = el.firstElementChild; if (inner) ro.observe(inner);
    return () => ro.disconnect();
  }, [toBottom]);
  useEffect(() => { if (typing && atBottom.current) toBottom(); }, [typing, toBottom]);

  // read receipts: bottom in view, tab visible, window active
  const maybeRead = useCallback(() => {
    if (atBottom.current && document.visibilityState === 'visible') tachi.markRead(room.id);
  }, [room.id]);
  useEffect(() => { if (active) maybeRead(); }, [active, list.length, maybeRead]);
  useEffect(() => {
    const on = () => maybeRead();
    document.addEventListener('visibilitychange', on);
    window.addEventListener('focus', on);
    return () => { document.removeEventListener('visibilitychange', on); window.removeEventListener('focus', on); };
  }, [maybeRead]);

  const older = useCallback(async () => {
    if (loading.current || !ready) return;
    const el = scrollRef.current; if (!el) return;
    if (start > 0) { anchor.current = { h: el.scrollHeight, top: el.scrollTop }; setStart(s => Math.max(0, s - WINDOW)); return; }
    if (!hasMore) return;
    loading.current = true; setLoadingOlder(true);
    anchor.current = { h: el.scrollHeight, top: el.scrollTop };
    const n = await tachi.loadOlder(room.id);
    if (!n) anchor.current = null;
    loading.current = false; setLoadingOlder(false);
  }, [start, hasMore, room.id, ready]);

  // a window that isn't full yet pulls one more page (once connected); otherwise pages load as the reader nears the top
  useEffect(() => {
    const el = scrollRef.current; if (!el || !ready || !hasMore || loading.current) return;
    if (el.scrollHeight <= el.clientHeight + 40 && list.length) void older();
  }, [ready, hasMore, list.length, older]);

  const lastTop = useRef(0);
  const scrollIdle = useRef<number | undefined>(undefined);
  const onScroll = () => {
    const el = scrollRef.current; if (!el) return;
    // the date pill floats only while the list moves (see .tm-scroll[data-scrolling]); set on the node, no re-render
    el.setAttribute('data-scrolling', '');
    window.clearTimeout(scrollIdle.current);
    scrollIdle.current = window.setTimeout(() => el.removeAttribute('data-scrolling'), 900);
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottom.current = dist < 40;
    setShowJump(dist > 300);
    if (atBottom.current) { setNewCount(0); maybeRead(); }
    const goingUp = el.scrollTop < lastTop.current;
    lastTop.current = el.scrollTop;
    if (goingUp && el.scrollTop < 600) void older();
  };

  const jumpTo = useCallback(async (id: string) => {
    for (let tries = 0; tries < 6; tries++) {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-mid="${CSS.escape(id)}"]`);
      if (el) { el.scrollIntoView({ block: 'center' }); setFlash(id); window.setTimeout(() => setFlash(f => (f === id ? null : f)), 1400); return; }
      const i = list.findIndex(m => m.id === id);
      if (i >= 0) { setStart(s => Math.min(s, Math.max(0, i - 10))); await new Promise(r => requestAnimationFrame(() => r(null))); continue; }
      if (!(await tachi.loadOlder(room.id, 100))) return;
      setStart(0);
      await new Promise(r => requestAnimationFrame(() => r(null)));
    }
  }, [list, room.id]);
  useEffect(() => { if (jumpRef) jumpRef.current = { jumpTo: id => void jumpTo(id) }; }, [jumpRef, jumpTo]);

  // stable callbacks for memoized bubbles
  const onReact = useCallback((m: Message, e: string) => { if (!(m as LocalMessage)._pending) void tachi.react(room.id, m.id, e); }, [room.id]);
  const onRetry = useCallback((m: Message) => { if (m.clientId) tachi.retryMessage(room.id, m.clientId); }, [room.id]);
  const onDiscard = useCallback((m: Message) => { if (m.clientId) tachi.discardMessage(room.id, m.clientId); }, [room.id]);
  const onJump = useCallback((id: string) => { void jumpTo(id); }, [jumpTo]);

  const shown = list.slice(Math.min(start, Math.max(0, list.length - 1)));
  const typer = typing && typing.userId !== meId && typing.until > Date.now() ? typing.userId : null;

  return (
    <div className="tm-scroll-wrap">
      <div className="tm-scroll" ref={scrollRef} onScroll={onScroll} role="log" aria-live="polite" aria-relevant="additions">
        <div className="tm-list">
          <div ref={topRef} className="tm-top">{loadingOlder ? t('loadingOlder') : ''}</div>
          {list.length === 0 && <div className="tm-empty">{t('noMessages')}</div>}
          {shown.map((m, idx) => {
            const prev = shown[idx - 1], next = shown[idx + 1];
            const sys = (x?: Message) => !x || x.kind === 'system' || x.senderId === SYSTEM_ID;
            const joinPrev = !!prev && !sys(prev) && !sys(m) && prev.senderId === m.senderId && sameDay(prev.createdAt, m.createdAt) && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < RUN_GAP_MS && prev.id !== unreadFrom;
            const joinNext = !!next && !sys(next) && !sys(m) && next.senderId === m.senderId && sameDay(next.createdAt, m.createdAt) && Date.parse(next.createdAt) - Date.parse(m.createdAt) < RUN_GAP_MS && next.id !== unreadFrom;
            const mine = m.senderId === meId;
            const newDay = !prev || !sameDay(prev.createdAt, m.createdAt);
            return (
              <Fragment key={m.clientId ?? m.id}>
                {newDay && <div className="tm-day"><span>{dayPill(m.createdAt, locale, t('today'), t('yesterday'))}</span></div>}
                {m.id === unreadFrom && <div className="tm-unread"><span>{t('unread')}</span></div>}
                <Bubble m={m} mine={mine} sender={users[m.senderId]} meId={meId} variant={variant} labels={labels}
                  showName={group && !mine && (!joinPrev || newDay)} showAvatar={group && !mine && !joinNext} avatarSlot={group} tail={!joinNext}
                  receipt={mine ? receipt(m, readRoom, meId) : undefined}
                  replyName={m.replyTo ? (m.replyTo.senderId === meId ? t('you') : m.replyTo.senderId === TACHI_ID ? t('tachi') : users[m.replyTo.senderId]?.shortName ?? '') : undefined}
                  highlight={flash === m.id}
                  onMenu={onMenu} onReply={onReply} onReact={onReact} onJump={onJump} onRetry={onRetry} onDiscard={onDiscard}
                  onOpenArtifact={onOpenArtifact} />
              </Fragment>
            );
          })}
          {typer && (
            <div className="tm-row tm-other tm-tail">
              {group && <div className="tm-av" />}
              <div className="tm-bubble tm-typing" data-tone={typer === TACHI_ID ? undefined : toneOf(typer)} aria-label={typer === TACHI_ID ? t('tachiTyping') : t('typing')}>
                {group && <div className="tm-name">{typer === TACHI_ID ? <>{t('tachi')}<span className="tm-aibadge">AI</span></> : users[typer]?.shortName}</div>}
                <span className="tm-dots"><i /><i /><i /></span>
              </div>
            </div>
          )}
        </div>
      </div>
      {showJump && (
        <button type="button" className="tm-jump" aria-label={t('jump')} onClick={() => { toBottom(); setNewCount(0); }}>
          <ArrowDown size={20} />{newCount > 0 && <b>{newCount}</b>}
        </button>
      )}
    </div>
  );
}
