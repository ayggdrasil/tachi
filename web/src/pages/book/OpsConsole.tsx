// /ops — the founder's console for running the Memory Book by hand while bootstrapping:
// pipeline by stage, one-click stage actions, the manual outbox (copy → KakaoTalk → mark sent), funnel metrics, leads.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CHAPTERS, STAGES, STAGE_TRANSITIONS, formatKoDate, formatKrw, planByKey, stageLabel,
  type BookStage, type NotifyTemplate, type OpsMetrics, type OpsProjectDetail, type OpsProjectRow, type OutboxItem,
} from '../../../../shared/book';
import { ApiError, api, copyText } from './api';
import { Dialog, timeAgo, useToast } from './workspace/ui';
import './book.css';
import './ops.css';

type Tab = 'pipeline' | 'outbox' | 'metrics' | 'leads';
const TEMPLATE_LABEL: Record<NotifyTemplate, string> = {
  order_received: '주문 접수·입금 안내', payment_confirmed: '결제 확인', senior_invite: '부모님 초대', session_reminder: '인터뷰 알림', session_nudge: '함께 인터뷰 권유',
  new_story: '새 이야기', family_digest: '주간 소식', question_answered: '질문 답변', deadline_risk: '진도 경고', review_ready: '원고 검토 요청', review_nudge: '확정 독촉',
  approved: '확정 감사', shipped: '배송 시작', completed_referral: '완료·추천', ops_alert: '운영 알림',
};
const KEY_STORE = 'tachi.ops.key';

function useOpsKey(): [string, (k: string) => void] {
  const [key, setKey] = useState(() => {
    const q = new URLSearchParams(location.search).get('key');
    if (q) { try { sessionStorage.setItem(KEY_STORE, q); } catch { /* private mode */ } history.replaceState(null, '', '/ops'); return q; }
    try { return sessionStorage.getItem(KEY_STORE) ?? ''; } catch { return ''; }
  });
  const set = (k: string) => { try { sessionStorage.setItem(KEY_STORE, k); } catch { /* ignore */ } setKey(k); };
  return [key, set];
}

export default function OpsConsole() {
  const [key, setKey] = useOpsKey();
  const [tab, setTab] = useState<Tab>('pipeline');
  const [rows, setRows] = useState<OpsProjectRow[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [authErr, setAuthErr] = useState(false);
  const [toastEl, toast] = useToast();
  const call = useCallback(<T,>(path: string, opts: { method?: string; body?: unknown } = {}) => api<T>(path, { ...opts, opsKey: key }), [key]);

  const load = useCallback(async () => {
    if (!key) return;
    try { setRows(await call<OpsProjectRow[]>('/ops/projects')); setAuthErr(false); }
    catch (e) { if (e instanceof ApiError && e.status === 401) setAuthErr(true); else toast(e instanceof Error ? e.message : '불러오지 못했어요'); }
  }, [key, call, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { document.title = '운영 · 타치 추억책'; }, []);

  if (!key || authErr) return <KeyGate onKey={k => { setKey(k); setAuthErr(false); }} failed={authErr} />;

  const tick = async () => {
    try {
      const r = await call<{ reminders: number; nudges: number; composed: number; completed: number; sent: number }>('/ops/tick', { body: {} });
      toast(`알림 ${r.reminders} · 독촉 ${r.nudges} · 원고 ${r.composed} · 완료 ${r.completed} · 자동 발송 ${r.sent}`);
      void load();
    } catch (e) { toast(e instanceof Error ? e.message : '실패했어요'); }
  };

  return (
    <div className="bk bko">
      <header className="bk-bar">
        <div className="bko-wrap bk-bar-in">
          <span className="bk-logo">타치 <small>운영</small></span>
          <nav className="bko-tabs" aria-label="운영 메뉴">
            {([['pipeline', '파이프라인'], ['outbox', '보낼 메시지'], ['metrics', '지표'], ['leads', '상담 신청']] as [Tab, string][]).map(([k, l]) => (
              <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => { setTab(k); setSelected(null); }}>{l}</button>
            ))}
          </nav>
          <span className="bk-bar-sp" />
          <button className="btn" onClick={() => void tick()} title="스케줄러를 지금 한 번 돌려요 (평소에는 1분마다 자동)">스케줄러 실행</button>
        </div>
      </header>
      <main className="bko-wrap bko-main">
        {tab === 'pipeline' && (selected
          ? <ProjectDetail id={selected} call={call} toast={toast} onBack={() => { setSelected(null); void load(); }} />
          : <Pipeline rows={rows} onOpen={setSelected} onReload={load} />)}
        {tab === 'outbox' && <Outbox call={call} toast={toast} onOpen={id => { setTab('pipeline'); setSelected(id); }} />}
        {tab === 'metrics' && <Metrics call={call} />}
        {tab === 'leads' && <Leads call={call} />}
      </main>
      {toastEl}
    </div>
  );
}

function KeyGate({ onKey, failed }: { onKey: (k: string) => void; failed: boolean }) {
  const [v, setV] = useState('');
  return (
    <div className="bk bk-center">
      <form className="bk-card bk-narrow" style={{ width: '100%' }} onSubmit={e => { e.preventDefault(); if (v.trim()) onKey(v.trim()); }}>
        <h1 style={{ fontSize: 'var(--text-heading)' }}>운영 콘솔</h1>
        <p className="bk-muted bk-small" style={{ margin: '6px 0 16px' }}>서버를 켤 때 터미널에 나온 운영 키(TACHI_BOOK_OPS_KEY)를 넣어 주세요.</p>
        <label className="bk-label" htmlFor="ops-key">운영 키</label>
        <input id="ops-key" className="input" type="password" autoComplete="off" value={v} onChange={e => setV(e.target.value)} />
        {failed && <p className="bk-err" style={{ marginTop: 6 }}>키가 맞지 않아요.</p>}
        <button className="btn btn-primary bk-btn-block" style={{ marginTop: 16 }}>열기</button>
      </form>
    </div>
  );
}

type Call = <T>(path: string, opts?: { method?: string; body?: unknown }) => Promise<T>;

// ── pipeline ───────────────────────────────────────────────────────────────
function Pipeline({ rows, onOpen, onReload }: { rows: OpsProjectRow[] | null; onOpen: (id: string) => void; onReload: () => void }) {
  const [stage, setStage] = useState<BookStage | 'live' | 'all'>('live');
  if (!rows) return <p role="status">불러오는 중…</p>;
  const live = rows.filter(r => !['completed', 'cancelled'].includes(r.stage));
  const shown = stage === 'all' ? rows : stage === 'live' ? live : rows.filter(r => r.stage === stage);
  const risky = live.filter(r => r.risks.length).length;
  return (
    <>
      <div className="bko-summary">
        <div><b>{live.length}</b><span>진행 중</span></div>
        <div><b>{rows.filter(r => r.stage === 'awaiting_payment').length}</b><span>입금 대기</span></div>
        <div><b>{rows.filter(r => r.stage === 'production').length}</b><span>제작할 책</span></div>
        <div className={risky ? 'warn' : ''}><b>{risky}</b><span>살펴볼 것</span></div>
        <div><b>{rows.reduce((a, r) => a + r.queuedMessages, 0)}</b><span>보낼 메시지</span></div>
      </div>
      <div className="bk-seg bko-filter" role="group" aria-label="단계 필터">
        <button aria-pressed={stage === 'live'} onClick={() => setStage('live')}>진행 중 {live.length}</button>
        {STAGES.map(s => { const n = rows.filter(r => r.stage === s.key).length; return n ? <button key={s.key} aria-pressed={stage === s.key} onClick={() => setStage(s.key)}>{s.label} {n}</button> : null; })}
        <button aria-pressed={stage === 'all'} onClick={() => setStage('all')}>전체 {rows.length}</button>
        <button onClick={onReload} aria-label="새로고침">↻</button>
      </div>
      {!shown.length ? <div className="bk-card bk-empty">해당하는 주문이 없어요.</div> : (
        <div className="bko-table-wrap">
          <table className="bko-table">
            <thead><tr><th>주문</th><th>단계</th><th>주문자</th><th>상품</th><th>이야기</th><th>기념일</th><th>확인할 것</th></tr></thead>
            <tbody>
              {shown.map(r => (
                <tr key={r.id} onClick={() => onOpen(r.id)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') onOpen(r.id); }}>
                  <td><b>{r.code}</b><div className="bk-small bk-muted">{r.title}</div></td>
                  <td><span className="bk-pill">{stageLabel(r.stage)}</span><div className="bk-small bk-muted">{r.daysInStage ? `${r.daysInStage}일째` : '오늘'}</div></td>
                  <td>{r.organizerName}<div className="bk-small bk-muted">{r.organizerPhone}</div></td>
                  <td>{planByKey(r.plan)?.name}<div className="bk-small bk-muted">{formatKrw(r.totalKrw)} · {r.paymentStatus === 'paid' ? '결제됨' : r.paymentStatus === 'refunded' ? '환불' : '미결제'}</div></td>
                  <td>{r.stories}/{r.target}<div className="bk-small bk-muted">{r.lastActivityAt ? timeAgo(r.lastActivityAt) : ''}</div></td>
                  <td className="bk-small">{r.occasionDate ?? '—'}</td>
                  <td>{r.risks.map(x => <span key={x} className="bk-pill warn">{x}</span>)}{r.queuedMessages ? <span className="bk-pill">메시지 {r.queuedMessages}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ── project detail ─────────────────────────────────────────────────────────
function ProjectDetail({ id, call, toast, onBack }: { id: string; call: Call; toast: (m: string) => void; onBack: () => void }) {
  const [d, setD] = useState<OpsProjectDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const load = useCallback(async () => { try { setD(await call<OpsProjectDetail>(`/ops/projects/${id}`)); } catch (e) { toast(e instanceof Error ? e.message : '불러오지 못했어요'); } }, [id, call, toast]);
  useEffect(() => { void load(); }, [load]);
  const act = async (path: string, body: unknown, ok: string, method = 'POST') => {
    setBusy(true);
    try { const r = await call<OpsProjectDetail | { ok: true }>(path, { method, body }); if ('project' in r) setD(r); toast(ok); return true; }
    catch (e) { toast(e instanceof Error ? e.message : '실패했어요'); return false; }
    finally { setBusy(false); }
  };
  if (!d) return <p role="status">불러오는 중…</p>;
  const p = d.project;
  const org = d.members.find(m => m.role === 'organizer');
  const key = new URLSearchParams({ key: sessionStorage.getItem(KEY_STORE) ?? '' }).toString();
  return (
    <div className="bko-detail">
      <button className="btn btn-ghost" onClick={onBack}>← 목록</button>
      <div className="bko-head">
        <div>
          <p className="bk-kicker">{p.code} · {planByKey(p.plan)?.name} · {formatKrw(p.quote.totalKrw)}</p>
          <h1>{p.title}</h1>
          <div className="bk-row" style={{ marginTop: 6 }}>
            <span className="bk-pill on">{stageLabel(p.stage)}</span>
            <span className="bk-pill">{p.payment.status === 'paid' ? `결제 ${p.payment.method === 'toss' ? '카드' : '계좌'} ${p.payment.paidAt?.slice(0, 10)}` : `미결제 · 입금자명 ${p.payment.depositorName ?? ''}`}</span>
            {d.risks.map(r => <span key={r} className="bk-pill warn">{r}</span>)}
          </div>
        </div>
      </div>

      <div className="bko-cols">
        <div className="bk-stack">
          <StageActions d={d} busy={busy} act={act} id={id} keyQuery={key} />
          <OutboxList items={d.outbox} onMark={(oid, st) => act(`/ops/outbox/${oid}`, { status: st }, st === 'sent' ? '보낸 것으로 표시했어요' : '건너뛰었어요').then(() => load())} toast={toast} />
          <div className="bk-card">
            <h2>이야기 {d.progress.done}/{d.progress.target}</h2>
            <div className="bko-chapters">{CHAPTERS.map(c => <span key={c.key} className={d.progress.byChapter[c.key] ? 'on' : ''}>{c.title} {d.progress.byChapter[c.key] || ''}</span>)}</div>
            <ul className="bko-list">
              {d.stories.map(s => (
                <li key={s.id}><b>{s.title}</b> <span className="bk-small bk-muted">{CHAPTERS.find(c => c.key === s.chapter)?.title} · {s.source === 'llm' ? s.model : s.source === 'heuristic' ? '기본 작가' : '직접'} · v{s.version}</span>
                  {s.needsCheck && <span className="bk-pill warn">확인 필요</span>}{s.hidden && <span className="bk-pill">뺌{s.hiddenBy === 'senior' ? '(부모님)' : ''}</span>}</li>
              ))}
              {!d.stories.length && <li className="bk-muted">아직 없어요</li>}
            </ul>
            <p className="bk-small bk-muted">인터뷰 {d.sessions.filter(s => s.status === 'done').length}회 완료 · 함께 인터뷰 {d.sessions.filter(s => s.assistedBy && s.status === 'done').length}회 · 가족 질문 {d.questions.filter(q => q.source !== 'plan').length}개 · 사진 {d.photos.length}장 · 편지 {d.letters.length}통</p>
          </div>
        </div>
        <div className="bk-stack">
          <div className="bk-card">
            <h2>정보</h2>
            <dl className="bko-dl">
              <div><dt>부모님</dt><dd>{p.senior.name} ({p.senior.callName}{p.senior.birthYear ? `, ${p.senior.birthYear}년생` : ''}){p.senior.hasPhone && p.senior.phone ? ` · ${p.senior.phone}` : ''}</dd></div>
              <div><dt>주문자</dt><dd>{org?.name} ({org?.relation}) · {org?.phone}{org?.email ? ` · ${org.email}` : ''}</dd></div>
              <div><dt>기념일</dt><dd>{p.occasionDate ? formatKoDate(p.occasionDate) : '없음'}</dd></div>
              {p.schedule && <div><dt>일정</dt><dd>인터뷰 ~{p.schedule.interviewEnd} · 확정 {p.schedule.approveBy} · 도착 {p.schedule.deliverBy}{p.schedule.rush ? ' · 촉박' : ''}</dd></div>}
              <div><dt>인터뷰</dt><dd>{p.cadence.days.map(x => '일월화수목금토'[x]).join('·')} {p.cadence.hour}시 · {p.voice === 'spoken' ? '입말' : '글말'}</dd></div>
              <div><dt>배송</dt><dd>{p.copies}권{p.shipping ? ` · ${p.shipping.name} ${p.shipping.phone} · ${p.shipping.postcode ?? ''} ${p.shipping.address}${p.shipping.memo ? ` (${p.shipping.memo})` : ''}` : p.copies ? ' · 주소 미입력' : ''}</dd></div>
              {p.tracking && <div><dt>송장</dt><dd>{p.tracking.carrier} {p.tracking.number}</dd></div>}
              <div><dt>추천</dt><dd>내 코드 {p.referralCode}{p.referredBy ? ` · ${p.referredBy}로 가입` : ''}{p.promoCode ? ` · 프로모 ${p.promoCode}` : ''}</dd></div>
            </dl>
          </div>
          <div className="bk-card">
            <h2>사람과 링크</h2>
            <ul className="bko-list">
              {d.members.map(m => (
                <li key={m.id}>
                  <b>{m.name}</b> <span className="bk-small bk-muted">{m.relation} · {m.joinedAt ? `접속 ${timeAgo(m.lastSeenAt ?? m.joinedAt)}` : '미접속'}</span>
                  {d.links[m.id] && <button className="bk-link-btn bk-small" style={{ marginLeft: 8 }} onClick={() => void copyText(d.links[m.id]).then(ok => toast(ok ? '링크를 복사했어요' : '복사 실패'))}>링크 복사</button>}
                </li>
              ))}
            </ul>
          </div>
          <NoteCard onAdd={t => act(`/ops/projects/${id}/note`, { text: t }, '메모했어요')} />
          <div className="bk-card">
            <h2>기록</h2>
            <ul className="bko-audit">
              {[...d.audit].reverse().slice(0, 30).map((a, i) => (
                <li key={i}><span className="bk-muted">{a.at.slice(5, 16).replace('T', ' ')}</span> {a.action}{a.data?.to ? ` → ${stageLabel(a.data.to as BookStage)}` : ''}{a.data?.text ? `: ${String(a.data.text)}` : ''} <span className="bk-muted">({a.actor.startsWith('bm_') ? '가족' : a.actor})</span></li>
              ))}
            </ul>
          </div>
          <div className="bk-card bko-danger">
            <h2>삭제 요청 처리</h2>
            <p className="bk-small bk-muted">고객이 삭제를 요청하면 이야기·사진·기록을 모두 지워요. 되돌릴 수 없어요.</p>
            <button className="btn" onClick={() => setDel(true)}>이 주문 데이터 삭제</button>
          </div>
        </div>
      </div>
      {del && <DeleteDialog code={p.code} onClose={() => setDel(false)} onConfirm={async c => { if (await act(`/ops/projects/${id}`, { confirm: c }, '삭제했어요', 'DELETE')) onBack(); }} />}
    </div>
  );
}

function StageActions({ d, busy, act, id, keyQuery }: { d: OpsProjectDetail; busy: boolean; act: (path: string, body: unknown, ok: string) => Promise<boolean>; id: string; keyQuery: string }) {
  const p = d.project;
  const [depositor, setDepositor] = useState(p.payment.depositorName ?? '');
  const [carrier, setCarrier] = useState('CJ대한통운');
  const [num, setNum] = useState('');
  const [to, setTo] = useState<BookStage | ''>('');
  const [note, setNote] = useState('');
  const [force, setForce] = useState(false);
  const next = STAGE_TRANSITIONS[p.stage];
  return (
    <div className="bk-card">
      <h2>지금 할 일</h2>
      {p.stage === 'awaiting_payment' && (
        <div className="bk-stack">
          <p className="bk-small">통장에서 <b>{formatKrw(p.quote.totalKrw)}</b> · 입금자명 <b>{p.payment.depositorName}</b> 입금을 확인하면 눌러 주세요. 가족에게 시작 안내가 나가요.</p>
          <div className="bk-row"><input className="input" style={{ maxWidth: 220 }} aria-label="실제 입금자명" value={depositor} onChange={e => setDepositor(e.target.value)} />
            <button className="btn btn-primary" disabled={busy} onClick={() => void act(`/ops/projects/${id}/paid`, { depositorName: depositor }, '입금 확인 → 시작 준비')}>입금 확인</button></div>
        </div>
      )}
      {p.stage === 'onboarding' && <p className="bk-small">가족이 부모님 정보와 일정을 정하는 중이에요. 3일 넘게 멈춰 있으면 전화로 도와주세요.</p>}
      {p.stage === 'interviewing' && (
        <div className="bk-stack">
          <p className="bk-small">진도 {d.progress.done}/{d.progress.target} (오늘 기준 기대치 {d.progress.expectedByNow}). 인터뷰 마감 {p.schedule?.interviewEnd}에 원고가 자동으로 만들어져요.</p>
          <button className="btn" disabled={busy || !d.progress.done} onClick={() => void act(`/ops/projects/${id}/compose`, {}, '원고를 만들고 가족 검토로 넘겼어요')}>지금 원고 만들기</button>
        </div>
      )}
      {(p.stage === 'review' || p.stage === 'drafting') && <p className="bk-small">가족 검토 중 · 확정 기한 {p.schedule?.approveBy}. 기한이 지나면 스케줄러가 독촉 메시지를 만들어요.</p>}
      {(p.stage === 'production' || p.stage === 'review') && (
        <div className="bk-row" style={{ marginTop: 8 }}>
          <a className="btn" href={`/api/book/ops/projects/${id}/book.html?${keyQuery}`} target="_blank" rel="noopener noreferrer">책 미리보기</a>
          <a className="btn" href={`/api/book/ops/projects/${id}/book.html?print=1&${keyQuery}`} target="_blank" rel="noopener noreferrer">인쇄용 HTML</a>
          {d.pdfAvailable && <a className="btn btn-primary" href={`/api/book/ops/projects/${id}/book.pdf?${keyQuery}`}>인쇄용 PDF 내려받기</a>}
        </div>
      )}
      {p.stage === 'production' && p.copies > 0 && (
        <div className="bk-stack" style={{ marginTop: 12 }}>
          <p className="bk-small">PDF로 인쇄소(예: 스위트북 Book Print API, 교보 바로출판)에 {p.copies}권 주문 → 송장이 나오면 입력하세요. 도착 기한 {p.schedule?.deliverBy}.</p>
          <div className="bk-row">
            <input className="input" style={{ maxWidth: 140 }} aria-label="택배사" value={carrier} onChange={e => setCarrier(e.target.value)} />
            <input className="input" style={{ maxWidth: 220 }} aria-label="송장 번호" placeholder="송장 번호" value={num} onChange={e => setNum(e.target.value)} />
            <button className="btn btn-primary" disabled={busy || !num.trim()} onClick={() => void act(`/ops/projects/${id}/ship`, { carrier, number: num }, '배송 시작 · 가족에게 알림')}>발송 처리</button>
          </div>
        </div>
      )}
      {p.stage === 'production' && p.copies === 0 && (
        <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy} onClick={() => void act(`/ops/projects/${id}/stage`, { to: 'completed' }, '완료 처리했어요')}>PDF 전달 완료 → 완료</button>
      )}
      {p.stage === 'shipped' && <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy} onClick={() => void act(`/ops/projects/${id}/stage`, { to: 'completed' }, '완료 처리했어요')}>도착 확인 → 완료</button>}
      {next.length > 0 && (
        <details className="bko-adv">
          <summary>단계 직접 바꾸기</summary>
          <div className="bk-row" style={{ marginTop: 8 }}>
            <select className="input" style={{ maxWidth: 180 }} aria-label="바꿀 단계" value={to} onChange={e => setTo(e.target.value as BookStage)}>
              <option value="">단계 고르기</option>
              {next.map(s => <option key={s} value={s}>{stageLabel(s)}</option>)}
            </select>
            <input className="input" style={{ maxWidth: 240 }} aria-label="사유" placeholder="사유 (기록에 남아요)" value={note} onChange={e => setNote(e.target.value)} />
            <label className="bk-check"><input type="checkbox" checked={force} onChange={e => setForce(e.target.checked)} />조건 무시</label>
            <button className="btn" disabled={busy || !to} onClick={() => void act(`/ops/projects/${id}/stage`, { to, note, force }, '단계를 바꿨어요')}>바꾸기</button>
          </div>
        </details>
      )}
    </div>
  );
}

function OutboxList({ items, onMark, toast }: { items: OutboxItem[]; onMark: (id: string, st: 'sent' | 'skipped') => void; toast: (m: string) => void }) {
  const queued = items.filter(i => i.status === 'queued' || i.status === 'failed');
  return (
    <div className="bk-card">
      <h2>보낼 메시지 {queued.length}</h2>
      {!queued.length ? <p className="bk-small bk-muted">없어요.</p> : <ul className="bko-outbox">{queued.map(i => <OutboxRow key={i.id} item={i} onMark={onMark} toast={toast} />)}</ul>}
      {items.length > queued.length && <p className="bk-small bk-muted" style={{ marginTop: 8 }}>보냄·건너뜀 {items.length - queued.length}건</p>}
    </div>
  );
}

function OutboxRow({ item: i, onMark, toast, code, onOpen }: { item: OutboxItem & { projectCode?: string }; onMark: (id: string, st: 'sent' | 'skipped') => void; toast: (m: string) => void; code?: string; onOpen?: () => void }) {
  const full = i.link ? `${i.text}\n${i.link}` : i.text;
  return (
    <li className={i.status === 'failed' ? 'failed' : ''}>
      <div className="bk-row">
        <span className="bk-pill">{TEMPLATE_LABEL[i.template]}</span>
        {code && <button className="bk-link-btn bk-small" onClick={onOpen}>{code}</button>}
        <b className="bk-small">{i.to.name}</b>
        <span className="bk-small bk-muted">{i.to.phone ?? ''}{i.to.via ? ` · ${i.to.via}` : ''} · {timeAgo(i.createdAt)}</span>
        {i.status === 'failed' && <span className="bk-pill warn">실패: {i.error}</span>}
      </div>
      <p className="bko-msg">{full}</p>
      <div className="bk-row">
        <button className="btn" onClick={() => void copyText(full).then(ok => toast(ok ? '복사했어요. 카카오톡/문자에 붙여 넣으세요.' : '복사 실패'))}>복사</button>
        <button className="btn btn-primary" onClick={() => onMark(i.id, 'sent')}>보냈어요</button>
        <button className="btn btn-ghost" onClick={() => onMark(i.id, 'skipped')}>건너뛰기</button>
      </div>
    </li>
  );
}

function NoteCard({ onAdd }: { onAdd: (t: string) => Promise<boolean> }) {
  const [t, setT] = useState('');
  return (
    <form className="bk-card" onSubmit={e => { e.preventDefault(); if (t.trim()) void onAdd(t).then(ok => { if (ok) setT(''); }); }}>
      <h2>메모</h2>
      <label className="sr-only" htmlFor="ops-note">메모</label>
      <textarea id="ops-note" className="input" rows={2} value={t} onChange={e => setT(e.target.value)} placeholder="통화 내용, 특이사항 (기록에 남아요)" />
      <button className="btn" style={{ marginTop: 8 }} disabled={!t.trim()}>남기기</button>
    </form>
  );
}

function DeleteDialog({ code, onClose, onConfirm }: { code: string; onClose: () => void; onConfirm: (c: string) => void }) {
  const [v, setV] = useState('');
  return (
    <Dialog title="주문 데이터 삭제" onClose={onClose} actions={<>
      <button className="btn btn-ghost" onClick={onClose}>취소</button>
      <button className="btn btn-primary" disabled={v !== code} onClick={() => onConfirm(v)}>영구 삭제</button>
    </>}>
      <p className="bk-small">확인을 위해 주문번호 <b>{code}</b>를 입력하세요. 이야기, 사진, 링크, 기록이 모두 지워져요.</p>
      <input className="input" aria-label="주문번호 확인" value={v} onChange={e => setV(e.target.value.toUpperCase())} style={{ marginTop: 12 }} />
    </Dialog>
  );
}

// ── outbox (all projects) ──────────────────────────────────────────────────
function Outbox({ call, toast, onOpen }: { call: Call; toast: (m: string) => void; onOpen: (projectId: string) => void }) {
  const [items, setItems] = useState<(OutboxItem & { projectCode?: string })[] | null>(null);
  const [failed, setFailed] = useState<(OutboxItem & { projectCode?: string })[]>([]);
  const load = useCallback(async () => {
    setItems(await call('/ops/outbox'));
    setFailed(await call('/ops/outbox?status=failed'));
  }, [call]);
  useEffect(() => { void load().catch(() => undefined); }, [load]);
  const mark = async (id: string, status: 'sent' | 'skipped') => {
    try { await call(`/ops/outbox/${id}`, { body: { status } }); void load(); } catch (e) { toast(e instanceof Error ? e.message : '실패'); }
  };
  if (!items) return <p role="status">불러오는 중…</p>;
  const all = [...failed, ...items];
  return (
    <div className="bk-stack">
      <p className="bk-banner">자동 발송(웹훅)을 연결하기 전까지는 여기 쌓인 메시지를 복사해 카카오톡이나 문자로 보내고 ‘보냈어요’를 눌러 주세요. 같은 메시지는 두 번 쌓이지 않아요.</p>
      {!all.length ? <div className="bk-card bk-empty">보낼 메시지가 없어요.</div> : (
        <ul className="bko-outbox bk-card">{all.map(i => <OutboxRow key={i.id} item={i} onMark={mark} toast={toast} code={i.projectCode} onOpen={() => onOpen(i.projectId)} />)}</ul>
      )}
    </div>
  );
}

// ── metrics ────────────────────────────────────────────────────────────────
function Metrics({ call }: { call: Call }) {
  const [m, setM] = useState<OpsMetrics | null>(null);
  useEffect(() => { void call<OpsMetrics>('/ops/metrics').then(setM).catch(() => undefined); }, [call]);
  const maxFunnel = useMemo(() => Math.max(1, ...(m?.funnel.map(f => f.count) ?? [1])), [m]);
  if (!m) return <p role="status">불러오는 중…</p>;
  const pct = (a: number) => `${Math.round(a * 100)}%`;
  const maxWeek = Math.max(1, ...m.weekly.map(w => Math.max(w.orders, w.stories)));
  return (
    <div className="bk-stack">
      <div className="bko-summary">
        <div><b>{formatKrw(m.revenueKrw)}</b><span>매출 (결제 기준)</span></div>
        <div><b>{m.paidOrders}</b><span>결제 주문</span></div>
        <div><b>{formatKrw(m.avgOrderKrw)}</b><span>객단가</span></div>
        <div><b>{pct(m.completionRate)}</b><span>완주율</span></div>
        <div><b>{pct(m.referralShare)}</b><span>추천 비중</span></div>
        <div><b>{m.avgStoriesPerProject}</b><span>주문당 이야기</span></div>
        <div className={m.atRisk ? 'warn' : ''}><b>{m.atRisk}</b><span>살펴볼 주문</span></div>
      </div>
      <div className="bk-card">
        <h2>퍼널</h2>
        <ol className="bko-funnel">
          {m.funnel.map((f, i) => {
            const prev = i ? m.funnel[i - 1].count : 0;
            return (
              <li key={f.key}>
                <span className="bko-funnel-label">{f.label}</span>
                <span className="bko-bar"><i style={{ width: `${(f.count / maxFunnel) * 100}%` }} /></span>
                <b>{f.count}</b>
                <span className="bk-small bk-muted">{i && prev ? pct(f.count / prev) : ''}</span>
              </li>
            );
          })}
        </ol>
        <p className="bk-small bk-muted" style={{ marginTop: 8 }}>방문·주문서는 방문자 기준, 그 아래는 주문 기준이에요. 오른쪽 숫자는 바로 윗단계 대비 전환율.</p>
      </div>
      <div className="bk-card">
        <h2>주별 추이 (최근 8주)</h2>
        <table className="bko-table bko-weekly">
          <thead><tr><th>주 (월요일)</th><th>주문</th><th>결제</th><th>새 이야기</th></tr></thead>
          <tbody>{m.weekly.map(w => (
            <tr key={w.week}><td>{w.week.slice(5)}</td>
              <td><span className="bko-bar sm"><i style={{ width: `${(w.orders / maxWeek) * 100}%` }} /></span>{w.orders}</td>
              <td>{w.paid}</td>
              <td><span className="bko-bar sm"><i style={{ width: `${(w.stories / maxWeek) * 100}%` }} /></span>{w.stories}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <div className="bk-card">
        <h2>단계별 주문</h2>
        <div className="bko-chapters">{STAGES.map(s => <span key={s.key} className={m.byStage[s.key] ? 'on' : ''}>{s.label} {m.byStage[s.key]}</span>)}</div>
      </div>
    </div>
  );
}

function Leads({ call }: { call: Call }) {
  const [leads, setLeads] = useState<{ id: string; name: string; contact: string; occasion?: string; occasionDate?: string; message?: string; createdAt: string }[] | null>(null);
  useEffect(() => { void call<typeof leads>('/ops/leads').then(setLeads).catch(() => undefined); }, [call]);
  if (!leads) return <p role="status">불러오는 중…</p>;
  if (!leads.length) return <div className="bk-card bk-empty">아직 상담 신청이 없어요.</div>;
  return (
    <div className="bko-table-wrap bk-card">
      <table className="bko-table">
        <thead><tr><th>날짜</th><th>이름</th><th>연락처</th><th>기념일</th><th>메모</th></tr></thead>
        <tbody>{leads.map(l => <tr key={l.id}><td className="bk-small">{l.createdAt.slice(0, 10)}</td><td>{l.name}</td><td>{l.contact}</td><td className="bk-small">{l.occasion ?? ''} {l.occasionDate ?? ''}</td><td className="bk-small">{l.message ?? ''}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
