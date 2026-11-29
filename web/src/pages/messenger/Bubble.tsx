// One message row. Memoized: re-renders only when its message object, receipt or grouping changes.
import { memo, useRef, useState } from 'react';
import { AlertCircle, Check, CheckCheck, Clock3, CornerUpLeft } from 'lucide-react';
import { TACHI_ID } from '../../../../shared/constants';
import type { Message, User } from '../../../../shared/types';
import type { LocalMessage } from '../../lib/store';
import { Avatar } from '../../components/common/Avatar';
import { CardRenderer } from '../../components/cards/CardRenderer';
import { ActionBar } from '../../components/chat/ActionBar';
import { toneOf } from '../../lib/tone';
import { hhmm } from './util';

export interface BubbleProps {
  m: Message;
  mine: boolean;
  sender?: User;
  /** group chats: name on the first bubble of a run, avatar on the last */
  showName: boolean;
  showAvatar: boolean;
  avatarSlot: boolean;
  tail: boolean;
  receipt?: 'pending' | 'failed' | 'sent' | 'read';
  replyName?: string;
  meId: string | null;
  variant: 'senior' | 'family';
  labels: { edited: string; tachi: string; deleted: string; retry: string; discard: string; failed: string; reply: string; sending: string };
  highlight?: boolean;
  onMenu: (m: Message, x: number, y: number) => void;
  onReply: (m: Message) => void;
  onReact: (m: Message, emoji: string) => void;
  onJump: (id: string) => void;
  onRetry: (m: Message) => void;
  onDiscard: (m: Message) => void;
  onOpenArtifact?: (id: string) => void;
}

const CARD_WIDE = new Set(['memory_card', 'recall_card', 'trip_suggestion', 'itinerary', 'share_card', 'artifact', 'schedule_request', 'schedule_result', 'schedule_progress', 'health_card', 'report', 'task_card']);
const INLINE_ACTIONS = new Set(['memory_card', 'itinerary', 'trip_suggestion']);

function Ticks({ r, label }: { r: BubbleProps['receipt']; label: string }) {
  if (!r) return null;
  if (r === 'pending') return <Clock3 size={13} className="tm-tick" aria-label={label} />;
  if (r === 'failed') return <AlertCircle size={13} className="tm-tick tm-tick-fail" aria-hidden />;
  return r === 'read' ? <CheckCheck size={15} className="tm-tick tm-read" aria-label="✓✓" /> : <Check size={15} className="tm-tick" aria-label="✓" />;
}

function BubbleImpl(p: BubbleProps) {
  const { m, mine } = p;
  const isTachi = m.senderId === TACHI_ID;
  const local = m as LocalMessage;
  const pressTimer = useRef<number | undefined>(undefined);
  const touch = useRef<{ x: number; y: number; dx: number } | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  // a message that just arrived slides in (Telegram); history that loads with the chat does not
  const [fresh] = useState(() => Date.now() - Date.parse(m.createdAt) < 4000);

  if (m.kind === 'system' || m.senderId === 'system') {
    return <div className="tm-sys" data-mid={m.id}><span>{m.text}</span></div>;
  }

  const time = <span className="tm-meta">{m.editedAt && <span>{p.labels.edited} </span>}{hhmm(m.createdAt)}{mine && <Ticks r={p.receipt} label={p.labels.sending} />}</span>;
  const isCard = m.kind !== 'text' && m.kind !== 'photo';
  const wide = isCard && CARD_WIDE.has(m.kind);
  const inlineActs = INLINE_ACTIONS.has(m.kind) && (m.actions?.length ?? 0) > 0;
  const reactions = Object.entries(m.reactions ?? {});

  const onContext = (e: React.MouseEvent) => { e.preventDefault(); p.onMenu(m, e.clientX, e.clientY); };
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = { x: t.clientX, y: t.clientY, dx: 0 };
    pressTimer.current = window.setTimeout(() => { touch.current = null; p.onMenu(m, t.clientX, t.clientY); }, 450);
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const s = touch.current; if (!s) return;
    const t = e.touches[0];
    const dx = t.clientX - s.x, dy = Math.abs(t.clientY - s.y);
    if (Math.abs(dx) > 8 || dy > 8) window.clearTimeout(pressTimer.current);
    if (dy > 24) { touch.current = null; if (rowRef.current) rowRef.current.style.transform = ''; return; }
    s.dx = Math.min(0, Math.max(-72, dx)); // swipe left to reply (Telegram)
    if (rowRef.current) rowRef.current.style.transform = s.dx < -6 ? `translateX(${s.dx}px)` : '';
  };
  const onTouchEnd = () => {
    window.clearTimeout(pressTimer.current);
    const s = touch.current; touch.current = null;
    if (rowRef.current) rowRef.current.style.transform = '';
    if (s && s.dx <= -56) p.onReply(m);
  };

  return (
    <div ref={rowRef} data-mid={m.id} data-tone={!mine && !isTachi ? toneOf(m.senderId) : undefined}
      className={`tm-row ${mine ? 'tm-mine' : 'tm-other'}${p.tail ? ' tm-tail' : ''}${p.showName ? ' tm-first' : ''}${p.highlight ? ' tm-flash' : ''}${local._pending ? ' tm-pending' : ''}${fresh ? ' tm-in' : ''}${isTachi ? ' tm-tachirow' : ''}`}
      onContextMenu={onContext} onDoubleClick={() => p.onReact(m, '❤️')} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
      {p.avatarSlot && !mine && <div className="tm-av">{p.showAvatar && <Avatar user={p.sender} size={34} decorative />}</div>}
      <div className={`tm-bubble${wide ? ' tm-wide' : ''}${m.kind === 'photo' ? ' tm-photo' : ''}${isTachi ? ' tm-from-tachi' : ''}`}>
        {p.showName && !mine && (
          <div className="tm-name">
            {isTachi ? p.labels.tachi : p.sender?.shortName ?? m.senderId}
            {isTachi ? <span className="tm-aibadge">AI</span> : m.meta?.generatedBy === 'bot' && <span className="tm-botmark">AI</span>}
          </div>
        )}
        {m.replyTo && (
          <button type="button" className={`tm-quote${m.replyTo.senderId === TACHI_ID ? ' tm-quote-tachi' : ''}`} data-tone={m.replyTo.senderId === TACHI_ID || m.replyTo.senderId === p.meId ? undefined : toneOf(m.replyTo.senderId)}
            onClick={() => p.onJump(m.replyTo!.id)}>
            <b>{p.replyName}</b><span>{m.replyTo.text || p.labels.deleted}</span>
          </button>
        )}
        {m.kind === 'text' && <div className="tm-text">{m.text}<span className="tm-spacer" aria-hidden>{m.editedAt ? `${p.labels.edited} ` : ''}00:00{mine ? ' ✓✓' : ''}</span>{time}</div>}
        {m.kind === 'photo' && (
          <div className="tm-media">
            {local._localUrl
              ? <img src={local._localUrl} alt="" className="tm-img" />
              : <CardRenderer message={m} variant={p.variant} />}
            {time}
          </div>
        )}
        {isCard && (
          <>
            {m.text && m.kind === 'recall_card' && <div className="tm-text tm-cardtext">{m.text}</div>}
            <div className="tm-card">
              <CardRenderer message={m} variant={p.variant} onOpenArtifact={p.onOpenArtifact}
                actionSlot={inlineActs ? <ActionBar message={m} onOpenArtifact={p.onOpenArtifact} inline /> : undefined} />
            </div>
            {!inlineActs && (m.actions?.length ?? 0) > 0 && <ActionBar message={m} onOpenArtifact={p.onOpenArtifact} />}
            <div className="tm-cardmeta">{time}</div>
          </>
        )}
        {reactions.length > 0 && (
          <div className="tm-reacts">
            {reactions.map(([e, ids]) => (
              <button type="button" key={e} className={`tm-react${p.meId && ids.includes(p.meId) ? ' on' : ''}`} onClick={() => p.onReact(m, e)} aria-pressed={!!p.meId && ids.includes(p.meId)}>
                <span>{e}</span>{ids.length > 1 && <b>{ids.length}</b>}
              </button>
            ))}
          </div>
        )}
        {local._failed && (
          <div className="tm-failed">
            <span>{p.labels.failed}</span>
            <button type="button" onClick={() => p.onRetry(m)}>{p.labels.retry}</button>
            <button type="button" onClick={() => p.onDiscard(m)}>{p.labels.discard}</button>
          </div>
        )}
        {m.meta?.toolsUsed?.length ? <div className="tm-tools">✓ {m.meta.toolsUsed.join(' · ')}</div> : null}
      </div>
      {!mine && <button type="button" className="tm-replybtn" aria-label={p.labels.reply} onClick={() => p.onReply(m)}><CornerUpLeft size={16} /></button>}
    </div>
  );
}

export const Bubble = memo(BubbleImpl, (a, b) =>
  a.m === b.m && a.receipt === b.receipt && a.showName === b.showName && a.showAvatar === b.showAvatar && a.tail === b.tail
  && a.highlight === b.highlight && a.sender === b.sender && a.replyName === b.replyName && a.variant === b.variant
  && a.labels === b.labels && a.avatarSlot === b.avatarSlot);
