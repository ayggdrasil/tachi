// 책 tab: the book as it will be printed (same HTML as the printer's PDF), family letters, dedication and shipping.
import { useEffect, useState } from 'react';
import type { BookView } from '../../../../../shared/book';
import { api } from '../api';
import { useWs } from './ui';

const OPEN = ['onboarding', 'interviewing', 'drafting', 'review'];

export function BookPanel() {
  const { view, token } = useWs();
  const [html, setHtml] = useState<string>('');
  const [err, setErr] = useState('');
  const stamp = `${view.stories.length}:${view.stories.map(s => s.version).join(',')}:${view.letters.length}:${view.project.updatedAt}`;
  useEffect(() => {
    let alive = true;
    fetch('/api/book/me/book.html', { headers: { authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then(t => { if (alive) { setHtml(t); setErr(''); } })
      .catch(() => { if (alive) setErr('미리보기를 불러오지 못했어요.'); });
    return () => { alive = false; };
  }, [token, stamp]);
  const isOrg = view.me.role === 'organizer';
  const open = OPEN.includes(view.project.stage);
  return (
    <div className="bk-stack">
      <div className="bk-card">
        <div className="bk-row">
          <h2 style={{ margin: 0 }}>책 미리보기</h2>
          <span className="bk-sp" />
          <a className="btn" href={`/api/book/me/book.html?t=${encodeURIComponent(token)}`} target="_blank" rel="noopener noreferrer">새 창에서 크게 보기</a>
        </div>
        <p className="bk-small bk-muted" style={{ marginTop: 6 }}>인쇄될 모습 그대로예요 (A5). 이야기를 고치면 바로 바뀌어요.{view.stories.some(s => s.needsCheck) ? ' 빨간 ‘확인 필요’ 표시는 인쇄본에는 나오지 않아요.' : ''}</p>
        {err ? <p className="bk-err" style={{ marginTop: 12 }}>{err}</p>
          : <iframe className="bkw-preview" title="책 미리보기" sandbox="" srcDoc={html || '<p style="font-family:sans-serif;color:#888;padding:24px">불러오는 중…</p>'} />}
      </div>
      {open && view.me.role !== 'senior' && <LetterForm />}
      {isOrg && open && <div className="bk-card"><DedicationForm /></div>}
      {isOrg && open && view.project.copies > 0 && <div className="bk-card"><ShippingForm /></div>}
    </div>
  );
}

function LetterForm() {
  const { view, token, setView, run, busy } = useWs();
  const mine = view.letters.find(l => l.memberId === view.me.id);
  const [text, setText] = useState(mine?.text ?? '');
  useEffect(() => { setText(mine?.text ?? ''); }, [mine?.text]);
  return (
    <div className="bk-card">
      <h2>{view.project.senior.callName}께 드리는 편지</h2>
      <p className="bk-small bk-muted">책 마지막 ‘가족이 드리는 편지’에 실려요. 한 사람당 한 통, 확정 전까지 고칠 수 있어요.</p>
      <label className="sr-only" htmlFor="lt-text">편지</label>
      <textarea id="lt-text" className="input" rows={6} maxLength={2000} value={text} onChange={e => setText(e.target.value)} style={{ marginTop: 12 }}
        placeholder={`${view.project.senior.callName}, …`} />
      <div className="bk-row" style={{ marginTop: 8 }}>
        <span className="bk-small bk-muted">{text.length}/2000</span><span className="bk-sp" />
        <button className="btn btn-primary" disabled={busy === 'letter' || text === (mine?.text ?? '')} onClick={() => void run('letter', async () => setView(await api<BookView>('/me/letter', { method: 'PUT', body: { text }, token })), text.trim() ? '편지를 저장했어요' : '편지를 지웠어요')}>저장</button>
      </div>
    </div>
  );
}

export function DedicationForm() {
  const { view, token, setView, run, busy } = useWs();
  const [text, setText] = useState(view.project.dedication ?? '');
  const [title, setTitle] = useState(view.project.title);
  const dirty = text !== (view.project.dedication ?? '') || title !== view.project.title;
  return (
    <div>
      <h3>책 제목과 첫 장 헌사</h3>
      <div className="bk-field" style={{ marginTop: 8 }}><label className="bk-label" htmlFor="dd-title">책 제목</label><input id="dd-title" className="input" maxLength={30} value={title} onChange={e => setTitle(e.target.value)} /></div>
      <div className="bk-field"><label className="bk-label" htmlFor="dd-text">헌사 <span className="bk-hint">(표지 다음 장에 한두 줄)</span></label>
        <textarea id="dd-text" className="input" rows={3} maxLength={600} value={text} onChange={e => setText(e.target.value)} placeholder={`팔순을 맞으신 ${view.project.senior.callName}께, 사랑을 담아.`} /></div>
      <div className="bk-row" style={{ marginTop: 8 }}><button className="btn" disabled={!dirty || busy === 'ded' || !title.trim()} onClick={() => void run('ded', async () => setView(await api<BookView>('/me/project', { method: 'PATCH', body: { title, dedication: text }, token })), '저장했어요')}>저장</button></div>
    </div>
  );
}

export function ShippingForm() {
  const { view, token, setView, run, busy } = useWs();
  const s = view.project.shipping;
  const [f, setF] = useState({ name: s?.name ?? view.me.name, phone: s?.phone ?? view.me.phone ?? '', postcode: s?.postcode ?? '', address: s?.address ?? '', memo: s?.memo ?? '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div style={{ marginTop: 16 }}>
      <h3>책 받을 곳</h3>
      <div className="bk-grid2" style={{ marginTop: 8 }}>
        <div className="bk-field"><label className="bk-label" htmlFor="sh-name">받는 분</label><input id="sh-name" className="input" value={f.name} onChange={set('name')} maxLength={20} /></div>
        <div className="bk-field"><label className="bk-label" htmlFor="sh-phone">연락처</label><input id="sh-phone" className="input" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
      </div>
      <div className="bk-field" style={{ marginTop: 16 }}><label className="bk-label" htmlFor="sh-addr">주소</label><input id="sh-addr" className="input" value={f.address} onChange={set('address')} maxLength={200} placeholder="도로명 주소와 동·호수" /></div>
      <div className="bk-grid2" style={{ marginTop: 16 }}>
        <div className="bk-field"><label className="bk-label" htmlFor="sh-post">우편번호</label><input id="sh-post" className="input" inputMode="numeric" value={f.postcode} onChange={set('postcode')} maxLength={10} /></div>
        <div className="bk-field"><label className="bk-label" htmlFor="sh-memo">배송 메모</label><input id="sh-memo" className="input" value={f.memo} onChange={set('memo')} maxLength={100} placeholder="예: 경비실에 맡겨 주세요" /></div>
      </div>
      <div className="bk-row" style={{ marginTop: 8 }}>
        <button className="btn" disabled={busy === 'ship' || !f.name.trim() || !f.address.trim()} onClick={() => void run('ship', async () => setView(await api<BookView>('/me/project', { method: 'PATCH', body: { shipping: f }, token })), '배송지를 저장했어요')}>배송지 저장</button>
        {s?.address && <span className="bk-small bk-muted">저장됨: {s.address}</span>}
      </div>
    </div>
  );
}
