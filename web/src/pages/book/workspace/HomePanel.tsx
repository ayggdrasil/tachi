// 진행 tab: what to do now, by stage. Organizer gets setup, the senior link, assisted interviews, compose/approve.
import { useEffect, useState } from 'react';
import {
  WEEKDAYS_KO, formatKoDate, formatKrw, planByKey, stageLabel, STAGES,
  type BookView, type Cadence, type PublicConfig, type VoiceStyle,
} from '../../../../../shared/book';
import { api, copyText, getConfig, shareLink } from '../api';
import { useWs } from './ui';
import { AssistedInterview } from './AssistedInterview';
import { ShippingForm, DedicationForm } from './BookPanel';

type Go = (t: 'home' | 'stories' | 'questions' | 'family' | 'book') => void;
const given = (n: string) => (n.trim().length === 3 ? n.trim().slice(1) : n.trim());
const hasBatchim = (w: string) => { const c = w.charCodeAt(w.length - 1); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0; };

export function seniorInviteText(v: BookView): string {
  const g = given(v.me.name);
  return `${v.project.senior.callName}, ${g}${hasBatchim(g) ? '이에요' : '예요'}. ${v.project.senior.callName} 이야기를 책으로 남기고 싶어서 타치를 불렀어요. ` +
    '아래 링크를 누르면 타치가 질문을 하나씩 드려요. 글씨가 크고, 말로 대답하셔도 돼요.';
}

export function HomePanel({ go }: { go: Go }) {
  const { view } = useWs();
  const p = view.project;
  const isOrg = view.me.role === 'organizer';
  const stage = STAGES.find(s => s.key === p.stage);
  return (
    <div className="bk-stack">
      <p className="bk-banner">{stage?.hint}</p>
      {p.stage === 'awaiting_payment' && <PaymentCard />}
      {p.stage === 'onboarding' && (isOrg ? <SetupCard /> : <WaitCard text="주문하신 분이 시작 준비를 하고 있어요. 그동안 부모님께 여쭤보고 싶은 질문을 남겨 주세요." go={go} />)}
      {p.stage === 'interviewing' && (
        <>
          {isOrg && <SeniorLinkCard />}
          <AssistCard />
          <NextCard go={go} />
          {isOrg && <ComposeCard />}
        </>
      )}
      {(p.stage === 'drafting' || p.stage === 'review') && <ReviewCard go={go} />}
      {(p.stage === 'production' || p.stage === 'shipped' || p.stage === 'completed') && <ProductionCard />}
      {p.stage === 'completed' && isOrg && <ReferralCard />}
      {p.stage === 'cancelled' && <div className="bk-card"><h2>취소된 주문이에요</h2><p className="bk-muted">궁금한 점은 운영팀에 문의해 주세요.</p></div>}
      <RecentStories go={go} />
      {isOrg && ['interviewing', 'drafting', 'review'].includes(p.stage) && <SettingsCard />}
    </div>
  );
}

function WaitCard({ text, go }: { text: string; go: Go }) {
  return (
    <div className="bk-card">
      <p>{text}</p>
      <div className="bk-row" style={{ marginTop: 12 }}><button className="btn btn-primary" onClick={() => go('questions')}>질문 남기러 가기</button></div>
    </div>
  );
}

function PaymentCard() {
  const { view, toast } = useWs();
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  useEffect(() => { void getConfig().then(setCfg).catch(() => undefined); }, []);
  const p = view.project;
  const copy = async (t: string) => toast((await copyText(t)) ? '복사했어요' : '복사하지 못했어요');
  return (
    <div className="bk-card">
      <h2>입금을 기다리고 있어요</h2>
      {view.me.role === 'organizer' && p.payment.method === 'bank' ? (
        <dl className="bkw-dl">
          <div><dt>금액</dt><dd><b>{formatKrw(p.quote.totalKrw)}</b></dd></div>
          {cfg?.bank ? (<>
            <div><dt>계좌</dt><dd>{cfg.bank.bankName} {cfg.bank.account} <button className="bk-link-btn" onClick={() => void copy(cfg.bank!.account)}>복사</button></dd></div>
            <div><dt>예금주</dt><dd>{cfg.bank.holder}</dd></div>
          </>) : <div><dt>계좌</dt><dd>문자로 안내해 드려요</dd></div>}
          <div><dt>입금자명</dt><dd>{p.payment.depositorName} <button className="bk-link-btn" onClick={() => void copy(p.payment.depositorName ?? '')}>복사</button></dd></div>
        </dl>
      ) : <p className="bk-muted">결제가 확인되면 바로 시작 안내를 드려요.</p>}
      <p className="bk-small bk-muted" style={{ marginTop: 12 }}>입금이 확인되면 문자로 알려 드리고, 이 화면에서 바로 시작 준비를 할 수 있어요. 이 링크는 꼭 저장해 두세요.</p>
    </div>
  );
}

// ── onboarding ─────────────────────────────────────────────────────────────
const CALL_NAMES = ['어머니', '아버지', '할머니', '할아버지', '어머님', '아버님'];

function ProfileFields({ draft, set }: { draft: ProfileDraft; set: (d: ProfileDraft) => void }) {
  return (
    <>
      <div className="bk-field">
        <label className="bk-label" htmlFor="pf-name">부모님 성함</label>
        <input id="pf-name" className="input" value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} maxLength={20} />
      </div>
      <div className="bk-field">
        <span className="bk-label" id="pf-call">타치가 부를 호칭</span>
        <div className="bk-seg" role="group" aria-labelledby="pf-call">
          {CALL_NAMES.map(c => <button type="button" key={c} aria-pressed={draft.callName === c} onClick={() => set({ ...draft, callName: c })}>{c}</button>)}
        </div>
      </div>
      <div className="bk-grid2">
        <div className="bk-field">
          <label className="bk-label" htmlFor="pf-year">태어나신 해</label>
          <input id="pf-year" className="input" inputMode="numeric" placeholder="예: 1947" value={draft.birthYear} onChange={e => set({ ...draft, birthYear: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
          <span className="bk-hint">“스무 살 때”를 연도로 바꾸는 데 써요.</span>
        </div>
        <div className="bk-field">
          <label className="bk-label" htmlFor="pf-home">고향</label>
          <input id="pf-home" className="input" placeholder="예: 경북 경주" value={draft.hometown} onChange={e => set({ ...draft, hometown: e.target.value })} maxLength={30} />
        </div>
      </div>
      <div className="bk-field">
        <label className="bk-check"><input type="checkbox" checked={draft.hasPhone} onChange={e => set({ ...draft, hasPhone: e.target.checked })} />
          <span>부모님 휴대폰으로 직접 알림을 받으세요 (아니면 알림은 제가 받아서 전할게요)</span></label>
        {draft.hasPhone && <input className="input" aria-label="부모님 휴대폰 번호" placeholder="010-0000-0000" inputMode="tel" value={draft.phone} onChange={e => set({ ...draft, phone: e.target.value })} />}
      </div>
    </>
  );
}

interface ProfileDraft { name: string; callName: string; birthYear: string; hometown: string; hasPhone: boolean; phone: string }
interface ScheduleDraft { days: number[]; hour: number; occasionDate: string; voice: VoiceStyle }
const profileFrom = (v: BookView): ProfileDraft => ({ name: v.project.senior.name, callName: v.project.senior.callName, birthYear: v.project.senior.birthYear ? String(v.project.senior.birthYear) : '',
  hometown: v.project.senior.hometown ?? '', hasPhone: v.project.senior.hasPhone, phone: v.project.senior.phone ?? '' });
const scheduleFrom = (v: BookView): ScheduleDraft => ({ days: v.project.cadence.days, hour: v.project.cadence.hour, occasionDate: v.project.occasionDate ?? '', voice: v.project.voice });

function ScheduleFields({ draft, set }: { draft: ScheduleDraft; set: (d: ScheduleDraft) => void }) {
  const toggle = (d: number) => set({ ...draft, days: draft.days.includes(d) ? draft.days.filter(x => x !== d) : [...draft.days, d].sort() });
  return (
    <>
      <div className="bk-field">
        <span className="bk-label" id="sc-days">인터뷰 요일</span>
        <div className="bk-seg" role="group" aria-labelledby="sc-days">
          {[1, 2, 3, 4, 5, 6, 0].map(d => <button type="button" key={d} aria-pressed={draft.days.includes(d)} onClick={() => toggle(d)}>{WEEKDAYS_KO[d]}</button>)}
        </div>
        <span className="bk-hint">일주일에 2~3번이 가장 좋아요. 그날 아침 타치가 오늘의 질문을 알려 드려요.</span>
      </div>
      <div className="bk-grid2">
        <div className="bk-field">
          <label className="bk-label" htmlFor="sc-hour">알림 시간</label>
          <select id="sc-hour" className="input" value={draft.hour} onChange={e => set({ ...draft, hour: Number(e.target.value) })}>
            {Array.from({ length: 15 }, (_, i) => i + 7).map(h => <option key={h} value={h}>{h < 12 ? `오전 ${h}시` : h === 12 ? '낮 12시' : `오후 ${h - 12}시`}</option>)}
          </select>
        </div>
        <div className="bk-field">
          <label className="bk-label" htmlFor="sc-date">기념일 (책을 드릴 날)</label>
          <input id="sc-date" type="date" className="input" value={draft.occasionDate} onChange={e => set({ ...draft, occasionDate: e.target.value })} />
        </div>
      </div>
      <div className="bk-field">
        <span className="bk-label" id="sc-voice">글 말투</span>
        <div className="bk-seg" role="group" aria-labelledby="sc-voice">
          <button type="button" aria-pressed={draft.voice === 'spoken'} onClick={() => set({ ...draft, voice: 'spoken' })}>말씀하신 그대로 (입말)</button>
          <button type="button" aria-pressed={draft.voice === 'written'} onClick={() => set({ ...draft, voice: 'written' })}>단정한 글 (글말)</button>
        </div>
      </div>
    </>
  );
}

function patchBody(pd: ProfileDraft, sd: ScheduleDraft, v: BookView) {
  return {
    senior: { name: pd.name, callName: pd.callName, birthYear: pd.birthYear ? Number(pd.birthYear) : null, hometown: pd.hometown, hasPhone: pd.hasPhone, phone: pd.phone },
    cadence: { days: sd.days, hour: sd.hour } satisfies Cadence,
    voice: sd.voice,
    ...(sd.occasionDate !== (v.project.occasionDate ?? '') ? { occasionDate: sd.occasionDate || null } : {}),
  };
}

function SetupCard() {
  const { view, token, setView, run, busy } = useWs();
  const [pd, setPd] = useState(() => profileFrom(view));
  const [sd, setSd] = useState(() => scheduleFrom(view));
  const save = () => run('save', async () => { const v = await api<BookView>('/me/project', { method: 'PATCH', body: patchBody(pd, sd, view), token }); setView(v); return v; }, '저장했어요');
  const start = async () => {
    const saved = await save();
    if (!saved) return;
    await run('start', async () => setView(await api<BookView>('/me/onboarding', { body: {}, token })), '인터뷰를 시작했어요. 이제 부모님께 링크를 보내 주세요.');
  };
  const sc = view.project.schedule;
  return (
    <div className="bk-card bkw-setup">
      <h2>시작 준비</h2>
      <p className="bk-muted bk-small">부모님 정보와 인터뷰 일정만 정하면 바로 시작해요. 나중에 바꿀 수도 있어요.</p>
      <h3 className="bkw-step"><span>1</span>부모님</h3>
      <ProfileFields draft={pd} set={setPd} />
      <h3 className="bkw-step"><span>2</span>일정과 말투</h3>
      <ScheduleFields draft={sd} set={setSd} />
      {sc && (
        <p className="bk-banner" style={{ marginTop: 16 }}>
          지금 시작하면: 인터뷰 <b>{formatKoDate(sc.interviewEnd)}</b>까지 · 가족 검토 {formatKoDate(sc.approveBy)}까지 · 책 도착 <b>{formatKoDate(sc.deliverBy)}</b>쯤
          {sc.rush && <><br /><span className="bk-err">기념일까지 시간이 빠듯해요. 일주일에 3번 이상 인터뷰하시길 권해요.</span></>}
        </p>
      )}
      <h3 className="bkw-step"><span>3</span>시작</h3>
      <p className="bk-small bk-muted">시작하면 부모님께 보낼 링크가 나와요. 형제자매 초대와 질문 남기기는 언제든 할 수 있어요.</p>
      <div className="bk-row" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => void save()} disabled={!!busy}>저장만 하기</button>
        <button className="btn btn-primary bk-btn-lg" onClick={() => void start()} disabled={!!busy || !pd.name.trim() || !sd.days.length}>{busy === 'start' ? '시작하는 중…' : '인터뷰 시작하기'}</button>
      </div>
    </div>
  );
}

function SettingsCard() {
  const { view, token, setView, run, busy } = useWs();
  const [open, setOpen] = useState(false);
  const [pd, setPd] = useState(() => profileFrom(view));
  const [sd, setSd] = useState(() => scheduleFrom(view));
  useEffect(() => { if (!open) { setPd(profileFrom(view)); setSd(scheduleFrom(view)); } }, [view, open]);
  return (
    <div className="bk-card">
      <button className="bkw-disclosure" aria-expanded={open} onClick={() => setOpen(!open)}>부모님 정보 · 일정 바꾸기</button>
      {open && (
        <div style={{ marginTop: 12 }}>
          <ProfileFields draft={pd} set={setPd} />
          <div style={{ height: 16 }} />
          <ScheduleFields draft={sd} set={setSd} />
          <div className="bk-row" style={{ marginTop: 16 }}>
            <button className="btn btn-primary" disabled={!!busy} onClick={() => void run('settings', async () => { setView(await api<BookView>('/me/project', { method: 'PATCH', body: patchBody(pd, sd, view), token })); setOpen(false); }, '저장했어요')}>저장</button>
            <button className="btn btn-ghost" onClick={() => setOpen(false)}>닫기</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── interviewing ───────────────────────────────────────────────────────────
function SeniorLinkCard() {
  const { view, toast } = useWs();
  const senior = view.members.find(m => m.role === 'senior');
  const link = senior ? view.links?.[senior.id] : undefined;
  if (!link || !senior) return null;
  const share = async () => {
    const r = await shareLink(seniorInviteText(view), link);
    toast(r === 'copied' ? '메시지와 링크를 복사했어요. 카카오톡에 붙여 넣어 보내 주세요.' : r === 'shared' ? '보냈어요' : '복사하지 못했어요');
  };
  return (
    <div className="bk-card">
      <div className="bk-row"><h2 style={{ margin: 0 }}>{view.project.senior.callName}께 보낼 링크</h2><span className="bk-sp" />
        <span className={`bk-pill ${senior.joinedAt ? 'ok' : 'warn'}`}>{senior.joinedAt ? '열어 보셨어요' : '아직 안 열어 보셨어요'}</span></div>
      <p className="bk-small bk-muted" style={{ marginTop: 6 }}>카카오톡으로 보내 드리고, 처음 한 번은 옆에서 같이 눌러 보시면 좋아요. 홈 화면에 추가해 두시면 다음부터 쉬워요.</p>
      <p className="bkw-msg">{seniorInviteText(view)}</p>
      <div className="bk-row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" onClick={() => void share()}>메시지와 링크 보내기</button>
        <button className="btn" onClick={() => void copyText(link).then(ok => toast(ok ? '링크를 복사했어요' : '복사하지 못했어요'))}>링크만 복사</button>
      </div>
    </div>
  );
}

function AssistCard() {
  const { view } = useWs();
  const [open, setOpen] = useState(!!view.openSession?.assistedBy && view.openSession.assistedBy === view.me.id);
  return (
    <div className="bk-card">
      <h2>함께 인터뷰</h2>
      <p className="bk-small bk-muted">전화하거나 찾아뵐 때, 이 화면의 질문을 읽어 드리고 부모님 대답을 받아 적어 주세요. 말로 받아 적기도 돼요.</p>
      {open ? <AssistedInterview onClose={() => setOpen(false)} /> : (
        <div className="bk-row" style={{ marginTop: 12 }}>
          <button className="btn btn-primary" onClick={() => setOpen(true)}>{view.openSession ? '진행 중인 이야기 이어 하기' : '함께 인터뷰 시작'}</button>
        </div>
      )}
    </div>
  );
}

function NextCard({ go }: { go: Go }) {
  const { view } = useWs();
  const q = view.nextQuestion;
  const queued = view.questions.filter(x => x.source !== 'plan' && x.status === 'queued').length;
  return (
    <div className="bk-card">
      <h2>다음 질문</h2>
      {q ? <p className="bk-quote" style={{ margin: '8px 0 12px' }}>{q.text}</p> : <p className="bk-muted">준비된 질문을 모두 여쭤봤어요.</p>}
      <p className="bk-small bk-muted">가족이 남긴 질문이 먼저 나가요. 기다리는 가족 질문 {queued}개.</p>
      <div className="bk-row" style={{ marginTop: 12 }}><button className="btn" onClick={() => go('questions')}>질문 남기기</button></div>
    </div>
  );
}

function ComposeCard() {
  const { view, token, setView, run, busy } = useWs();
  const [confirm, setConfirm] = useState(false);
  const sc = view.project.schedule;
  return (
    <div className="bk-card">
      <h2>원고 만들기</h2>
      <p className="bk-small bk-muted">{sc ? `${formatKoDate(sc.interviewEnd)}에 자동으로 원고가 만들어져요.` : ''} 이야기가 충분하면 지금 바로 만들 수도 있어요.</p>
      {confirm ? (
        <div className="bk-row" style={{ marginTop: 12 }}>
          <span className="bk-small">인터뷰를 마치고 원고를 만들까요? (검토 중에 다시 열 수 있어요)</span>
          <button className="btn btn-primary" disabled={!!busy} onClick={() => void run('compose', async () => setView(await api<BookView>('/me/compose', { body: {}, token })), '원고가 나왔어요. 책 탭에서 읽어 보세요.')}>네, 만들어 주세요</button>
          <button className="btn btn-ghost" onClick={() => setConfirm(false)}>아니요</button>
        </div>
      ) : <div className="bk-row" style={{ marginTop: 12 }}><button className="btn" disabled={view.progress.done === 0} onClick={() => setConfirm(true)}>지금 원고 만들기</button></div>}
    </div>
  );
}

// ── review & after ─────────────────────────────────────────────────────────
function ReviewCard({ go }: { go: Go }) {
  const { view, token, setView, run, busy } = useWs();
  const [confirm, setConfirm] = useState(false);
  const p = view.project;
  const isOrg = view.me.role === 'organizer';
  const needs = view.stories.filter(s => s.needsCheck && !s.hidden).length;
  const needShipping = p.copies > 0 && !p.shipping?.address;
  return (
    <div className="bk-card">
      <h2>원고가 나왔어요</h2>
      <p className="bk-muted">{p.schedule ? `${formatKoDate(p.schedule.approveBy)}까지 ` : ''}읽어 보시고{isOrg ? ' 고칠 곳은 고친 뒤 확정해 주세요.' : ' 마음에 남는 이야기에 한마디 남겨 주세요.'}</p>
      {needs > 0 && <p className="bk-banner warn" style={{ marginTop: 12 }}>‘확인 필요’ 표시가 붙은 이야기 {needs}편은 사실 관계를 한 번 더 읽어 주세요.</p>}
      <div className="bk-row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" onClick={() => go('book')}>책으로 읽어 보기</button>
        <button className="btn" onClick={() => go('stories')}>이야기 고치기</button>
      </div>
      {isOrg && (
        <>
          <hr className="divider" style={{ margin: '16px 0' }} />
          <DedicationForm />
          {p.copies > 0 && <ShippingForm />}
          <div className="bk-row" style={{ marginTop: 16 }}>
            {!confirm ? <button className="btn btn-primary bk-btn-lg" disabled={needShipping} onClick={() => setConfirm(true)}>원고 확정하기</button> : (
              <>
                <span className="bk-small">확정하면 인쇄에 들어가 더는 고칠 수 없어요.</span>
                <button className="btn btn-primary" disabled={!!busy} onClick={() => void run('approve', async () => setView(await api<BookView>('/me/approve', { body: { confirm: true }, token })), '확정했어요. 이제 책을 만들어요!')}>확정할게요</button>
                <button className="btn btn-ghost" onClick={() => setConfirm(false)}>조금 더 볼게요</button>
              </>
            )}
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => void run('reopen', async () => setView(await api<BookView>('/me/reopen', { body: {}, token })), '인터뷰를 다시 열었어요')}>이야기 더 받기</button>
          </div>
          {needShipping && <p className="bk-hint" style={{ marginTop: 6 }}>책 받을 주소를 먼저 저장해 주세요.</p>}
        </>
      )}
    </div>
  );
}

function ProductionCard() {
  const { view } = useWs();
  const p = view.project;
  return (
    <div className="bk-card">
      <h2>{p.stage === 'production' ? (p.copies > 0 ? '책을 만들고 있어요' : 'PDF를 준비하고 있어요') : p.stage === 'shipped' ? '책이 가고 있어요' : '책이 도착했어요'}</h2>
      <dl className="bkw-dl">
        <div><dt>단계</dt><dd>{stageLabel(p.stage)}</dd></div>
        <div><dt>상품</dt><dd>{planByKey(p.plan)?.name}{p.copies ? ` · ${p.copies}권` : ''}</dd></div>
        {p.schedule && <div><dt>도착 예정</dt><dd>{formatKoDate(p.schedule.deliverBy)}</dd></div>}
        {p.tracking && <div><dt>송장</dt><dd>{p.tracking.carrier} {p.tracking.number}</dd></div>}
      </dl>
    </div>
  );
}

function ReferralCard() {
  const { view, toast } = useWs();
  const code = view.project.referralCode;
  const text = `부모님 칠순·팔순 준비하시면 타치 추억책 한번 보세요. 부모님 이야기를 인터뷰해서 책으로 만들어 줘요. 코드 ${code} 넣으면 3만 원 할인돼요.`;
  return (
    <div className="bk-card">
      <h2>주변에 알려 주세요</h2>
      <p className="bk-muted">칠순·팔순을 앞둔 부모님이 계신 분께 코드 <b>{code}</b>를 알려 주세요. 그분은 3만 원 할인, {view.me.name}님께도 3만 원을 돌려 드려요.</p>
      <div className="bk-row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" onClick={() => void shareLink(text, `${location.origin}/book?code=${code}`).then(r => toast(r === 'copied' ? '복사했어요' : r === 'shared' ? '보냈어요' : '복사하지 못했어요'))}>추천 메시지 보내기</button>
      </div>
    </div>
  );
}

function RecentStories({ go }: { go: Go }) {
  const { view } = useWs();
  const recent = [...view.stories].filter(s => !(s.hidden && s.hiddenBy === 'senior')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3);
  if (!recent.length) return null;
  return (
    <div className="bk-card">
      <div className="bk-row"><h2 style={{ margin: 0 }}>최근 이야기</h2><span className="bk-sp" /><button className="bk-link-btn bk-small" onClick={() => go('stories')}>모두 보기</button></div>
      <ul className="bkw-recent">
        {recent.map(s => (
          <li key={s.id}><b>{s.title}</b><span className="bk-muted bk-small">{s.body.slice(0, 70)}{s.body.length > 70 ? '…' : ''}</span></li>
        ))}
      </ul>
    </div>
  );
}
