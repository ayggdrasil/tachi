// 가족 tab (organizer): who is in the room, their links (copy / send / re-issue), invite siblings and grandchildren.
import { useState } from 'react';
import type { BookMember, BookView } from '../../../../../shared/book';
import { api, copyText, shareLink } from '../api';
import { seniorInviteText } from './HomePanel';
import { Dialog, timeAgo, useWs } from './ui';

const RELATIONS = ['딸', '아들', '며느리', '사위', '손녀', '손자', '조카'];

export function FamilyPanel() {
  const { view } = useWs();
  const order = { organizer: 0, senior: 1, family: 2 } as const;
  const members = [...view.members].sort((a, b) => order[a.role] - order[b.role]);
  return (
    <div className="bk-stack">
      <InviteCard />
      <div className="bk-card">
        <h2>함께하는 사람들</h2>
        <ul className="bkw-members">{members.map(m => <MemberRow key={m.id} m={m} />)}</ul>
        <p className="bk-small bk-muted" style={{ marginTop: 12 }}>링크가 열쇠예요. 링크를 가진 사람만 들어올 수 있으니 가족끼리만 나눠 주세요. 링크를 잃어버렸거나 잘못 보냈다면 ‘새 링크’로 바꾸면 예전 링크는 바로 막혀요.</p>
      </div>
    </div>
  );
}

function inviteText(v: BookView, m: BookMember): string {
  return `${m.name}, ${v.project.senior.callName} 이야기를 책으로 만들고 있어요. 궁금했던 걸 질문으로 남기고, 옛 사진도 올려 주세요. 다 같이 만드는 책이에요.`;
}

function MemberRow({ m }: { m: BookMember }) {
  const { view, token, setView, run, toast } = useWs();
  const [confirmRotate, setConfirmRotate] = useState(false);
  const link = view.links?.[m.id];
  const role = m.role === 'organizer' ? '주문하신 분' : m.role === 'senior' ? '이야기 주인공' : '가족';
  const send = async () => {
    if (!link) return;
    const text = m.role === 'senior' ? seniorInviteText(view) : inviteText(view, m);
    const r = await shareLink(text, link);
    toast(r === 'copied' ? '메시지와 링크를 복사했어요' : r === 'shared' ? '보냈어요' : '복사하지 못했어요');
  };
  return (
    <li>
      <div className="bkw-member-main">
        <b>{m.name}</b> <span className="bk-muted bk-small">{m.relation} · {role}</span>
        <div className="bk-small bk-muted">{m.joinedAt ? `마지막 접속 ${timeAgo(m.lastSeenAt ?? m.joinedAt)}` : '아직 안 열어 봤어요'}{m.phone ? ` · ${m.phone}` : ''}</div>
      </div>
      {link && m.id !== view.me.id && (
        <div className="bk-row">
          <button className="btn" onClick={() => void send()}>보내기</button>
          <button className="btn btn-ghost" onClick={() => void copyText(link).then(ok => toast(ok ? '링크를 복사했어요' : '복사하지 못했어요'))}>복사</button>
          <button className="btn btn-ghost" onClick={() => setConfirmRotate(true)}>새 링크</button>
          {m.role === 'family' && <button className="btn btn-ghost" onClick={() => void run(`rm${m.id}`, async () => setView(await api<BookView>(`/me/members/${m.id}`, { method: 'DELETE', token })), '뺐어요')}>빼기</button>}
        </div>
      )}
      {confirmRotate && (
        <Dialog title={`${m.name}님 링크 바꾸기`} onClose={() => setConfirmRotate(false)} actions={<>
          <button className="btn btn-ghost" onClick={() => setConfirmRotate(false)}>취소</button>
          <button className="btn btn-primary" onClick={() => void run(`rot${m.id}`, async () => {
            const r = await api<{ link: string; view: BookView }>(`/me/members/${m.id}/link`, { body: {}, token });
            setView(r.view); setConfirmRotate(false);
            await copyText(r.link);
          }, '새 링크를 만들고 복사했어요. 다시 보내 주세요.')}>새 링크 만들기</button>
        </>}>
          <p>예전 링크는 바로 열리지 않게 돼요. {m.role === 'senior' ? `${view.project.senior.callName}께` : `${m.name}님께`} 새 링크를 다시 보내 주셔야 해요.</p>
        </Dialog>
      )}
    </li>
  );
}

function InviteCard() {
  const { view, token, setView, run, busy, toast } = useWs();
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('');
  const [phone, setPhone] = useState('');
  const [made, setMade] = useState<{ member: BookMember; link: string } | null>(null);
  const open = ['onboarding', 'interviewing', 'drafting', 'review'].includes(view.project.stage);
  if (!open) return null;
  const submit = () => run('invite', async () => {
    const r = await api<{ member: BookMember; link: string; view: BookView }>('/me/members', { body: { name, relation, phone }, token });
    setView(r.view); setMade({ member: r.member, link: r.link }); setName(''); setRelation(''); setPhone('');
  });
  return (
    <div className="bk-card">
      <h2>형제자매·손주 초대</h2>
      <p className="bk-small bk-muted">초대받은 가족은 이야기를 읽고, 질문과 사진, 편지를 남길 수 있어요. 설정이나 확정은 주문하신 분만 할 수 있어요.</p>
      {made ? (
        <div className="bk-banner" style={{ marginTop: 12 }}>
          <p><b>{made.member.name}</b>님 링크가 만들어졌어요. 지금 보내 주세요.</p>
          <div className="bk-row" style={{ marginTop: 8 }}>
            <button className="btn btn-primary" onClick={() => void shareLink(inviteText(view, made.member), made.link).then(r => toast(r === 'copied' ? '메시지와 링크를 복사했어요' : r === 'shared' ? '보냈어요' : '복사하지 못했어요'))}>메시지와 링크 보내기</button>
            <button className="btn btn-ghost" onClick={() => setMade(null)}>한 명 더 초대</button>
          </div>
        </div>
      ) : (
        <form onSubmit={e => { e.preventDefault(); void submit(); }} style={{ marginTop: 12 }}>
          <div className="bk-grid2">
            <div className="bk-field"><label className="bk-label" htmlFor="iv-name">이름</label><input id="iv-name" className="input" value={name} maxLength={20} onChange={e => setName(e.target.value)} /></div>
            <div className="bk-field"><label className="bk-label" htmlFor="iv-phone">휴대폰 (선택)</label><input id="iv-phone" className="input" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="알림을 받으려면 적어 주세요" /></div>
          </div>
          <div className="bk-field" style={{ marginTop: 16 }}>
            <span className="bk-label" id="iv-rel">{view.project.senior.callName}와의 관계</span>
            <div className="bk-seg" role="group" aria-labelledby="iv-rel">
              {RELATIONS.map(r => <button type="button" key={r} aria-pressed={relation === r} onClick={() => setRelation(r)}>{r}</button>)}
            </div>
          </div>
          <div className="bk-row" style={{ marginTop: 16 }}><button className="btn btn-primary" disabled={!name.trim() || !relation || busy === 'invite'}>초대 링크 만들기</button></div>
        </form>
      )}
    </div>
  );
}
