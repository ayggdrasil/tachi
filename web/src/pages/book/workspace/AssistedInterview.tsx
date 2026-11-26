// 함께 인터뷰: a family member holds the phone, reads Tachi's question aloud and types (or dictates) the parent's answer.
import { useEffect, useRef, useState } from 'react';
import type { BookSession, BookStory, BookView } from '../../../../../shared/book';
import { ApiError, api } from '../api';
import { useWs } from './ui';

type SR = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

export function AssistedInterview({ onClose }: { onClose: () => void }) {
  const { view, token, setView, toast } = useWs();
  const [session, setSession] = useState<BookSession | undefined>(view.openSession);
  const [consent, setConsent] = useState(!!view.project.seniorConsentAt);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [story, setStory] = useState<BookStory | null>(null);
  const [listening, setListening] = useState(false);
  const recRef = useRef<SR | null>(null);
  const baseRef = useRef('');
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }); }, [session?.turns.length]);
  useEffect(() => () => recRef.current?.stop(), []);

  const call = async (fn: () => Promise<{ session?: BookSession; story?: BookStory; view: BookView }>) => {
    setBusy(true);
    try {
      const r = await fn();
      setView(r.view);
      if (r.story) { setStory(r.story); setSession(undefined); }
      else setSession(r.session?.status === 'open' ? r.session : undefined);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '잠시 문제가 생겼어요.');
    } finally { setBusy(false); }
  };
  const start = () => call(() => api('/me/sessions', { body: { consent }, token }));
  const send = (t = text) => {
    if (!session || !t.trim()) return;
    recRef.current?.stop();
    setText('');
    return call(() => api(`/me/sessions/${session.id}/answer`, { body: { text: t.trim() }, token }));
  };
  const skip = () => session && call(() => api(`/me/sessions/${session.id}/skip`, { body: {}, token }));
  const finish = () => session && call(() => api(`/me/sessions/${session.id}/finish`, { body: {}, token }));

  const SRctor = (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition
    ?? (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;
  const toggleMic = () => {
    if (listening) { recRef.current?.stop(); return; }
    if (!SRctor) { toast('이 브라우저에서는 받아쓰기가 안 돼요. 글로 적어 주세요.'); return; }
    const rec = new SRctor();
    rec.lang = 'ko-KR'; rec.interimResults = true; rec.continuous = true;
    baseRef.current = text ? `${text} ` : '';
    rec.onresult = e => {
      let s = '';
      for (let i = 0; i < e.results.length; i++) s += e.results[i][0].transcript;
      setText(baseRef.current + s);
    };
    rec.onend = () => setListening(false);
    rec.onerror = e => { setListening(false); if (e.error === 'not-allowed') toast('마이크 사용을 허용해 주세요.'); };
    recRef.current = rec;
    rec.start();
    setListening(true);
  };

  if (story) {
    return (
      <div className="bkw-assist">
        <p className="bk-pill ok">이야기가 저장됐어요</p>
        <h3 className="bk-serif" style={{ fontSize: 'var(--text-title)', marginTop: 8 }}>{story.title}</h3>
        <p className="bkw-storybody">{story.body}</p>
        <div className="bk-row" style={{ marginTop: 12 }}>
          <button className="btn btn-primary" disabled={busy} onClick={() => { setStory(null); void start(); }}>다음 질문</button>
          <button className="btn" onClick={onClose}>그만하기</button>
        </div>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="bkw-assist">
        {!view.project.seniorConsentAt && (
          <label className="bk-check" style={{ marginBottom: 12 }}>
            <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
            <span>부모님께 “이야기를 글로 적어 가족이 읽고 책으로 만든다, 원하지 않는 이야기는 뺄 수 있다”고 설명드리고 동의를 받았어요.</span>
          </label>
        )}
        <div className="bk-row">
          <button className="btn btn-primary" disabled={busy || !consent} onClick={() => void start()}>{busy ? '여는 중…' : '첫 질문 띄우기'}</button>
          <button className="btn btn-ghost" onClick={onClose}>닫기</button>
        </div>
      </div>
    );
  }
  const lastTachi = [...session.turns].reverse().find(t => t.role === 'tachi');
  return (
    <div className="bkw-assist">
      <ol className="bkw-turns" aria-label="대화">
        {session.turns.map((t, i) => (
          <li key={i} className={t.role === 'tachi' ? 'tachi' : 'senior'}>
            <span className="bk-small bk-muted">{t.role === 'tachi' ? '타치 (읽어 드리세요)' : view.project.senior.callName}</span>
            <p>{t.text}</p>
          </li>
        ))}
      </ol>
      <div ref={endRef} />
      <p className="sr-only" aria-live="polite">{lastTachi?.text}</p>
      {session.quickReplies?.filter(q => q !== '다른 질문 주세요').length ? (
        <div className="bk-seg" style={{ marginBottom: 8 }}>
          {session.quickReplies.filter(q => q !== '다른 질문 주세요').map(q => <button key={q} type="button" disabled={busy} onClick={() => void send(q)}>{q}</button>)}
        </div>
      ) : null}
      <label className="sr-only" htmlFor="assist-text">부모님 대답</label>
      <textarea id="assist-text" className="input" rows={4} value={text} placeholder={`${view.project.senior.callName}께서 하신 말씀을 그대로 적어 주세요`} onChange={e => setText(e.target.value)} disabled={busy} />
      <div className="bk-row" style={{ marginTop: 8 }}>
        <button className="btn" type="button" aria-pressed={listening} onClick={toggleMic} disabled={busy}>{listening ? '받아쓰기 멈추기' : '말로 받아쓰기'}</button>
        <span className="bk-sp" />
        <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => void send()}>{busy ? '타치가 듣는 중…' : '대답 보내기'}</button>
      </div>
      <div className="bk-row" style={{ marginTop: 8 }}>
        <button className="btn btn-ghost" disabled={busy} onClick={() => void skip()}>다른 질문</button>
        <button className="btn btn-ghost" disabled={busy || !session.turns.some(t => t.role === 'senior')} onClick={() => void finish()}>이야기 마치기</button>
        <span className="bk-sp" />
        <button className="btn btn-ghost" onClick={onClose}>잠시 닫기</button>
      </div>
    </div>
  );
}
