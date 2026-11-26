// /book/order — one scrollable order form (no fragile wizard): whose book, plan, orderer, payment, consent.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Minus, Plus } from 'lucide-react';
import {
  BOOK_PLANS, EXTRA_COPY_KRW, MAX_EXTRA_COPIES, OCCASIONS, addDays, computeSchedule, daysBetween, formatKoDate, formatKrw, kstDate, planByKey, quote,
  type Occasion, type OrderInput, type OrderResult, type PaymentMethod, type PlanKey, type PublicConfig,
} from '../../../../shared/book';
import { anonId, api, ApiError, getConfig, track } from './api';
import './book.css';
import './landing.css';

const CALL_NAMES = ['어머니', '아버지', '할머니', '할아버지', '어머님', '아버님'];
const RELATIONS = ['딸', '아들', '며느리', '사위', '손주'];
const PHONE_RE = /^0\d{1,2}-?\d{3,4}-?\d{4}$/;
const short = (ymd?: string) => formatKoDate(ymd).replace(/^\d{4}년 /, '');

/** Server rules (shared computeSchedule), started today. */
function estimate(plan: PlanKey, copies: number, occasionDate?: string) {
  const sc = computeSchedule({ plan, copies, occasionDate }, kstDate(new Date()));
  return { interviewEnd: sc.interviewEnd, deliverBy: sc.deliverBy, rush: sc.rush, late: !!occasionDate && sc.deliverBy > occasionDate };
}

type CodeState = { status: 'idle' | 'checking' | 'valid' | 'invalid'; discountKrw?: number; kind?: string };
type Errors = Partial<Record<'seniorName' | 'callName' | 'birthYear' | 'occasionDate' | 'name' | 'phone' | 'email' | 'relation' | 'consent' | 'code', string>>;

declare global {
  interface Window { TossPayments?: ((clientKey: string) => { payment(o: { customerKey: string }): { requestPayment(o: Record<string, unknown>): Promise<void> } }) & { ANONYMOUS: string } }
}

function loadToss(): Promise<void> {
  if (window.TossPayments) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://js.tosspayments.com/v2/standard';
    s.async = true;
    s.onload = () => (window.TossPayments ? resolve() : reject(new Error('sdk')));
    s.onerror = () => reject(new Error('sdk'));
    document.head.appendChild(s);
  });
}

export default function OrderPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const today = kstDate(new Date());
  const [cfg, setCfg] = useState<PublicConfig>();

  const [seniorName, setSeniorName] = useState('');
  const [callName, setCallName] = useState('어머니');
  const [customCall, setCustomCall] = useState(false);
  const [birthYear, setBirthYear] = useState('');
  const [occasion, setOccasion] = useState<Occasion>('palsun');
  const [occasionDate, setOccasionDate] = useState('');
  const [plan, setPlan] = useState<PlanKey>(() => (planByKey(params.get('plan') ?? '')?.key ?? 'classic'));
  const [extra, setExtra] = useState(0);
  const [code, setCode] = useState(() => (params.get('code') ?? '').toUpperCase());
  const [codeState, setCodeState] = useState<CodeState>({ status: 'idle' });
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [relation, setRelation] = useState('딸');
  const [customRel, setCustomRel] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>('bank');
  const [consent, setConsent] = useState({ terms: false, privacy: false, overseas: false });
  const [errors, setErrors] = useState<Errors>({});
  const [formErr, setFormErr] = useState<ReactNode>('');
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    document.title = '주문하기 — 타치 추억책';
    track('order_started', { plan });
    getConfig().then(setCfg).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // validate the discount/referral code as it is typed (debounced)
  useEffect(() => {
    const c = code.trim();
    if (!c) { setCodeState({ status: 'idle' }); return; }
    if (c.length < 4) { setCodeState({ status: 'idle' }); return; }
    setCodeState({ status: 'checking' });
    const t = setTimeout(() => {
      api<{ valid: boolean; discountKrw?: number; kind?: string }>(`/code/${encodeURIComponent(c)}`)
        .then(r => setCodeState(r.valid ? { status: 'valid', discountKrw: r.discountKrw, kind: r.kind } : { status: 'invalid' }))
        .catch(() => setCodeState({ status: 'invalid' }));
    }, 400);
    return () => clearTimeout(t);
  }, [code]);

  const planDef = planByKey(plan)!;
  const q = quote(planDef, extra, codeState.status === 'valid' ? codeState.discountKrw ?? 0 : 0);
  const est = useMemo(() => estimate(plan, q.copies, occasionDate && occasionDate > today ? occasionDate : undefined), [plan, q.copies, occasionDate, today]);
  const tossOn = !!cfg?.toss;
  const allConsent = consent.terms && consent.privacy && consent.overseas;

  const validate = (): Errors => {
    const e: Errors = {};
    if (!seniorName.trim()) e.seniorName = '부모님 성함을 적어 주세요.';
    if (!callName.trim()) e.callName = '부모님을 어떻게 부르는지 골라 주세요.';
    const y = Number(birthYear);
    if (birthYear && (!Number.isInteger(y) || y < 1915 || y > 1975)) e.birthYear = '태어나신 해를 네 자리로 적어 주세요. (예: 1947)';
    if (occasionDate && occasionDate <= today) e.occasionDate = '기념일은 오늘 이후 날짜로 골라 주세요.';
    if (!name.trim()) e.name = '주문하시는 분 성함을 적어 주세요.';
    if (!PHONE_RE.test(phone.replace(/\s/g, ''))) e.phone = '휴대폰 번호를 확인해 주세요. (예: 010-1234-5678)';
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) e.email = '이메일 주소를 확인해 주세요.';
    if (!relation.trim()) e.relation = '부모님과의 관계를 골라 주세요.';
    if (code.trim() && codeState.status === 'invalid') e.code = '할인 코드를 확인해 주세요. 없으면 비워 두세요.';
    if (!allConsent) e.consent = '필수 동의 항목에 모두 체크해 주세요.';
    return e;
  };

  // once errors are shown, clear each one as soon as its field is fixed
  useEffect(() => {
    const keys = Object.keys(errors) as (keyof Errors)[];
    if (!keys.length) return;
    const now = validate();
    const next: Errors = {};
    for (const k of keys) if (now[k]) next[k] = now[k];
    if (Object.keys(next).length !== keys.length) {
      setErrors(next);
      if (!Object.keys(next).length) setFormErr('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors, seniorName, callName, birthYear, occasionDate, name, phone, email, relation, consent, codeState, code]);

  const focusFirstError = (e: Errors) => {
    const order: (keyof Errors)[] = ['seniorName', 'callName', 'birthYear', 'occasionDate', 'code', 'name', 'phone', 'email', 'relation', 'consent'];
    const first = order.find(k => e[k]);
    if (!first) return;
    const el = formRef.current?.querySelector<HTMLElement>(`[data-field="${first}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (el?.matches('input,select,textarea,button') ? el : el?.querySelector<HTMLElement>('input,button'))?.focus({ preventScroll: true });
  };

  const submit = async (ev?: FormEvent) => {
    ev?.preventDefault();
    if (busy) return;
    setFormErr('');
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) { setFormErr('빠진 곳을 채워 주세요.'); focusFirstError(e); return; }
    const body: OrderInput = {
      organizer: { name: name.trim(), phone: phone.replace(/\s/g, ''), email: email.trim() || undefined, relation: relation.trim() },
      senior: { name: seniorName.trim(), callName: callName.trim(), birthYear: birthYear ? Number(birthYear) : undefined },
      occasion, occasionDate: occasionDate || undefined, plan, extraCopies: extra, code: code.trim() || undefined,
      paymentMethod: method, consent, anonId: anonId(),
    };
    setBusy(true);
    let result: OrderResult;
    try {
      result = await api<OrderResult>('/orders', { body });
    } catch (x) {
      setFormErr(x instanceof ApiError ? x.message : '주문을 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
      setBusy(false);
      return;
    }
    try {
      sessionStorage.setItem(`tachi.book.order.${result.payment.orderId}`, JSON.stringify(result));
      sessionStorage.setItem('tachi.book.lastOrder', JSON.stringify(result));
    } catch { /* private mode: the link was also sent by message */ }
    if (result.payment.method === 'bank') { navigate(`/book/order/done?order=${encodeURIComponent(result.payment.orderId)}`); return; }
    try {
      await loadToss();
      const tp = window.TossPayments!(cfg!.toss!.clientKey);
      const payment = tp.payment({ customerKey: window.TossPayments!.ANONYMOUS });
      await payment.requestPayment({
        method: 'CARD', amount: { currency: 'KRW', value: result.payment.amount }, orderId: result.payment.orderId, orderName: result.payment.orderName,
        successUrl: `${location.origin}/book/order/done?pg=toss`,
        failUrl: `${location.origin}/book/order/done?pg=fail&order=${encodeURIComponent(result.payment.orderId)}`,
        customerName: name.trim(), customerMobilePhone: phone.replace(/\D/g, ''),
      });
    } catch {
      setFormErr(
        <>카드 결제 창을 열지 못했어요. 주문({result.code})은 접수됐어요. <Link className="bk-link" to={`/book/order/done?order=${encodeURIComponent(result.payment.orderId)}`}>주문 확인하기</Link> — 계좌이체로 바꾸고 싶으면 운영팀에 알려 주세요.</>,
      );
      setBusy(false);
    }
  };

  const fieldErr = (k: keyof Errors) => (errors[k] ? <p className="bk-err" id={`err-${k}`} role="alert">{errors[k]}</p> : null);
  const desc = (k: keyof Errors) => (errors[k] ? `err-${k}` : undefined);

  return (
    <div className="bk bkl">
      <header className="bk-bar">
        <div className="bk-wrap bk-bar-in">
          <Link to="/book" className="bk-logo">타치 추억책</Link>
          <span className="bk-bar-sp" />
          <Link to="/book#faq" className="bk-link bk-small">궁금한 점</Link>
        </div>
      </header>
      <main className="bk-wrap bkl-order">
        <h1>추억책 주문하기</h1>
        <p className="bk-muted bk-small">5분이면 끝나요. 결제가 확인되면 우리 가족만의 ‘추억책 방’ 링크를 드려요.</p>
        <div className="bkl-order-grid">
          <form id="order-form" ref={formRef} onSubmit={submit} noValidate>
            <section className="bkl-sec" aria-labelledby="sec1">
              <h2 id="sec1"><span className="num" aria-hidden="true">1</span>누구의 책인가요?</h2>
              <div className="bkl-two">
                <div className="bk-field">
                  <label className="bk-label" htmlFor="o-sname">부모님 성함</label>
                  <input id="o-sname" data-field="seniorName" className="input" value={seniorName} onChange={e => setSeniorName(e.target.value)} maxLength={20} placeholder="예: 김순자" aria-invalid={!!errors.seniorName} aria-describedby={desc('seniorName')} />
                  {fieldErr('seniorName')}
                </div>
                <div className="bk-field">
                  <label className="bk-label" htmlFor="o-by">태어나신 해 <span className="bk-muted">(선택)</span></label>
                  <input id="o-by" data-field="birthYear" className="input" inputMode="numeric" value={birthYear} onChange={e => setBirthYear(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="예: 1947" aria-invalid={!!errors.birthYear} aria-describedby={desc('birthYear') ?? 'o-by-h'} />
                  <span className="bk-hint" id="o-by-h">“스무 살 때”를 연도로 바꿔 책 연표에 넣어요.</span>
                  {fieldErr('birthYear')}
                </div>
              </div>
              <fieldset className="bkl-seg-gap" data-field="callName">
                <legend className="bk-label">부모님을 어떻게 부르세요?</legend>
                <p className="bk-hint" style={{ marginBottom: 8 }}>타치가 질문할 때 이렇게 불러요.</p>
                <div className="bk-seg">
                  {CALL_NAMES.map(c => <button key={c} type="button" aria-pressed={!customCall && callName === c} onClick={() => { setCustomCall(false); setCallName(c); }}>{c}</button>)}
                  <button type="button" aria-pressed={customCall} onClick={() => { setCustomCall(true); setCallName(''); }}>직접 입력</button>
                </div>
                {customCall && (
                  <div className="bkl-custom">
                    <label className="sr-only" htmlFor="o-call">호칭 직접 입력</label>
                    <input id="o-call" className="input" value={callName} onChange={e => setCallName(e.target.value)} maxLength={10} placeholder="예: 엄마" autoFocus />
                  </div>
                )}
                {fieldErr('callName')}
              </fieldset>
              <fieldset className="bkl-seg-gap">
                <legend className="bk-label">어떤 날을 위한 책인가요?</legend>
                <div className="bk-seg" style={{ marginTop: 8 }}>
                  {OCCASIONS.map(o => <button key={o.key} type="button" aria-pressed={occasion === o.key} onClick={() => setOccasion(o.key)}>{o.label}</button>)}
                </div>
              </fieldset>
              <div className="bk-field bkl-seg-gap">
                <label className="bk-label" htmlFor="o-date">기념일 날짜 <span className="bk-muted">(선택)</span></label>
                <input id="o-date" data-field="occasionDate" className="input" type="date" style={{ maxWidth: 240 }} min={addDays(today, 1)} max={addDays(today, 730)} value={occasionDate} onChange={e => setOccasionDate(e.target.value)} aria-invalid={!!errors.occasionDate} aria-describedby="o-eta" />
                {fieldErr('occasionDate')}
                <p id="o-eta" className={`bkl-eta${est.late ? ' warn' : ''}`} aria-live="polite">
                  {occasionDate && occasionDate > today
                    ? est.late
                      ? <>일정이 촉박해서 {short(est.deliverBy)}쯤 도착할 수 있어요. 디지털 책을 먼저 받거나, 이야기 수를 줄여 서둘러 진행해 드릴게요.</>
                      : <>{planDef.copies + extra > 0 ? '책 도착 예상' : 'PDF 전달 예상'}: <b>{short(est.deliverBy)}</b>{est.rush ? ' · 촉박한 일정이라 인터뷰 기간이 짧아요.' : ` · 인터뷰는 ${short(est.interviewEnd)}까지`}</>
                    : <>날짜를 알려 주시면 그날에 맞춰 일정을 거꾸로 짜 드려요. 지금 시작하면 {planDef.copies + extra > 0 ? '책은' : 'PDF는'} {short(est.deliverBy)}쯤 받아요.</>}
                </p>
              </div>
            </section>

            <section className="bkl-sec" aria-labelledby="sec2">
              <h2 id="sec2"><span className="num" aria-hidden="true">2</span>상품</h2>
              <div className="bkl-planpick" role="radiogroup" aria-labelledby="sec2">
                {BOOK_PLANS.map(p => (
                  <label key={p.key} className={`bkl-planopt${plan === p.key ? ' on' : ''}`}>
                    <input type="radio" name="plan" value={p.key} checked={plan === p.key} onChange={() => setPlan(p.key)} />
                    <span><b>{p.name}{p.recommended ? ' · 추천' : ''}</b><span className="d">{p.features[0]} · {p.copies ? `하드커버 ${p.copies}권` : '웹북·PDF'}</span></span>
                    <span className="p">{formatKrw(p.priceKrw)}</span>
                  </label>
                ))}
              </div>
              <div className="bk-field bkl-seg-gap">
                <span className="bk-label" id="o-extra-l">책 더 받기</span>
                <div className="bk-row">
                  <div className="bkl-stepper" role="group" aria-labelledby="o-extra-l">
                    <button type="button" onClick={() => setExtra(n => Math.max(0, n - 1))} disabled={extra === 0} aria-label="한 권 빼기"><Minus size={18} /></button>
                    <output aria-live="polite">{extra}권</output>
                    <button type="button" onClick={() => setExtra(n => Math.min(MAX_EXTRA_COPIES, n + 1))} disabled={extra >= MAX_EXTRA_COPIES} aria-label="한 권 더하기"><Plus size={18} /></button>
                  </div>
                  <span className="bk-hint">한 권에 {formatKrw(EXTRA_COPY_KRW)} · 모두 {q.copies}권{planDef.copies === 0 && extra > 0 ? ' (인쇄본 추가)' : ''}</span>
                </div>
              </div>
              <div className="bk-field bkl-seg-gap">
                <label className="bk-label" htmlFor="o-code">추천·할인 코드 <span className="bk-muted">(선택)</span></label>
                <div className="bkl-code-row">
                  <input id="o-code" data-field="code" className="input" style={{ maxWidth: 220 }} value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/\s/g, ''))} maxLength={20} autoComplete="off" aria-invalid={!!errors.code} aria-describedby="o-code-s" />
                </div>
                <span id="o-code-s" aria-live="polite">
                  {codeState.status === 'checking' && <span className="bk-hint">확인하는 중…</span>}
                  {codeState.status === 'valid' && <span className="bkl-ok">{codeState.kind === 'referral' ? '추천 코드' : '할인 코드'}가 적용됐어요: {formatKrw(codeState.discountKrw ?? 0)} 할인</span>}
                  {codeState.status === 'invalid' && <span className="bk-err">쓸 수 없는 코드예요.</span>}
                </span>
                {fieldErr('code')}
              </div>
            </section>

            <section className="bkl-sec" aria-labelledby="sec3">
              <h2 id="sec3"><span className="num" aria-hidden="true">3</span>주문하시는 분</h2>
              <div className="bkl-two">
                <div className="bk-field">
                  <label className="bk-label" htmlFor="o-name">성함</label>
                  <input id="o-name" data-field="name" className="input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={20} aria-invalid={!!errors.name} aria-describedby={desc('name')} />
                  {fieldErr('name')}
                </div>
                <div className="bk-field">
                  <label className="bk-label" htmlFor="o-phone">휴대폰</label>
                  <input id="o-phone" data-field="phone" className="input" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={14} placeholder="010-1234-5678" aria-invalid={!!errors.phone} aria-describedby={desc('phone') ?? 'o-phone-h'} />
                  <span className="bk-hint" id="o-phone-h">진행 소식과 링크를 이 번호로 보내 드려요.</span>
                  {fieldErr('phone')}
                </div>
                <div className="bk-field">
                  <label className="bk-label" htmlFor="o-email">이메일 <span className="bk-muted">(선택)</span></label>
                  <input id="o-email" data-field="email" className="input" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} maxLength={80} aria-invalid={!!errors.email} aria-describedby={desc('email')} />
                  {fieldErr('email')}
                </div>
              </div>
              <fieldset className="bkl-seg-gap" data-field="relation">
                <legend className="bk-label">부모님과의 관계</legend>
                <div className="bk-seg" style={{ marginTop: 8 }}>
                  {RELATIONS.map(r => <button key={r} type="button" aria-pressed={!customRel && relation === r} onClick={() => { setCustomRel(false); setRelation(r); }}>{r}</button>)}
                  <button type="button" aria-pressed={customRel} onClick={() => { setCustomRel(true); setRelation(''); }}>기타</button>
                </div>
                {customRel && (
                  <div className="bkl-custom">
                    <label className="sr-only" htmlFor="o-rel">관계 직접 입력</label>
                    <input id="o-rel" className="input" value={relation} onChange={e => setRelation(e.target.value)} maxLength={10} placeholder="예: 조카" autoFocus />
                  </div>
                )}
                {fieldErr('relation')}
              </fieldset>
            </section>

            <section className="bkl-sec" aria-labelledby="sec4">
              <h2 id="sec4"><span className="num" aria-hidden="true">4</span>결제 방법</h2>
              <div className="bkl-pay" role="radiogroup" aria-labelledby="sec4">
                <label className={`bkl-planopt${method === 'bank' ? ' on' : ''}`}>
                  <input type="radio" name="pay" checked={method === 'bank'} onChange={() => setMethod('bank')} />
                  <span><b>계좌이체 (무통장입금)</b><span className="d">주문 뒤 안내되는 계좌로 입금하시면, 확인 후 바로 시작해요.</span></span>
                  <span />
                </label>
                {tossOn && (
                  <label className={`bkl-planopt${method === 'toss' ? ' on' : ''}`}>
                    <input type="radio" name="pay" checked={method === 'toss'} onChange={() => setMethod('toss')} />
                    <span><b>카드 결제</b><span className="d">토스페이먼츠 결제창에서 바로 결제해요.</span></span>
                    <span />
                  </label>
                )}
              </div>
            </section>

            <section className="bkl-sec" aria-labelledby="sec5">
              <h2 id="sec5"><span className="num" aria-hidden="true">5</span>동의</h2>
              <div className="bkl-consents" data-field="consent">
                <label className="bk-check bkl-all">
                  <input type="checkbox" checked={allConsent} onChange={e => setConsent({ terms: e.target.checked, privacy: e.target.checked, overseas: e.target.checked })} />
                  <span>아래 내용에 모두 동의해요</span>
                </label>
                <div>
                  <label className="bk-check">
                    <input type="checkbox" checked={consent.terms} onChange={e => setConsent(c => ({ ...c, terms: e.target.checked }))} />
                    <span>(필수) 이용약관에 동의해요</span>
                  </label>
                  <details>
                    <summary>자세히 보기</summary>
                    <p>인터뷰 시작 전에는 전액 환불, 시작 후에는 진행된 만큼을 빼고 환불, 인쇄에 들어간 뒤에는 환불이 어려워요. 원고는 가족이 확정한 내용 그대로 인쇄해요. 부모님이 원하지 않으시면 언제든 인터뷰를 멈출 수 있어요.</p>
                  </details>
                </div>
                <div>
                  <label className="bk-check">
                    <input type="checkbox" checked={consent.privacy} onChange={e => setConsent(c => ({ ...c, privacy: e.target.checked }))} />
                    <span>(필수) 개인정보 수집·이용에 동의해요</span>
                  </label>
                  <details>
                    <summary>자세히 보기</summary>
                    <p>수집 항목: 주문자 성함·휴대폰·이메일, 부모님 성함·호칭·태어나신 해, 인터뷰 기록(말씀과 글), 올린 사진, 배송지. 목적: 추억책 제작과 진행 안내, 배송. 보관: 책 완성 후 1년 또는 삭제를 요청하실 때까지. 부모님께는 첫 인터뷰 전에 화면에서 한 번 더 설명하고 동의를 받아요.</p>
                  </details>
                </div>
                <div>
                  <label className="bk-check">
                    <input type="checkbox" checked={consent.overseas} onChange={e => setConsent(c => ({ ...c, overseas: e.target.checked }))} />
                    <span>(필수) 개인정보 국외 이전에 동의해요</span>
                  </label>
                  <details>
                    <summary>자세히 보기</summary>
                    <p>인터뷰 대답을 글로 정리하고 다음 질문을 고를 때 해외 AI 서비스(Anthropic, OpenAI 등, 미국)를 써요. 보내는 항목: 질문과 대답 글, 부모님 호칭·태어나신 해·고향. 이 서비스들은 받은 내용을 AI 학습에 쓰지 않는 조건으로 이용해요. 동의하지 않으시면 주문이 어려워요.</p>
                  </details>
                </div>
                {fieldErr('consent')}
              </div>
            </section>
          </form>

          <aside className="bk-card bkl-summary" aria-labelledby="sum-h">
            <h2 id="sum-h">주문 내용</h2>
            <dl>
              <div><dt>{planDef.name}</dt><dd>{formatKrw(q.planKrw)}</dd></div>
              {q.extraCopies > 0 && <div><dt>책 더 받기 {q.extraCopies}권</dt><dd>{formatKrw(q.extraKrw)}</dd></div>}
              {q.discountKrw > 0 && <div><dt>할인</dt><dd>−{formatKrw(q.discountKrw)}</dd></div>}
              <div><dt>받는 책</dt><dd>{q.copies > 0 ? `하드커버 ${q.copies}권 + 웹북·PDF` : '웹북·PDF'}</dd></div>
              <div className="bkl-total"><dt>합계</dt><dd>{formatKrw(q.totalKrw)}</dd></div>
            </dl>
            <button type="submit" form="order-form" className="btn btn-primary bk-btn-lg bk-btn-block" disabled={busy}>
              {busy ? '주문하는 중…' : method === 'toss' ? `${formatKrw(q.totalKrw)} 결제하기` : '주문하기'}
            </button>
            {formErr && <p className="bk-err bkl-form-err" role="alert">{formErr}</p>}
          </aside>
        </div>
      </main>

      <div className="bkl-paybar">
        {formErr && <p className="bk-err" role="alert">{formErr}</p>}
        <div className="t"><span>합계 · {planDef.name}{q.extraCopies ? ` + ${q.extraCopies}권` : ''}</span><b>{formatKrw(q.totalKrw)}</b></div>
        <button type="submit" form="order-form" className="btn btn-primary bk-btn-lg" disabled={busy}>
          {busy ? '주문하는 중…' : method === 'toss' ? '결제하기' : '주문하기'}
        </button>
      </div>
    </div>
  );
}
