// One chat window. Several can be open side by side (desktop) or switched with the window strip (phone).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BadgeCheck, ChevronDown, ChevronUp, Copy, CornerUpLeft, ExternalLink, Pencil, Pin, Search, Trash2, X } from 'lucide-react';
import { TACHI_ID } from '../../../../shared/constants';
import { REACTIONS, type Message, type Room } from '../../../../shared/types';
import { tachi, useTachi, type LocalMessage } from '../../lib/store';
import { useLocale } from '../../lib/i18n';
import { Avatar } from '../../components/common/Avatar';
import { ArtifactPanel } from '../family/ArtifactPanel';
import { MessageView, type MessageViewHandle } from './MessageView';
import { ChatComposer, type ComposerHandle, type ReplyKeyboard } from './ChatComposer';
import { useM } from './strings';
import { agoLabel, chatAvatar, chatTitle, isTachiChat, loadPref, peerOf, savePref } from './util';

interface Props {
  room: Room; persona: string; active: boolean; multi: boolean; narrow: boolean; large: boolean;
  onFocus: () => void; onClose?: () => void; onBack?: () => void; onPopOut?: () => void; onToast: (t: string) => void;
  jumpTo?: string | null; onJumped?: () => void;
}

export function ChatPane({ room, persona, active, multi, narrow, large, onFocus, onClose, onBack, onPopOut, onToast, jumpTo, onJumped }: Props) {
  const t = useM();
  const locale = useLocale();
  const meId = useTachi(s => s.meId);
  const users = useTachi(s => s.users);
  const presence = useTachi(s => s.presence);
  const typing = useTachi(s => s.typing[room.id]);
  const me = meId ? users[meId] : undefined;
  const composer = useRef<ComposerHandle>(null);
  const view = useRef<MessageViewHandle | null>(null);
  const [menu, setMenu] = useState<{ m: Message; x: number; y: number; confirmDel?: boolean } | null>(null);
  const [artifact, setArtifact] = useState<string | null>(null);
  const messages = useTachi(s => s.messages[room.id]);
  // Tachi's latest question → reply keyboard (only while Tachi has the last word)
  const keyboard = useMemo<ReplyKeyboard | undefined>(() => {
    const list = messages ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m.deleted) continue;
      if (m.senderId !== TACHI_ID) return undefined;
      // a card with buttons still waiting is the answer itself (Telegram: one set of buttons per question)
      if (m.actions?.some(a => !a.done)) return undefined;
      if (m.quickReplies?.length) return { id: m.id, options: m.quickReplies };
    }
    return undefined;
  }, [messages]);
  // in-chat search (Telegram: search this chat, step through matches)
  const [find, setFind] = useState<{ q: string; hits: Message[]; i: number; busy: boolean } | null>(null);
  useEffect(() => {
    if (!find || find.q.trim().length < 1) return;
    const q = find.q.trim();
    const timer = window.setTimeout(() => {
      void tachi.search(q, room.id).then(hits => setFind(f => (f && f.q.trim() === q ? { ...f, hits, i: 0, busy: false } : f)));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [find?.q, room.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: number) => setFind(f => {
    if (!f || !f.hits.length) return f;
    const i = (f.i + d + f.hits.length) % f.hits.length;
    view.current?.jumpTo(f.hits[i].id);
    return { ...f, i };
  });
  useEffect(() => { if (find?.hits.length) view.current?.jumpTo(find.hits[0].id); }, [find?.hits]); // eslint-disable-line react-hooks/exhaustive-deps
  const pinKey = `tachi.m.pinclosed.${persona}.${room.id}`;
  const [pinClosed, setPinClosed] = useState(() => loadPref<boolean>(pinKey, false));

  useEffect(() => { if (jumpTo) { const id = jumpTo; window.setTimeout(() => { view.current?.jumpTo(id); onJumped?.(); }, 60); } }, [jumpTo, onJumped]);
  useEffect(() => { if (active && !narrow) composer.current?.focus(); }, [active, narrow, room.id]);

  const title = chatTitle(room, meId, users, locale);
  const avatar = chatAvatar(room, meId, users);
  const peer = peerOf(room, meId);
  const typer = typing && typing.userId !== meId && typing.until > Date.now() ? typing.userId : null;
  const humans = room.memberIds.filter(id => id !== TACHI_ID);
  const sub = typer
    ? (typer === TACHI_ID ? t('tachiTyping') : room.type === 'dm' ? t('typing') : `${users[typer]?.shortName ?? ''} ${t('typing')}`)
    : room.type === 'dm' && peer
      ? (presence.online.includes(peer) ? t('online') : presence.lastSeen?.[peer] ? t('lastSeen', { t: agoLabel(presence.lastSeen[peer], locale) }) : '')
      : room.type === 'personal' ? t('tachiPersonal')
        : room.type === 'tachi' ? (me?.role === 'senior' ? t('tachiAlways') : t('seniorTachi'))
          : room.type === 'side' ? t('scheduling')
            : `${t('members', { n: humans.length })}${presence.online.filter(id => humans.includes(id)).length ? ` · ${t('onlineN', { n: presence.online.filter(id => humans.includes(id)).length })}` : ''}`;

  const replyName = useCallback((m: Message) => (m.senderId === meId ? t('you') : m.senderId === TACHI_ID ? t('tachi') : users[m.senderId]?.shortName ?? ''), [meId, users, t]);
  const onReply = useCallback((m: Message) => { composer.current?.reply(m); }, []);
  const onMenu = useCallback((m: Message, x: number, y: number) => { if (!(m as LocalMessage)._pending) setMenu({ m, x, y }); }, []);

  // close the menu on Escape / scroll / outside click
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('resize', close); };
  }, [menu]);

  const mineMenu = menu && menu.m.senderId === meId;
  const canEdit = mineMenu && menu!.m.kind === 'text' && Date.now() - Date.parse(menu!.m.createdAt) < 48 * 3600_000;
  const menuPos = useMemo(() => {
    if (!menu) return undefined;
    const w = 236, h = mineMenu ? 250 : 170;
    return { left: Math.max(8, Math.min(menu.x, window.innerWidth - w - 8)), top: Math.max(8, Math.min(menu.y, window.innerHeight - h - 8)) };
  }, [menu, mineMenu]);

  return (
    <section className={`tm-pane${active ? ' tm-active' : ''}${large ? ' tm-large' : ''}`} aria-label={title} onMouseDown={onFocus} onFocusCapture={onFocus}>
      <header className="tm-pane-head">
        {narrow && onBack && <button type="button" className="tm-icon" aria-label={t('back')} onClick={onBack}><ArrowLeft size={22} /></button>}
        <Avatar user={avatar} size={40} decorative />
        <div className="tm-head-text">
          <h2>{title}{isTachiChat(room) && <BadgeCheck size={17} className="tm-verified" aria-label={t('aiCompanion')} />}</h2>
          <p className={typer ? 'tm-live' : ''}>{sub}</p>
        </div>
        <button type="button" className={`tm-icon${find ? ' tm-on' : ''}`} aria-label={t('searchChat')} title={t('searchChat')} aria-pressed={!!find}
          onClick={() => setFind(f => (f ? null : { q: '', hits: [], i: 0, busy: false }))}><Search size={19} /></button>
        {onPopOut && !narrow && <button type="button" className="tm-icon" aria-label={t('popOut')} title={t('popOut')} onClick={onPopOut}><ExternalLink size={18} /></button>}
        {multi && onClose && <button type="button" className="tm-icon" aria-label={t('closePane')} title={t('closePane')} onClick={onClose}><X size={20} /></button>}
      </header>
      {find && (
        <div className="tm-findbar" role="search">
          <Search size={16} aria-hidden />
          <input autoFocus value={find.q} placeholder={t('searchChat')} aria-label={t('searchChat')}
            onChange={e => setFind({ q: e.target.value, hits: [], i: 0, busy: !!e.target.value.trim() })}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') setFind(null); }} />
          <span className="tm-findcount" aria-live="polite">{find.q.trim() ? (find.busy ? '…' : find.hits.length ? t('findOf', { i: find.i + 1, n: find.hits.length }) : t('noHits')) : ''}</span>
          <button type="button" className="tm-icon" aria-label={t('findPrev')} disabled={!find.hits.length} onClick={() => step(1)}><ChevronUp size={18} /></button>
          <button type="button" className="tm-icon" aria-label={t('findNext')} disabled={!find.hits.length} onClick={() => step(-1)}><ChevronDown size={18} /></button>
          <button type="button" className="tm-icon" aria-label={t('close')} onClick={() => setFind(null)}><X size={18} /></button>
        </div>
      )}
      {room.type === 'family' && !pinClosed && (
        <div className="tm-pinbar">
          <Pin size={16} className="tm-pinbar-icon" aria-hidden />
          <div className="tm-pinbar-text"><b>{t('pinned')}</b><span>{t('replyNote')}</span></div>
          <button type="button" className="tm-icon" aria-label={t('close')} onClick={() => { setPinClosed(true); savePref(pinKey, true); }}><X size={17} /></button>
        </div>
      )}
      <MessageView key={`mv-${room.id}`} room={room} variant={large ? 'senior' : 'family'} active={active} onReply={onReply} onMenu={onMenu} onOpenArtifact={setArtifact} jumpRef={view} />
      <ChatComposer key={`cp-${room.id}`} ref={composer} room={room} persona={persona} replyName={replyName} onToast={onToast} keyboard={keyboard} />

      {artifact && (
        <div className="tm-drawer" role="dialog" aria-label={t('artifact')}>
          <div className="tm-drawer-head"><b>{t('artifact')}</b><button type="button" className="tm-icon" aria-label={t('close')} onClick={() => setArtifact(null)}><X size={20} /></button></div>
          <div className="tm-drawer-body"><ArtifactPanel artifactId={artifact} /></div>
        </div>
      )}

      {menu && menuPos && (
        <>
          <div className="tm-menu-scrim" onMouseDown={() => setMenu(null)} onTouchStart={() => setMenu(null)} />
          <div className="tm-menu" role="menu" style={menuPos}>
            <div className="tm-menu-reacts">
              {REACTIONS.map(e => (
                <button type="button" key={e} role="menuitem" aria-label={e} className={menu.m.reactions?.[e]?.includes(meId ?? '') ? 'on' : ''}
                  onClick={() => { void tachi.react(room.id, menu.m.id, e); setMenu(null); }}>{e}</button>
              ))}
            </div>
            {menu.confirmDel ? (
              <>
                <p className="tm-menu-note">{t('delConfirm')}</p>
                <button type="button" role="menuitem" className="tm-danger" onClick={() => { void tachi.deleteMessage(menu.m.id).then(r => { if (!r.ok) onToast(r.error ?? t('failed')); }); setMenu(null); }}><Trash2 size={17} />{t('del')}</button>
                <button type="button" role="menuitem" onClick={() => setMenu(null)}>{t('cancel')}</button>
              </>
            ) : (
              <>
                <button type="button" role="menuitem" onClick={() => { onReply(menu.m); setMenu(null); }}><CornerUpLeft size={17} />{t('reply')}</button>
                {menu.m.text && <button type="button" role="menuitem" onClick={() => { void navigator.clipboard?.writeText(menu.m.text).then(() => onToast(t('copied'))).catch(() => undefined); setMenu(null); }}><Copy size={17} />{t('copy')}</button>}
                {canEdit && <button type="button" role="menuitem" onClick={() => { composer.current?.edit(menu.m); setMenu(null); }}><Pencil size={17} />{t('edit')}</button>}
                {mineMenu && <button type="button" role="menuitem" className="tm-danger" onClick={() => setMenu({ ...menu, confirmDel: true })}><Trash2 size={17} />{t('del')}</button>}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
