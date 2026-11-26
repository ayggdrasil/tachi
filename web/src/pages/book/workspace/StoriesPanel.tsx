// 이야기 tab: every story by chapter. Everyone reads, hearts and comments; the organizer edits, moves and sets aside.
import { useState } from 'react';
import { CHAPTERS, chapterByKey, type BookStory, type BookView } from '../../../../../shared/book';
import { api } from '../api';
import { Dialog, memberName, timeAgo, useWs } from './ui';

const OPEN = ['onboarding', 'interviewing', 'drafting', 'review'];

export function StoriesPanel() {
  const { view } = useWs();
  if (!view.stories.length) {
    return <div className="bk-card bk-empty">아직 이야기가 없어요. 부모님이 첫 질문에 답하시면 여기에 차곡차곡 쌓여요.</div>;
  }
  return (
    <div className="bk-stack">
      {CHAPTERS.map(c => {
        const list = view.stories.filter(s => s.chapter === c.key).sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.createdAt.localeCompare(b.createdAt));
        if (!list.length) return null;
        return (
          <section key={c.key} aria-labelledby={`ch-${c.key}`}>
            <h2 id={`ch-${c.key}`} className="bkw-chapter">{c.title} <small>{c.subtitle} · {list.length}편</small></h2>
            <div className="bk-stack">{list.map(s => <StoryCard key={s.id} story={s} />)}</div>
          </section>
        );
      })}
    </div>
  );
}

function StoryCard({ story: s }: { story: BookStory }) {
  const { view, token, setView, run, busy } = useWs();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState('');
  const isOrg = view.me.role === 'organizer';
  const editable = OPEN.includes(view.project.stage);
  const q = view.questions.find(x => x.id === s.questionId);
  const photos = s.photoIds.map(id => view.photos.find(p => p.id === id)).filter(Boolean);
  if (s.hidden && s.hiddenBy === 'senior') {
    return <article className="bk-card bkw-story is-hidden"><p className="bk-muted">{view.project.senior.callName}께서 빼 두신 이야기예요. 책에 들어가지 않고, 내용은 {view.project.senior.callName}만 보실 수 있어요.</p></article>;
  }
  const hearted = s.hearts.includes(view.me.id);
  const post = (path: string, body: unknown, key: string, ok?: string) => run(key, async () => setView(await api<BookView>(path, { body, token })), ok);
  return (
    <article className={`bk-card bkw-story${s.hidden ? ' is-hidden' : ''}`} aria-labelledby={`st-${s.id}`}>
      <div className="bk-row">
        <h3 id={`st-${s.id}`} className="bk-serif bkw-story-title">{s.title}</h3>
        <span className="bk-sp" />
        {s.needsCheck && <span className="bk-pill warn" title="AI가 정리하면서 확인하지 못한 내용이 있어요">확인 필요</span>}
        {s.hidden && <span className="bk-pill">책에서 뺌</span>}
      </div>
      <p className="bk-small bk-muted">{[s.year && `${s.year}년`, s.place, q?.askedBy && `${memberName(view, q.askedBy)}의 질문`, timeAgo(s.createdAt)].filter(Boolean).join(' · ')}</p>
      {photos.length > 0 && <div className="bkw-photos">{photos.map(p => <img key={p!.id} src={p!.url} alt={p!.caption ?? s.title} className="bk-photo" loading="lazy" />)}</div>}
      <div className={`bkw-storybody${open ? '' : ' clamp'}`}>{open ? s.body : s.body.replace(/\s*\n+\s*/g, ' ')}</div>
      {!open && s.body.length > 140 && <button className="bk-link-btn bk-small" onClick={() => setOpen(true)}>더 읽기</button>}
      {open && s.pullQuote && <p className="bk-quote" style={{ marginTop: 12 }}>“{s.pullQuote}”</p>}
      {open && q && <p className="bk-small bk-muted" style={{ marginTop: 8 }}>질문: {q.text}</p>}

      <div className="bk-row bkw-story-actions">
        <button className="btn btn-ghost" aria-pressed={hearted} disabled={busy === `h${s.id}`} onClick={() => void post(`/me/stories/${s.id}/heart`, {}, `h${s.id}`)}>
          {hearted ? '♥' : '♡'} {s.hearts.length || ''}<span className="sr-only">좋아요</span>
        </button>
        <span className="bk-small bk-muted">한마디 {s.comments.length}</span>
        <span className="bk-sp" />
        {isOrg && editable && <button className="btn" onClick={() => setEditing(true)}>고치기</button>}
        {isOrg && editable && (
          <button className="btn btn-ghost" disabled={!!busy} onClick={() => void run(`hide${s.id}`, async () => setView(await api<BookView>(`/me/stories/${s.id}`, { method: 'PATCH', body: { hidden: !s.hidden }, token })), s.hidden ? '책에 다시 넣었어요' : '책에서 뺐어요')}>
            {s.hidden ? '책에 넣기' : '책에서 빼기'}
          </button>
        )}
      </div>
      {s.comments.length > 0 && (
        <ul className="bkw-comments">
          {s.comments.map(c => <li key={c.id}><b>{memberName(view, c.memberId) || '가족'}</b> {c.text}<span className="bk-muted"> · {timeAgo(c.at)}</span></li>)}
        </ul>
      )}
      {view.me.role !== 'senior' && (
        <form className="bkw-comment-form" onSubmit={e => { e.preventDefault(); if (!comment.trim()) return; void post(`/me/stories/${s.id}/comments`, { text: comment }, `c${s.id}`).then(() => setComment('')); }}>
          <label className="sr-only" htmlFor={`cm-${s.id}`}>한마디 남기기</label>
          <input id={`cm-${s.id}`} className="input" placeholder="한마디 남기기 (예: 엄마 이 얘기 처음 들어요!)" value={comment} onChange={e => setComment(e.target.value)} maxLength={500} />
          <button className="btn" disabled={!comment.trim() || busy === `c${s.id}`}>남기기</button>
        </form>
      )}
      {editing && <EditDialog story={s} onClose={() => setEditing(false)} />}
    </article>
  );
}

function EditDialog({ story, onClose }: { story: BookStory; onClose: () => void }) {
  const { view, token, setView, run, busy } = useWs();
  const [title, setTitle] = useState(story.title);
  const [body, setBody] = useState(story.body);
  const [chapter, setChapter] = useState(story.chapter);
  const [year, setYear] = useState(story.year ? String(story.year) : '');
  const [photoIds, setPhotoIds] = useState(story.photoIds);
  const save = () => run('edit', async () => {
    setView(await api<BookView>(`/me/stories/${story.id}`, { method: 'PATCH', body: { title, body, chapter, year: year ? Number(year) : null, photoIds }, token }));
    onClose();
  }, '고쳤어요');
  return (
    <Dialog title="이야기 고치기" onClose={onClose} actions={<>
      <button className="btn btn-ghost" onClick={onClose}>취소</button>
      <button className="btn btn-primary" disabled={!!busy || !title.trim() || body.trim().length < 10} onClick={() => void save()}>저장</button>
    </>}>
      <p className="bk-small bk-muted" style={{ marginBottom: 12 }}>부모님 말씀의 뜻이 바뀌지 않게, 틀린 사실과 어색한 문장만 고쳐 주세요.{story.needsCheck ? ' 저장하면 ‘확인 필요’ 표시가 사라져요.' : ''}</p>
      <div className="bk-field"><label className="bk-label" htmlFor="ed-title">제목</label><input id="ed-title" className="input" value={title} maxLength={30} onChange={e => setTitle(e.target.value)} /></div>
      <div className="bk-grid2" style={{ marginTop: 16 }}>
        <div className="bk-field"><label className="bk-label" htmlFor="ed-ch">들어갈 장</label>
          <select id="ed-ch" className="input" value={chapter} onChange={e => setChapter(e.target.value as typeof chapter)}>
            {CHAPTERS.map(c => <option key={c.key} value={c.key}>{c.title}</option>)}
          </select></div>
        <div className="bk-field"><label className="bk-label" htmlFor="ed-year">연도</label><input id="ed-year" className="input" inputMode="numeric" value={year} onChange={e => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="모르면 비워 두세요" /></div>
      </div>
      <div className="bk-field" style={{ marginTop: 16 }}><label className="bk-label" htmlFor="ed-body">본문 <span className="bk-hint">(문단은 빈 줄로 나눠요)</span></label>
        <textarea id="ed-body" className="input" rows={12} value={body} onChange={e => setBody(e.target.value)} /></div>
      {view.photos.length > 0 && (
        <div className="bk-field" style={{ marginTop: 16 }}>
          <span className="bk-label">함께 실을 사진 (4장까지)</span>
          <div className="bkw-photo-pick">
            {view.photos.map(p => {
              const on = photoIds.includes(p.id);
              return (
                <button type="button" key={p.id} aria-pressed={on} onClick={() => setPhotoIds(on ? photoIds.filter(x => x !== p.id) : [...photoIds, p.id].slice(0, 4))}>
                  <img src={p.url} alt={p.caption ?? '사진'} /><span>{on ? '✓ 넣음' : '넣기'}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <p className="bk-hint" style={{ marginTop: 8 }}>{chapterByKey(chapter)?.subtitle}</p>
    </Dialog>
  );
}
