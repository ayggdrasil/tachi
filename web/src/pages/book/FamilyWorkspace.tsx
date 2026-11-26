// /b/:token — the family's project room (organizer and siblings). Organizer: setup, links, assisted interviews, edits,
// approval. Siblings: read stories, ask questions, send photos, write a letter.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { STAGES, formatKoDate, occasionByKey, planByKey, stageLabel, type BookView } from '../../../../shared/book';
import { ApiError, getView } from './api';
import { Ctx, errorText, useToast, type WorkspaceCtx } from './workspace/ui';
import { HomePanel } from './workspace/HomePanel';
import { StoriesPanel } from './workspace/StoriesPanel';
import { QuestionsPanel } from './workspace/QuestionsPanel';
import { FamilyPanel } from './workspace/FamilyPanel';
import { BookPanel } from './workspace/BookPanel';
import './book.css';
import './workspace/workspace.css';

type Tab = 'home' | 'stories' | 'questions' | 'family' | 'book';
const TABS: { key: Tab; label: string }[] = [
  { key: 'home', label: '진행' }, { key: 'stories', label: '이야기' }, { key: 'questions', label: '질문·사진' },
  { key: 'family', label: '가족' }, { key: 'book', label: '책' },
];
const PROGRESS_STAGES = STAGES.filter(s => s.key !== 'cancelled');

export default function FamilyWorkspace() {
  const { token = '' } = useParams();
  const [view, setView] = useState<BookView | null>(null);
  const [error, setError] = useState<{ status: number; msg: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toastEl, toast] = useToast();
  const [tab, setTab] = useState<Tab>(() => {
    const h = location.hash.slice(1) as Tab;
    return TABS.some(t => t.key === h) ? h : 'home';
  });

  const reload = useCallback(async () => {
    try { setView(await getView(token)); setError(null); }
    catch (e) { setError({ status: e instanceof ApiError ? e.status : 0, msg: errorText(e) }); }
  }, [token]);
  useEffect(() => { void reload(); }, [reload]);
  // keep the room fresh while it is open (new stories arrive from the senior's phone)
  useEffect(() => {
    const id = window.setInterval(() => { if (document.visibilityState === 'visible' && !busy) void getView(token).then(setView).catch(() => undefined); }, 30_000);
    return () => window.clearInterval(id);
  }, [token, busy]);
  useEffect(() => { if (location.hash.slice(1) !== tab) history.replaceState(null, '', `#${tab}`); }, [tab]);
  useEffect(() => {
    const onHash = () => { const h = location.hash.slice(1) as Tab; if (TABS.some(t => t.key === h)) setTab(h); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => { if (view) document.title = `${view.project.title} · 타치 추억책`; }, [view]);

  const run = useCallback<WorkspaceCtx['run']>(async (key, fn, okMsg) => {
    setBusy(key);
    try { const out = await fn(); if (okMsg) toast(okMsg); return out; }
    catch (e) { toast(errorText(e)); return undefined; }
    finally { setBusy(null); }
  }, [toast]);

  const ctx = useMemo<WorkspaceCtx | null>(() => (view ? { view, token, setView, toast, run, busy, reload } : null), [view, token, toast, run, busy, reload]);

  if (error && !view) {
    return (
      <div className="bk bk-center">
        <div className="bk-narrow">
          <h1 className="bk-serif" style={{ fontSize: 'var(--text-heading)' }}>{error.status === 401 ? '링크가 바뀌었어요' : '잠시 문제가 생겼어요'}</h1>
          <p className="bk-muted" style={{ marginTop: 8 }}>{error.status === 401 ? '받으신 가장 최근 링크로 다시 열어 주세요. 주문하신 분은 운영팀에 문의하시면 새 링크를 보내 드려요.' : error.msg}</p>
          {error.status !== 401 && <button className="btn" style={{ marginTop: 16 }} onClick={() => void reload()}>다시 시도</button>}
        </div>
      </div>
    );
  }
  if (!view || !ctx) return <div className="bk bk-center" role="status">추억책 방을 여는 중…</div>;

  const p = view.project;
  const isOrg = view.me.role === 'organizer';
  const stageIdx = PROGRESS_STAGES.findIndex(s => s.key === p.stage);
  const pct = Math.min(100, Math.round((view.progress.done / Math.max(1, view.progress.target)) * 100));
  const occ = occasionByKey(p.occasion);
  const tabs = TABS.filter(t => isOrg || t.key !== 'family');

  return (
    <Ctx.Provider value={ctx}>
      <div className="bk bkw">
        <header className="bk-bar">
          <div className="bk-wrap bk-bar-in">
            <a className="bk-logo" href="/book" aria-label="타치 추억책 소개">타치 <small>추억책</small></a>
            <span className="bk-bar-sp" />
            <span className={`bk-pill ${p.stage === 'cancelled' ? 'warn' : 'on'}`}>{stageLabel(p.stage)}</span>
          </div>
        </header>

        <main className="bk-wrap bkw-main">
          <section className="bkw-hero" aria-labelledby="bkw-title">
            <p className="bk-kicker">{occ?.label}{p.occasionDate ? ` · ${formatKoDate(p.occasionDate)}` : ''} · {planByKey(p.plan)?.name}</p>
            <h1 id="bkw-title">{p.title}</h1>
            <p className="bk-muted bk-small">{view.me.relation} {view.me.name}님의 화면{isOrg ? ' · 주문하신 분' : ''} · 주문번호 {p.code}</p>
            <div className="bkw-progress" aria-label={`이야기 ${view.progress.done}편 / 목표 ${view.progress.target}편`}>
              <div className="bk-row"><b>이야기 {view.progress.done}편</b><span className="bk-muted bk-small">/ 목표 {view.progress.target}편</span>
                <span className="bk-sp" />
                {p.stage === 'interviewing' && <span className={`bk-pill ${view.progress.onTrack ? 'ok' : 'warn'}`}>{view.progress.onTrack ? '순조로워요' : '조금 늦어요'}</span>}
              </div>
              <div className="bk-progress"><i style={{ width: `${pct}%` }} /></div>
            </div>
            {p.stage !== 'cancelled' && (
              <>
              <p className="bkw-stage-now bk-small" aria-hidden="true">단계 {stageIdx + 1}/{PROGRESS_STAGES.length} · <b>{stageLabel(p.stage)}</b></p>
              <ol className="bkw-stages" aria-label="진행 단계">
                {PROGRESS_STAGES.map((s, i) => (
                  <li key={s.key} className={i < stageIdx ? 'done' : i === stageIdx ? 'now' : ''} aria-current={i === stageIdx ? 'step' : undefined}>
                    <i aria-hidden="true" /><span>{s.label}</span>
                  </li>
                ))}
              </ol>
              </>
            )}
          </section>

          <nav className="bkw-tabs" role="tablist" aria-label="추억책 방 메뉴">
            {tabs.map(t => (
              <button key={t.key} role="tab" id={`tab-${t.key}`} aria-selected={tab === t.key} aria-controls={`panel-${t.key}`} onClick={() => setTab(t.key)}>
                {t.label}
                {t.key === 'stories' && view.stories.length > 0 && <span className="bkw-count">{view.stories.length}</span>}
              </button>
            ))}
          </nav>

          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="bkw-panel">
            {tab === 'home' && <HomePanel go={setTab} />}
            {tab === 'stories' && <StoriesPanel />}
            {tab === 'questions' && <QuestionsPanel />}
            {tab === 'family' && isOrg && <FamilyPanel />}
            {tab === 'book' && <BookPanel />}
          </div>
        </main>
        {toastEl}
      </div>
    </Ctx.Provider>
  );
}
