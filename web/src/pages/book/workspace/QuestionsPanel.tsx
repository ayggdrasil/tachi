// 질문·사진 tab: family questions (asked first, credited in the book), old photos ("이 사진 이야기 여쭤봐 주세요"),
// and the plan question bank by chapter.
import { useRef, useState } from 'react';
import { CHAPTERS, type BookQuestion, type BookView, type QuestionStatus } from '../../../../../shared/book';
import { api, uploadPhoto } from '../api';
import { memberName, useWs } from './ui';

const STATUS: Record<QuestionStatus, string> = { queued: '기다리는 중', asked: '여쭤보는 중', answered: '답을 들었어요', skipped: '나중에 다시' };
const OPEN = ['onboarding', 'interviewing', 'drafting', 'review'];
const EXAMPLES = ['엄마, 아빠를 처음 만났을 때 어땠어요?', '제가 태어나던 날 기억나세요?', '할머니(엄마의 엄마)는 어떤 분이셨어요?', '가장 힘들었던 시절을 어떻게 버티셨어요?'];

export function QuestionsPanel() {
  const { view } = useWs();
  const open = OPEN.includes(view.project.stage);
  const family = view.questions.filter(q => q.source !== 'plan').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div className="bk-stack">
      {open && <AskCard />}
      {open && <PhotoCard />}
      <div className="bk-card">
        <h2>가족이 남긴 질문 {family.length ? `(${family.length})` : ''}</h2>
        {family.length ? <ul className="bkw-qlist">{family.map(q => <QuestionRow key={q.id} q={q} />)}</ul>
          : <p className="bk-muted bk-small">아직 없어요. 가족이 남긴 질문은 기본 질문보다 먼저 여쭤봐요.</p>}
      </div>
      {view.photos.length > 0 && (
        <div className="bk-card">
          <h2>보낸 사진 ({view.photos.length})</h2>
          <div className="bkw-grid">
            {view.photos.map(p => (
              <figure key={p.id}><img src={p.url} alt={p.caption ?? '사진'} loading="lazy" /><figcaption className="bk-small bk-muted">{[p.caption, p.year && `${p.year}년`].filter(Boolean).join(' · ') || memberName(view, p.uploadedBy)}</figcaption></figure>
            ))}
          </div>
        </div>
      )}
      <PlanQuestions />
    </div>
  );
}

function AskCard() {
  const { view, token, setView, run, busy } = useWs();
  const [text, setText] = useState('');
  const submit = () => run('ask', async () => { setView(await api<BookView>('/me/questions', { body: { text }, token })); setText(''); }, '질문을 남겼어요. 다음 인터뷰에서 여쭤볼게요.');
  return (
    <div className="bk-card">
      <h2>{view.project.senior.callName}께 여쭤보고 싶은 것</h2>
      <p className="bk-small bk-muted">평소에 궁금했지만 못 여쭤본 걸 남겨 주세요. 답을 들으면 알려 드리고, 책에도 “{view.me.relation} {view.me.name}의 질문”으로 실려요.</p>
      <form onSubmit={e => { e.preventDefault(); if (text.trim().length >= 4) void submit(); }} style={{ marginTop: 12 }}>
        <label className="sr-only" htmlFor="ask-text">질문</label>
        <textarea id="ask-text" className="input" rows={3} maxLength={200} value={text} onChange={e => setText(e.target.value)} placeholder={EXAMPLES[0]} />
        <div className="bk-seg" style={{ marginTop: 8 }} aria-label="예시 질문">
          {EXAMPLES.map(x => <button type="button" key={x} onClick={() => setText(x)}>{x}</button>)}
        </div>
        <div className="bk-row" style={{ marginTop: 12 }}><button className="btn btn-primary" disabled={text.trim().length < 4 || busy === 'ask'}>질문 남기기</button></div>
      </form>
    </div>
  );
}

function PhotoCard() {
  const { token, setView, run, busy, toast } = useWs();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>('');
  const [caption, setCaption] = useState('');
  const [year, setYear] = useState('');
  const [ask, setAsk] = useState(true);
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) { toast('사진 파일만 올릴 수 있어요.'); return; }
    setFile(f); setPreview(URL.createObjectURL(f));
  };
  const submit = () => run('photo', async () => {
    const url = await uploadPhoto(token, file!);
    const r = await api<{ view: BookView }>('/me/photos', { body: { url, caption, year: year ? Number(year) : undefined, askAbout: ask }, token });
    setView(r.view);
    setFile(null); setPreview(''); setCaption(''); setYear('');
    if (fileRef.current) fileRef.current.value = '';
  }, ask ? '사진을 올렸어요. 다음 인터뷰에서 이 사진 이야기를 여쭤볼게요.' : '사진을 올렸어요.');
  return (
    <div className="bk-card">
      <h2>옛 사진 보내기</h2>
      <p className="bk-small bk-muted">앨범 속 사진을 휴대폰으로 찍어 올려 주세요. 타치가 사진을 보여 드리며 그때 이야기를 여쭤봐요.</p>
      <input ref={fileRef} id="ph-file" type="file" accept="image/*" className="sr-only" onChange={e => pick(e.target.files?.[0])} />
      {!file ? (
        <label htmlFor="ph-file" className="btn bkw-drop" style={{ marginTop: 12 }}>사진 고르기</label>
      ) : (
        <div className="bkw-photo-form">
          <img src={preview} alt="고른 사진 미리보기" className="bk-photo" />
          <div>
            <div className="bk-field"><label className="bk-label" htmlFor="ph-cap">어떤 사진인가요? (아는 만큼)</label><input id="ph-cap" className="input" maxLength={120} value={caption} onChange={e => setCaption(e.target.value)} placeholder="예: 1976년 결혼식" /></div>
            <div className="bk-field"><label className="bk-label" htmlFor="ph-year">찍은 해</label><input id="ph-year" className="input" inputMode="numeric" value={year} onChange={e => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="모르면 비워 두세요" /></div>
            <label className="bk-check" style={{ marginTop: 12 }}><input type="checkbox" checked={ask} onChange={e => setAsk(e.target.checked)} /><span>이 사진 이야기를 여쭤봐 주세요</span></label>
            <div className="bk-row" style={{ marginTop: 12 }}>
              <button className="btn btn-primary" disabled={busy === 'photo'} onClick={() => void submit()}>{busy === 'photo' ? '올리는 중…' : '올리기'}</button>
              <button className="btn btn-ghost" onClick={() => { setFile(null); setPreview(''); }}>다시 고르기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function QuestionRow({ q }: { q: BookQuestion }) {
  const { view, token, setView, run } = useWs();
  const mine = q.askedBy === view.me.id || view.me.role === 'organizer';
  const photo = q.photoId ? view.photos.find(p => p.id === q.photoId) : undefined;
  return (
    <li>
      {photo && <img src={photo.url} alt="" className="bkw-qthumb" />}
      <div className="bkw-qtext">
        <p>{q.text}</p>
        <span className="bk-small bk-muted">{memberName(view, q.askedBy)} · {STATUS[q.status]}</span>
      </div>
      {mine && (q.status === 'queued' || q.status === 'skipped') && (
        <button className="btn btn-ghost" onClick={() => void run(`dq${q.id}`, async () => setView(await api<BookView>(`/me/questions/${q.id}`, { method: 'DELETE', token })), '지웠어요')}>지우기</button>
      )}
    </li>
  );
}

function PlanQuestions() {
  const { view } = useWs();
  const [open, setOpen] = useState(false);
  const plan = view.questions.filter(q => q.source === 'plan');
  const answered = plan.filter(q => q.status === 'answered').length;
  return (
    <div className="bk-card">
      <button className="bkw-disclosure" aria-expanded={open} onClick={() => setOpen(!open)}>타치의 기본 질문 {plan.length}개 · {answered}개 답함</button>
      {open && CHAPTERS.map(c => (
        <div key={c.key} style={{ marginTop: 16 }}>
          <h3>{c.title} <span className="bk-muted bk-small">{c.subtitle}</span></h3>
          <ul className="bkw-plan">
            {plan.filter(q => q.chapter === c.key).map(q => <li key={q.id} className={q.status}><span>{q.text}</span><span className="bk-small bk-muted">{STATUS[q.status]}</span></li>)}
          </ul>
        </div>
      ))}
    </div>
  );
}
