// Right column: about the open chat. Profile, what the chat is for, members with who is online, shared photos, and
// pin to top. A plan Tachi made (artifact) opens here too.
import { ArrowLeft, BadgeCheck, Pin, X } from 'lucide-react';
import { TACHI_ID } from '../../../../shared/constants';
import type { ID, PhotoPayload, Room } from '../../../../shared/types';
import { useTachi, type LocalMessage } from '../../lib/store';
import { useLocale } from '../../lib/i18n';
import { Avatar } from '../../components/common/Avatar';
import { ArtifactPanel } from '../family/ArtifactPanel';
import { useChatSub } from './ChatPane';
import { useM } from './strings';
import { agoLabel, chatAvatar, chatTitle, isTachiChat, peerOf } from './util';

export type Side = { kind: 'info' } | { kind: 'artifact'; id: string } | null;

interface Props {
  room: Room; side: NonNullable<Side>; pinned: boolean; back: boolean;
  onClose: () => void; onJump: (messageId: ID) => void; onTogglePin?: () => void;
}

export function InfoPanel({ room, side, pinned, back, onClose, onJump, onTogglePin }: Props) {
  const t = useM();
  const head = (title: string) => (
    <div className="tm-info-head">
      <button type="button" className="tm-icon" aria-label={back ? t('back') : t('close')} onClick={onClose}>{back ? <ArrowLeft size={24} /> : <X size={24} />}</button>
      <h2>{title}</h2>
    </div>
  );
  if (side.kind === 'artifact') {
    return (
      <aside className="tm-info" aria-label={t('artifact')}>
        {head(t('artifact'))}
        <div className="tm-info-body"><ArtifactPanel artifactId={side.id} /></div>
      </aside>
    );
  }
  return (
    <aside className="tm-info" aria-label={t('info')}>
      {head(t('info'))}
      <div className="tm-info-body"><About room={room} pinned={pinned} onJump={onJump} onTogglePin={onTogglePin} /></div>
    </aside>
  );
}

function About({ room, pinned, onJump, onTogglePin }: { room: Room; pinned: boolean; onJump: (id: ID) => void; onTogglePin?: () => void }) {
  const t = useM();
  const locale = useLocale();
  const meId = useTachi(s => s.meId);
  const users = useTachi(s => s.users);
  const presence = useTachi(s => s.presence);
  const list = useTachi(s => s.messages[room.id]);
  const sub = useChatSub(room);
  const me = meId ? users[meId] : undefined;
  const title = chatTitle(room, meId, users, locale);
  const peer = users[peerOf(room, meId) ?? ''];
  const about = room.type === 'personal' ? t('aboutPersonal')
    : room.type === 'tachi' ? (me?.role === 'senior' ? t('aboutTachi') : t('aboutSeniorTachi'))
      : room.type === 'side' ? t('aboutSide')
        : room.type === 'dm' ? peer?.relation : undefined;
  const group = room.type === 'family' || room.type === 'side';
  // members: me first, then family by name, Tachi last
  const members = group ? [...room.memberIds].sort((a, b) => (a === meId ? -1 : b === meId ? 1 : a === TACHI_ID ? 1 : b === TACHI_ID ? -1 : 0)) : [];
  const photos = (list ?? []).filter(m => m.kind === 'photo' && !m.deleted)
    .map(m => ({ id: m.id, url: (m as LocalMessage)._localUrl ?? (m.payload as PhotoPayload | undefined)?.url }))
    .filter((p): p is { id: string; url: string } => !!p.url).slice(-9).reverse();

  return (
    <>
      <div className="tm-profile">
        <Avatar user={chatAvatar(room, meId, users)} size={112} decorative />
        <h3><span>{title}</span>{isTachiChat(room) && <BadgeCheck size={22} className="tm-verified" aria-label={t('aiCompanion')} />}</h3>
        {sub.text && <p className={sub.live ? 'tm-live' : ''}>{sub.text}</p>}
      </div>
      {about && <p className="tm-about">{about}</p>}
      {onTogglePin && (
        <button type="button" className="tm-info-row" role="switch" aria-checked={pinned} onClick={onTogglePin}>
          <Pin size={22} aria-hidden /><span>{t('pin')}</span><i className="tm-switch" aria-hidden />
        </button>
      )}
      {members.length > 0 && (
        <section className="tm-info-sec" aria-label={t('membersTitle')}>
          <h4>{t('membersTitle')} <span>{members.filter(id => id !== TACHI_ID).length}</span></h4>
          {members.map(id => {
            const u = users[id];
            if (!u) return null;
            const on = presence.online.includes(id);
            const seen = presence.lastSeen?.[id];
            const line = id === TACHI_ID ? t('aiCompanion') : [u.role === 'senior' ? '' : u.relation, on ? t('online') : seen ? t('lastSeen', { t: agoLabel(seen, locale) }) : ''].filter(Boolean).join(' · ');
            return (
              <div key={id} className="tm-member">
                <span className="tm-rowav"><Avatar user={u} size={46} decorative />{on && id !== TACHI_ID && <i className="tm-dot" aria-hidden />}</span>
                <span className="tm-member-text">
                  <b>{id === meId ? `${u.shortName} (${t('you')})` : u.shortName}{id === TACHI_ID && <span className="tm-aibadge">AI</span>}</b>
                  <span className={on ? 'tm-live' : ''}>{line}</span>
                </span>
              </div>
            );
          })}
        </section>
      )}
      {photos.length > 0 && (
        <section className="tm-info-sec" aria-label={t('photos')}>
          <h4>{t('photos')} <span>{photos.length}</span></h4>
          <div className="tm-photos">
            {photos.map(p => <button type="button" key={p.id} onClick={() => onJump(p.id)} aria-label={t('photo')}><img src={p.url} alt="" loading="lazy" /></button>)}
          </div>
        </section>
      )}
    </>
  );
}
