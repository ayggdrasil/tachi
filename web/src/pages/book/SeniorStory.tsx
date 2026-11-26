// /s/:token — the senior's own interview room for the Memory Book (타치 추억책).
// Built for people in their 70s–90s: one question at a time, answer by voice or typing, big type and buttons,
// at most two primary actions on screen. Korean only. Talks to the server only through ./api.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import type { BookPhoto, BookSession, BookStory, BookView } from '../../../../shared/book';
import { ApiError, api, getView, uploadPhoto } from './api';
import './book.css';
import './senior-story.css';

type Screen = 'home' | 'session' | 'saved' | 'stories';
type SessionRes = { session: BookSession; story?: BookStory; skipped?: boolean; view: BookView };
const SKIP_TEXT = '다른 질문 주세요';

// ── read aloud (Korean TTS, independent of the demo locale) ────────────────
function ReadAloud({ text, label = '읽어 주기' }: { text: string; label?: string }) {
  const [on, setOn] = useState(false);
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  useEffect(() => { if (supported) { window.speechSynthesis.cancel(); setOn(false); } }, [text, supported]);
  useEffect(() => () => { if (supported) window.speechSynthesis.cancel(); }, [supported]);
  if (!supported || !text) return null;
  const toggle = () => {
    const synth = window.speechSynthesis;
    synth.cancel();
    if (on) { setOn(false); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR'; u.rate = 0.9;
    const ko = synth.getVoices().find(v => v.lang?.toLowerCase().startsWith('ko'));
    if (ko) u.voice = ko;
    u.onend = () => setOn(false); u.onerror = () => setOn(false);
    setOn(true);
    synth.speak(u);
  };
  return (
    <button type="button" className="bks-read" aria-pressed={on} onClick={toggle}>
      <span aria-hidden="true" className="bks-read-ic">{on ? '■' : '▶'}</span>{on ? '그만 읽기' : label}
    </button>
  );
}

// ── dictation (Web Speech API, ko-KR) ──────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rec = any;
const NO_VOICE = '말하기가 안 되면 글로 적어 주셔도 돼요.';
function useDictation(onText: (t: string) => void) {
  const Ctor: Rec = typeof window !== 'undefined'
    ? ((window as unknown as Record<string, unknown>).SpeechRecognition ?? (window as unknown as Record<string, unknown>).webkitSpeechRecognition) : null;
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string>();
  const rec = useRef<Rec>(null);
  const cb = useRef(onText);
  cb.current = onText;
  useEffect(() => () => { try { rec.current?.abort(); } catch { /* gone */ } }, []);
  const start = (base: string) => {
    if (!Ctor) { setError(NO_VOICE); return; }
    try {
      const r = new Ctor();
      r.lang = 'ko-KR'; r.interimResults = true; r.continuous = true;
      const head = base.trim() ? `${base.trim()} ` : '';
      r.onresult = (e: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => {
        let text = '';
        for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
        cb.current(head + text.trim());
      };
      r.onerror = (e: { error?: string }) => {
        if (e.error === 'aborted') return;
        if (e.error === 'no-speech') setError('잘 안 들렸어요. 마이크를 다시 누르고 말씀해 주세요.');
        else if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setError(`마이크를 쓸 수 없어요. ${NO_VOICE}`);
        else setError(NO_VOICE);
      };
      r.onend = () => setListening(false);
      r.start();
      rec.current = r;
      setError(undefined);
      setListening(true);
    } catch { setError(NO_VOICE); setListening(false); }
  };
  const stop = () => { try { rec.current?.stop(); } catch { /* already stopped */ } setListening(false); };
  return { supported: !!Ctor, listening, error, setError, start, stop };
}

const paragraphs = (body: string) => body.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);

// ── page ───────────────────────────────────────────────────────────────────
export default function SeniorStory() {
  const { token = '' } = useParams();
  const [view, setView] = useState<BookView>();
  const [loadErr, setLoadErr] = useState<ApiError>();
  const [screen, setScreen] = useState<Screen>('home');
  const [session, setSession] = useState<BookSession>();
  const [saved, setSaved] = useState<BookStory>();
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [noMore, setNoMore] = useState(false);
  const [notice, setNotice] = useState<string>();

  const load = useCallback(async () => {
    setLoadErr(undefined);
    try {
      const v = await getView(token);
      setView(v);
      if (v.openSession) setSession(v.openSession);
    } catch (e) { setLoadErr(e instanceof ApiError ? e : new ApiError(0, '잠시 문제가 생겼어요.')); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { document.title = '타치 추억책 · 내 이야기'; }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [screen]);

  /** run a request with the waiting state ("타치가 듣고 있어요…" → after 3s "정리하고 있어요…") */
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setSlow(false); setNotice(undefined);
    const t = window.setTimeout(() => setSlow(true), 3000);
    try { return await fn(); }
    catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(0, '잠시 문제가 생겼어요.');
      if (err.status === 401) setLoadErr(err);
      else if (err.status === 409 && /질문/.test(err.message)) { setNoMore(true); setScreen('home'); }
      else if (err.status === 428) { await load(); setScreen('home'); }
      else setNotice(err.status === 0 ? '인터넷 연결이 끊겼어요. 잠시 뒤에 다시 눌러 주세요.' : err.message);
      return undefined;
    } finally { window.clearTimeout(t); setBusy(false); setSlow(false); }
  };

  const applySessionRes = (r: SessionRes) => {
    setView(r.view);
    if (r.story) { setSaved(r.story); setSession(undefined); setScreen('saved'); return; }
    if (r.session.status === 'open') { setSession(r.session); setScreen('session'); return; }
    setSession(undefined); setScreen('home');
  };

  const startOrResume = async () => {
    if (session && session.status === 'open') { setScreen('session'); return; }
    const r = await run(() => api<{ session: BookSession; view: BookView }>('/me/sessions', { token, body: {} }));
    if (r) { setNoMore(false); setView(r.view); setSession(r.session); setScreen('session'); }
  };
  const consent = async () => {
    const v = await run(() => api<BookView>('/me/consent', { token, body: {} }));
    if (v) setView(v);
  };
  const setHidden = async (story: BookStory, hidden: boolean) => {
    const v = await run(() => api<BookView>(`/me/stories/${story.id}`, { token, method: 'PATCH', body: { hidden } }));
    if (v) {
      setView(v);
      const updated = v.stories.find(x => x.id === story.id);
      if (updated && saved?.id === story.id) setSaved(updated);
      setNotice(hidden ? '책에서 뺐어요. 가족도 이 이야기를 볼 수 없어요.' : '다시 책에 넣었어요.');
    }
  };

  // ── render ──
  if (loadErr) {
    const changed = loadErr.status === 401;
    return (
      <Shell>
        <div className="bks-center">
          <h1 className="bks-h1">{changed ? '링크가 바뀌었어요' : '잠시 문제가 생겼어요'}</h1>
          <p className="bks-lead">{changed ? '가족에게 새 링크를 받아 주세요.' : loadErr.status === 0 ? '인터넷 연결을 확인해 주세요.' : loadErr.message}</p>
          {!changed && <button type="button" className="btn btn-primary bks-btn" onClick={() => void load()}>다시 시도하기</button>}
        </div>
      </Shell>
    );
  }
  if (!view) return <Shell><div className="bks-center" role="status"><p className="bks-lead">불러오는 중…</p></div></Shell>;

  const p = view.project;
  const call = p.senior.callName || '어르신';
  const stage = p.stage;

  if (stage === 'cancelled') {
    return <Shell><div className="bks-center"><h1 className="bks-h1">이 추억책은 멈춰 있어요</h1><p className="bks-lead">궁금한 점은 가족에게 물어봐 주세요.</p></div></Shell>;
  }
  if (stage === 'onboarding' || stage === 'awaiting_payment') {
    return (
      <Shell>
        <div className="bks-center">
          <p className="bks-kicker">{call}, 안녕하세요</p>
          <h1 className="bks-h1">곧 시작해요</h1>
          <p className="bks-lead">가족이 준비를 마치면 타치가 첫 질문을 드려요.</p>
        </div>
      </Shell>
    );
  }

  if (stage === 'interviewing' && !p.seniorConsentAt) {
    return (
      <Shell>
        <main className="bks-main">
          <p className="bks-kicker">{call}, 안녕하세요</p>
          <h1 className="bks-h1">시작하기 전에 알려 드릴게요</h1>
          <ul className="bks-points">
            <li>타치가 질문을 하나씩 드려요.</li>
            <li>말로 대답하시면 글로 바뀌어요. 글로 적으셔도 돼요.</li>
            <li>들려주신 이야기는 가족이 읽고 책으로 만들어요.</li>
            <li>“이건 빼 주세요” 하시면 책에서 빠지고, 가족도 못 봐요.</li>
            <li>글을 다듬을 때 해외 AI 서비스를 써요.</li>
          </ul>
          {notice && <p className="bks-notice" role="alert">{notice}</p>}
          <div className="bks-actions">
            <button type="button" className="btn btn-primary bks-btn bks-btn-block" disabled={busy} onClick={() => void consent()}>
              {busy ? '잠시만요…' : '좋아요, 시작할게요'}
            </button>
          </div>
        </main>
      </Shell>
    );
  }

  if (screen === 'stories' || stage !== 'interviewing') {
    const header = stage === 'interviewing' ? null : (
      {
        drafting: { h: '들려주신 이야기로 책을 만들고 있어요', l: '가족이 원고를 읽고 있어요. 조금만 기다려 주세요.' },
        review: { h: '들려주신 이야기로 책을 만들고 있어요', l: '가족이 원고를 읽고 있어요. 조금만 기다려 주세요.' },
        production: { h: '책을 만들고 있어요', l: '인쇄소에서 한 장 한 장 만들고 있어요.' },
        shipped: { h: '책이 가고 있어요', l: '곧 집으로 도착해요.' },
        completed: { h: '책이 도착했어요', l: `${call}의 이야기가 책이 되었어요. 고맙습니다.` },
      } as Record<string, { h: string; l: string }>
    )[stage];
    return (
      <Shell>
        <main className="bks-main">
          {header ? (
            <>
              <p className="bks-kicker">{call}, 안녕하세요</p>
              <h1 className="bks-h1">{header.h}</h1>
              <p className="bks-lead">{header.l}</p>
            </>
          ) : (
            <div className="bks-row-head">
              <h1 className="bks-h1">내 이야기</h1>
              <button type="button" className="btn bks-btn-quiet" onClick={() => setScreen('home')}>처음으로</button>
            </div>
          )}
          {notice && <p className="bks-notice" role="status">{notice}</p>}
          <StoryList stories={view.stories} busy={busy} onHide={setHidden} />
          {!header && (
            <div className="bks-actions">
              <button type="button" className="btn btn-primary bks-btn bks-btn-block" onClick={() => setScreen('home')}>처음으로</button>
            </div>
          )}
        </main>
      </Shell>
    );
  }

  if (screen === 'saved' && saved) {
    const current = view.stories.find(x => x.id === saved.id) ?? saved;
    return (
      <Shell>
        <SavedStory story={current} busy={busy} notice={notice}
          onNext={() => void startOrResume()} onHome={() => { setSaved(undefined); setScreen('home'); }} onHide={setHidden} />
      </Shell>
    );
  }

  if (screen === 'session' && session) {
    return (
      <Shell compact>
        <SessionView key={session.id} token={token} session={session} view={view} busy={busy} slow={slow} notice={notice} setNotice={setNotice}
          onAnswer={async (text, via, photoId) => {
            const r = await run(() => api<SessionRes>(`/me/sessions/${session.id}/answer`, { token, body: { text, via, photoId } }));
            if (r) applySessionRes(r);
            return !!r;
          }}
          onSkip={async () => {
            const r = await run(() => api<SessionRes>(`/me/sessions/${session.id}/skip`, { token, body: {} }));
            if (r) applySessionRes(r);
          }}
          onFinish={async () => {
            const r = await run(() => api<SessionRes>(`/me/sessions/${session.id}/finish`, { token, body: {} }));
            if (r) applySessionRes(r);
          }}
          onPhoto={async (file) => {
            const r = await run(async () => {
              const url = await uploadPhoto(token, file);
              return api<{ photo: BookPhoto; view: BookView }>('/me/photos', { token, body: { url } });
            });
            if (r) setView(r.view);
            return r?.photo;
          }}
        />
      </Shell>
    );
  }

  // home
  const next = view.nextQuestion;
  const photo = next?.photoId ? view.photos.find(x => x.id === next.photoId) : undefined;
  const open = session && session.status === 'open' ? session : undefined;
  const done = view.progress.done;
  return (
    <Shell>
      <main className="bks-main">
        <p className="bks-kicker">타치 추억책</p>
        <h1 className="bks-h1">{call}, 안녕하세요</h1>
        <p className="bks-lead">{done > 0 ? `지금까지 이야기 ${done}편을 들려주셨어요.` : '오늘 첫 이야기를 들려주세요.'}</p>
        {notice && <p className="bks-notice" role="alert">{notice}</p>}
        {noMore && !open ? (
          <section className="bks-card">
            <p className="bks-q">준비된 질문을 다 여쭤봤어요. 가족이 새 질문을 남기면 알려 드릴게요.</p>
          </section>
        ) : open ? (
          <section className="bks-card" aria-labelledby="bks-q-open">
            <p className="bks-card-kicker">하던 이야기</p>
            <p className="bks-q" id="bks-q-open">{view.questions.find(q => q.id === open.questionId)?.text ?? open.turns.find(t => t.role === 'tachi')?.text.split(/(?<=[.?!])\s+/).at(-1) ?? ''}</p>
          </section>
        ) : next ? (
          <section className="bks-card" aria-labelledby="bks-q">
            <p className="bks-card-kicker">오늘의 질문</p>
            {photo && <img className="bks-qphoto" src={photo.url} alt={photo.caption ?? '가족이 보낸 사진'} />}
            <p className="bks-q" id="bks-q">{next.text}</p>
            <ReadAloud text={next.text} label="질문 읽어 주기" />
          </section>
        ) : (
          <section className="bks-card"><p className="bks-q">오늘은 쉬어 가요. 다음 질문을 준비하고 있어요.</p></section>
        )}
        <div className="bks-actions">
          {(open || (next && !noMore)) && (
            <button type="button" className="btn btn-primary bks-btn bks-btn-block" disabled={busy} onClick={() => void startOrResume()}>
              {busy ? '잠시만요…' : open ? '하던 이야기 이어 하기' : '이야기 시작하기'}
            </button>
          )}
          <button type="button" className="btn bks-btn bks-btn-block" onClick={() => setScreen('stories')}>
            내 이야기 보기{view.stories.length ? ` (${view.stories.length})` : ''}
          </button>
        </div>
      </main>
    </Shell>
  );
}

function Shell({ children, compact }: { children: ReactNode; compact?: boolean }) {
  return (
    <div className={`bk senior bks${compact ? ' bks-compact' : ''}`}>
      <header className="bks-bar"><span className="bk-logo">타치 <small>추억책</small></span></header>
      {children}
    </div>
  );
}

// ── interview ──────────────────────────────────────────────────────────────
function SessionView({ session, view, busy, slow, notice, setNotice, onAnswer, onSkip, onFinish, onPhoto }: {
  token: string; session: BookSession; view: BookView; busy: boolean; slow: boolean; notice?: string; setNotice: (s?: string) => void;
  onAnswer: (text: string, via: 'voice' | 'text', photoId?: string) => Promise<boolean>;
  onSkip: () => Promise<void>; onFinish: () => Promise<void>; onPhoto: (f: File) => Promise<BookPhoto | undefined>;
}) {
  const [text, setText] = useState('');
  const [source, setSource] = useState<'none' | 'voice' | 'typed'>('none');
  const [photo, setPhoto] = useState<{ id: string; url: string }>();
  const [confirmFinish, setConfirmFinish] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const lineRef = useRef<HTMLParagraphElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** the user was typing when they sent: give the (re-enabled) textarea focus back instead of the new line */
  const refocusInput = useRef(false);
  const dict = useDictation(t => { setText(t); setSource('voice'); });

  const tachiTurns = session.turns.filter(t => t.role === 'tachi');
  const latest = tachiTurns.at(-1)?.text ?? '';
  const earlier = session.turns.slice(0, session.turns.lastIndexOf(tachiTurns.at(-1)!));
  const question = view.questions.find(q => q.id === session.questionId);
  const qPhoto = question?.photoId ? view.photos.find(x => x.id === question.photoId) : undefined;
  const chips = (session.quickReplies ?? []).filter(c => c !== SKIP_TEXT);
  const said = session.turns.some(t => t.role === 'senior');

  // a new Tachi line: bring it into view; move focus to it only when the user is not typing
  useLayoutEffect(() => {
    const sc = scrollRef.current;
    if (sc) sc.scrollTop = sc.scrollHeight;
    if (busy) return;
    if (refocusInput.current) { refocusInput.current = false; taRef.current?.focus({ preventScroll: true }); return; }
    if (document.activeElement !== taRef.current) lineRef.current?.focus({ preventScroll: true });
  }, [latest, busy]);

  const send = async (value?: string) => {
    const t = (value ?? text).trim();
    if (!t || busy) return;
    if (dict.listening) dict.stop();
    const via = value === undefined && source === 'voice' ? 'voice' : 'text';
    refocusInput.current = value === undefined && source === 'typed';
    const ok = await onAnswer(t, via, photo?.id);
    if (ok) { setText(''); setSource('none'); setPhoto(undefined); }
    else refocusInput.current = false;
  };
  const toggleMic = () => {
    if (dict.listening) { dict.stop(); return; }
    dict.start(text);
  };
  const pickPhoto = async (f?: File) => {
    if (!f) return;
    setNotice(undefined);
    const ph = await onPhoto(f);
    if (ph) setPhoto({ id: ph.id, url: ph.url });
  };

  return (
    <main className="bks-session">
      <div className="bks-transcript" ref={scrollRef}>
        {qPhoto && <img className="bks-qphoto" src={qPhoto.url} alt={qPhoto.caption ?? '가족이 보낸 사진'} />}
        {earlier.length > 0 && (
          <ol className="bks-turns" aria-label="지금까지 나눈 이야기">
            {earlier.map((t, i) => (
              <li key={i} className={t.role === 'senior' ? 'bks-me' : 'bks-tachi'}>
                <span className="sr-only">{t.role === 'senior' ? '내 대답: ' : '타치: '}</span>{t.text}
              </li>
            ))}
          </ol>
        )}
        <section className="bks-now" aria-live="polite">
          <p className="bks-now-who">타치</p>
          {busy ? (
            <p className="bks-wait" role="status"><span className="bks-dots" aria-hidden="true"><i /><i /><i /></span>{slow ? '들려주신 이야기를 정리하고 있어요…' : '타치가 듣고 있어요…'}</p>
          ) : (
            <>
              <p className="bks-now-line" ref={lineRef} tabIndex={-1}>{latest}</p>
              <ReadAloud text={latest} />
            </>
          )}
        </section>
      </div>

      <div className="bks-dock">
        {notice && <p className="bks-notice" role="alert">{notice}</p>}
        {dict.error && <p className="bks-notice" role="alert">{dict.error}</p>}
        {chips.length > 0 && !busy && (
          <div className="bks-chips" role="group" aria-label="빠른 대답">
            {chips.map(c => <button key={c} type="button" className="chip bks-chip" onClick={() => void send(c)}>{c}</button>)}
          </div>
        )}
        {photo && (
          <div className="bks-attached">
            <img src={photo.url} alt="보여 주실 사진" />
            <span>사진을 같이 보낼게요</span>
            <button type="button" className="btn bks-btn-quiet" onClick={() => setPhoto(undefined)}>빼기</button>
          </div>
        )}
        <label className="sr-only" htmlFor="bks-answer">대답</label>
        <textarea id="bks-answer" ref={taRef} className="input bks-input" rows={2} value={text} disabled={busy}
          placeholder={dict.listening ? '듣고 있어요. 편하게 말씀하세요…' : '말하기를 누르고 말씀하시거나, 여기에 적어 주세요'}
          onChange={e => { setText(e.target.value); setSource(s => (s === 'voice' ? 'typed' : s === 'none' ? 'typed' : s)); }} />
        <div className="bks-send-row">
          <button type="button" className={`bks-round${dict.listening ? ' on' : ''}`} aria-pressed={dict.listening} disabled={busy} onClick={toggleMic}>
            <span className="bks-round-ic" aria-hidden="true">{dict.listening ? <StopIcon /> : <MicIcon />}</span>
            <span className="bks-round-label">{dict.listening ? '그만 듣기' : '말하기'}</span>
          </button>
          <button type="button" className="bks-round" disabled={busy} onClick={() => fileRef.current?.click()}>
            <span className="bks-round-ic" aria-hidden="true"><PhotoIcon /></span>
            <span className="bks-round-label">사진</span>
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { void pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className="btn btn-primary bks-btn bks-send" disabled={busy || !text.trim()} onClick={() => void send()}>보내기</button>
        </div>
        {confirmFinish ? (
          <div className="bks-confirm" role="group" aria-label="오늘은 여기까지">
            <p>{said ? '지금까지 하신 이야기를 책에 담을게요.' : '아직 하신 이야기가 없어요. 이 질문은 다음에 다시 여쭤볼게요.'}</p>
            <div className="bks-two">
              <button type="button" className="btn btn-primary bks-btn" disabled={busy} onClick={() => { setConfirmFinish(false); void onFinish(); }}>네, 여기까지</button>
              <button type="button" className="btn bks-btn" onClick={() => setConfirmFinish(false)}>더 할게요</button>
            </div>
          </div>
        ) : (
          <div className="bks-two">
            <button type="button" className="btn bks-btn" disabled={busy} onClick={() => void onSkip()}>{SKIP_TEXT}</button>
            <button type="button" className="btn bks-btn" disabled={busy} onClick={() => setConfirmFinish(true)}>오늘은 여기까지</button>
          </div>
        )}
      </div>
    </main>
  );
}

// ── saved story ────────────────────────────────────────────────────────────
function SavedStory({ story, busy, notice, onNext, onHome, onHide }: {
  story: BookStory; busy: boolean; notice?: string; onNext: () => void; onHome: () => void; onHide: (s: BookStory, hidden: boolean) => Promise<void>;
}) {
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { headRef.current?.focus(); }, []);
  const text = `${story.title}. ${paragraphs(story.body).join(' ')}`;
  return (
    <main className="bks-main">
      <p className="bks-kicker">{story.hidden ? '책에서 뺀 이야기' : '이야기가 책에 담겼어요'}</p>
      <h1 className="bks-h1" ref={headRef} tabIndex={-1}>{story.hidden ? '이 이야기는 책에 넣지 않아요' : '고맙습니다'}</h1>
      <article className="bks-card bks-story">
        <h2 className="bks-story-title">{story.title}</h2>
        {paragraphs(story.body).map((para, i) => <p key={i}>{para}</p>)}
        <ReadAloud text={text} label="이야기 읽어 주기" />
      </article>
      {notice && <p className="bks-notice" role="status">{notice}</p>}
      <div className="bks-actions">
        <button type="button" className="btn btn-primary bks-btn bks-btn-block" disabled={busy} onClick={onNext}>{busy ? '잠시만요…' : '다음 이야기도 할게요'}</button>
        <button type="button" className="btn bks-btn bks-btn-block" onClick={onHome}>오늘은 그만할게요</button>
      </div>
      <HideControl story={story} busy={busy} onHide={onHide} />
    </main>
  );
}

function HideControl({ story, busy, onHide }: { story: BookStory; busy: boolean; onHide: (s: BookStory, hidden: boolean) => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  if (story.hidden) {
    return <button type="button" className="bks-quietlink" disabled={busy} onClick={() => void onHide(story, false)}>다시 책에 넣어 주세요</button>;
  }
  if (confirm) {
    return (
      <div className="bks-confirm" role="group" aria-label="책에서 빼기">
        <p>책에서 빼면 가족도 이 이야기를 볼 수 없어요. 뺄까요?</p>
        <div className="bks-two">
          <button type="button" className="btn btn-primary bks-btn" disabled={busy} onClick={() => { setConfirm(false); void onHide(story, true); }}>네, 빼 주세요</button>
          <button type="button" className="btn bks-btn" onClick={() => setConfirm(false)}>아니요</button>
        </div>
      </div>
    );
  }
  return <button type="button" className="bks-quietlink" onClick={() => setConfirm(true)}>이 이야기는 책에서 빼 주세요</button>;
}

// ── my stories ─────────────────────────────────────────────────────────────
function StoryList({ stories, busy, onHide }: { stories: BookStory[]; busy: boolean; onHide: (s: BookStory, hidden: boolean) => Promise<void> }) {
  const [openId, setOpenId] = useState<string>();
  if (!stories.length) return <p className="bks-empty">아직 들려주신 이야기가 없어요.</p>;
  const sorted = [...stories].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <ul className="bks-list">
      {sorted.map(s => {
        const open = openId === s.id;
        const paras = paragraphs(s.body);
        return (
          <li key={s.id} className="bks-card bks-item">
            <button type="button" className="bks-item-head" aria-expanded={open} onClick={() => setOpenId(open ? undefined : s.id)}>
              <span className="bks-item-title">{s.title}</span>
              {s.hidden && <span className="bk-pill warn">책에서 뺀 이야기</span>}
              {!open && <span className="bks-item-first">{paras[0]}</span>}
              <span className="bks-item-more">{open ? '접기' : '펼쳐 읽기'}</span>
            </button>
            {open && (
              <div className="bks-item-body">
                {paras.map((p, i) => <p key={i}>{p}</p>)}
                <ReadAloud text={`${s.title}. ${paras.join(' ')}`} label="이야기 읽어 주기" />
                <HideControl story={s} busy={busy} onHide={onHide} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ── icons (labelled by their buttons) ──────────────────────────────────────
const MicIcon = () => (
  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0" /><path d="M12 17v4" /><path d="M8 21h8" />
  </svg>
);
const StopIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
);
const PhotoIcon = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="5" width="18" height="15" rx="2" /><circle cx="12" cy="12.5" r="3.5" /><path d="M8 5l1.5-2h5L16 5" />
  </svg>
);
