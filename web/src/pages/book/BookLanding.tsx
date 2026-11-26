// /book — 타치 추억책 landing page for adult children buying a parent's life-story book (칠순·팔순·어버이날·설).
// No testimonials, counts or logos: the sample page is labelled as an example.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Camera, Check, Heart, Lock, MessageCircleQuestion, PenLine, ShieldCheck, Trash2 } from 'lucide-react';
import {
  BOOK_PLANS, CHAPTERS, EXTRA_COPY_KRW, OCCASIONS, REFERRAL_DISCOUNT_KRW, SCHEDULE_RULES, addDays, computeSchedule, daysBetween, formatKoDate, formatKrw, interviewWeeks, kstDate,
  type PlanKey,
} from '../../../../shared/book';
import { anonId, api, ApiError, track } from './api';
import './book.css';
import './landing.css';

const NUM_KO = ['첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째', '일곱째', '여덟째'];

/** Server rules (shared computeSchedule) + the order-by dates the calculator shows. */
export function estimateTimeline(plan: PlanKey, copies: number, occasionDate?: string) {
  const today = kstDate(new Date());
  const sc = computeSchedule({ plan, copies, occasionDate }, today);
  const R = SCHEDULE_RULES;
  const tail = R.deliveryBufferDays + (copies > 0 ? R.productionDays : R.digitalProductionDays) + R.reviewDays;
  return {
    today, ...sc,
    late: !!occasionDate && sc.deliverBy > occasionDate,
    relaxedBy: occasionDate ? addDays(occasionDate, -(tail + interviewWeeks(plan) * 7)) : undefined,
    latestBy: occasionDate ? addDays(occasionDate, -(tail + R.rushWindowDays)) : undefined,
  };
}
const short = (ymd?: string) => formatKoDate(ymd).replace(/^\d{4}년 /, '');

export default function BookLanding() {
  const pricingRef = useRef<HTMLElement>(null);
  useEffect(() => {
    document.title = '타치 추억책 — 부모님 이야기를 한 권의 책으로';
    track('landing_view', { ref: document.referrer ? new URL(document.referrer).hostname : undefined });
    const el = pricingRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let sent = false;
    const io = new IntersectionObserver(es => {
      if (!sent && es.some(e => e.isIntersecting)) { sent = true; track('pricing_view'); io.disconnect(); }
    }, { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div className="bk bkl">
      <header className="bk-bar">
        <div className="bk-wrap bk-bar-in">
          <Link to="/book" className="bk-logo">타치 추억책</Link>
          <span className="bk-bar-sp" />
          <nav className="bkl-nav" aria-label="페이지 안내">
            <a href="#how" className="bkl-hide-sm">진행 방식</a>
            <a href="#pricing">가격</a>
            <a href="#faq" className="bkl-hide-sm">자주 묻는 질문</a>
            <Link to="/book/order?plan=classic" className="btn btn-primary">주문하기</Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="bkl-hero">
          <div className="bk-wrap bkl-hero-in">
            <div>
              <p className="bk-kicker">칠순 · 팔순 · 어버이날 선물</p>
              <h1>부모님이 살아온 이야기를,<br />한 권의 책으로 선물하세요</h1>
              <p className="bk-lead">타치가 6주 동안 부모님께 하나씩 여쭤보고, 가족이 함께 읽고 고쳐서 한 권의 책으로 만들어요. 부모님은 전화기에 대고 말씀만 하시면 돼요.</p>
              <div className="bkl-cta">
                <Link to="/book/order?plan=classic" className="btn btn-primary bk-btn-lg">추억책 주문하기</Link>
                <a href="#sample" className="btn bk-btn-lg">샘플 페이지 보기</a>
              </div>
              <p className="bkl-price-note">디지털 {formatKrw(BOOK_PLANS[0].priceKrw)}부터 · 하드커버 포함 {formatKrw(BOOK_PLANS[1].priceKrw)}</p>
            </div>
            <div className="bkl-cover-wrap" aria-hidden="true">
              <div className="bkl-cover">
                <span className="bkl-cover-tag">예시</span>
                <small>팔순을 기념하며</small>
                <strong>김순자의<br />여든 해</strong>
                <span>김순자 이야기</span>
                <em>2027년 3월</em>
              </div>
            </div>
          </div>
        </section>

        <section id="how" className="bk-section bkl-alt">
          <div className="bk-wrap">
            <div className="bkl-head">
              <p className="bk-kicker">진행 방식</p>
              <h2>세 단계면 책 한 권이 돼요</h2>
            </div>
            <ol className="bkl-steps">
              <li>
                <h3>주문하고 링크 받기</h3>
                <p>주문하면 우리 가족만 들어오는 ‘추억책 방’ 링크가 생겨요. 형제자매도 초대해서 함께 준비해요.</p>
              </li>
              <li>
                <h3>부모님은 말로 대답</h3>
                <p>정해진 요일마다 타치가 질문을 하나씩 드려요. 전화기 하나면 충분하고, 글씨는 크게, 마이크를 누르고 말씀하시면 돼요. 어려워하시면 가족이 옆에서 ‘함께 인터뷰’로 도와드려요.</p>
              </li>
              <li>
                <h3>가족이 읽고 고친 뒤 책으로</h3>
                <p>이야기는 부모님 말투 그대로 글이 돼요. 가족이 읽고 고친 뒤 확정하면 하드커버로 만들어 집으로 보내 드려요.</p>
              </li>
            </ol>
          </div>
        </section>

        <section className="bk-section">
          <div className="bk-wrap">
            <div className="bkl-head">
              <p className="bk-kicker">책에 담기는 것</p>
              <h2>고향에서 손주에게 남기는 말까지, 여덟 갈래 이야기</h2>
              <p className="bk-lead">질문은 장마다 고르게 드려서, 한쪽으로 치우치지 않은 한 사람의 일생이 담겨요.</p>
            </div>
            <ol className="bkl-chapters">
              {CHAPTERS.map((c, i) => (
                <li key={c.key}>
                  <span className="n">{NUM_KO[i]}</span>
                  <span><b>{c.title}</b><span className="s">{c.subtitle}</span></span>
                </li>
              ))}
            </ol>
            <div className="bkl-appendix" aria-label="책 끝에 들어가는 것">
              <span className="bk-pill">살아온 해들 연표</span>
              <span className="bk-pill">이 책에 나오는 사람들</span>
              <span className="bk-pill">가족이 드리는 편지</span>
              <span className="bk-pill">옛 사진과 설명</span>
            </div>
          </div>
        </section>

        <section className="bk-section bkl-alt">
          <div className="bk-wrap">
            <div className="bkl-head">
              <p className="bk-kicker">가족이 함께 만들어요</p>
              <h2>멀리 사는 형제도, 손주도 한 권에 참여해요</h2>
            </div>
            <div className="bkl-family">
              <div className="bk-card">
                <MessageCircleQuestion size={22} aria-hidden="true" />
                <h3>궁금했던 걸 질문으로</h3>
                <p>남긴 질문은 다음 인터뷰에서 타치가 여쭤봐요. 책에는 질문한 사람 이름이 함께 실려요.</p>
                <span className="bkl-bubble">“엄마, 아빠를 처음 만났을 때 어땠어요?”</span>
              </div>
              <div className="bk-card">
                <Camera size={22} aria-hidden="true" />
                <h3>앨범 속 옛 사진</h3>
                <p>사진을 찍어 올리면 그 사진에 얽힌 이야기를 부모님께 여쭤보고, 책에 사진과 함께 실어요.</p>
              </div>
              <div className="bk-card">
                <PenLine size={22} aria-hidden="true" />
                <h3>책 끝에 실리는 편지</h3>
                <p>가족 한 사람 한 사람이 쓴 편지가 ‘가족이 드리는 편지’에 모여요.</p>
              </div>
              <div className="bk-card">
                <Heart size={22} aria-hidden="true" />
                <h3>새 이야기에 하트와 한마디</h3>
                <p>이야기가 도착하면 알려 드려요. 읽고 남긴 마음은 부모님께도 전해져요.</p>
              </div>
            </div>
          </div>
        </section>

        <section id="sample" className="bk-section">
          <div className="bk-wrap">
            <div className="bkl-head">
              <p className="bk-kicker">샘플 페이지</p>
              <h2>이런 모습으로 책이 돼요</h2>
            </div>
            <p className="bkl-sample-label"><BookOpen size={16} aria-hidden="true" /> 샘플 페이지 (예시) — 실제 책은 부모님의 이야기로 채워져요</p>
            <div className="bkl-spread" role="img" aria-label="예시 책 펼침면: 넷째 이야기 '함께 걸은 길'의 첫 장과 이야기 '중매로 만난 그 사람'">
              <div className="bkl-pg bkl-pg-open">
                <p>넷째 이야기</p>
                <h3>함께 걸은 길</h3>
                <p className="sub">사랑과 결혼</p>
                <span className="pn">58</span>
              </div>
              <div className="bkl-pg">
                <h4>중매로 만난 그 사람</h4>
                <p className="meta">1969년 · 경주</p>
                <p className="asked">딸 민지의 질문 — 엄마, 아빠를 처음 만났을 때 어땠어요?</p>
                <div className="body">
                  <p>스물셋 봄에 중매로 만났지. 경주 외갓집 마당에서 처음 봤는데, 키가 훤칠하고 말수가 적었어.</p>
                  <p>부끄러워서 얼굴도 제대로 못 쳐다봤어. 그래도 그 사람이 수줍게 웃던 얼굴은 아직도 생생해.</p>
                </div>
                <blockquote>“그래도 마음이 참 설렜어.”</blockquote>
                <span className="pn">59</span>
              </div>
            </div>
            <p className="bkl-sample-note">A5 하드커버 · 약 100쪽 · 이야기마다 사진과 인상 깊은 한 문장을 함께 실어요. 부모님 입말을 그대로 살리거나, 단정한 글말로 바꿀 수 있어요.</p>
          </div>
        </section>

        <DeadlineCalculator />

        <section id="pricing" ref={pricingRef} className="bk-section">
          <div className="bk-wrap">
            <div className="bkl-head">
              <p className="bk-kicker">가격</p>
              <h2>한 번 결제로 책 완성까지</h2>
              <p className="bk-lead">인터뷰, 글 정리, 편집, 인쇄, 배송까지 모두 포함이에요.</p>
            </div>
            <div className="bkl-plans">
              {BOOK_PLANS.map(p => (
                <div key={p.key} className={`bkl-plan-card${p.recommended ? ' rec' : ''}`}>
                  {p.recommended && <span className="bk-pill on bkl-rec">추천</span>}
                  <h3>{p.name}</h3>
                  <p className="price">{formatKrw(p.priceKrw)}</p>
                  <p className="bk-muted bk-small">{p.blurb}</p>
                  <ul>
                    {p.features.map(f => <li key={f}><Check size={16} aria-hidden="true" />{f}</li>)}
                  </ul>
                  <Link to={`/book/order?plan=${p.key}`} className={`btn ${p.recommended ? 'btn-primary' : ''} bk-btn-lg bk-btn-block`} aria-label={`${p.name} 주문하기`}>이걸로 주문하기</Link>
                </div>
              ))}
            </div>
            <div className="bkl-price-foot">
              <span>책을 더 받고 싶으면 한 권에 {formatKrw(EXTRA_COPY_KRW)}이에요.</span>
              <span>추천 코드가 있으면 {formatKrw(REFERRAL_DISCOUNT_KRW)} 할인돼요. 받은 책이 마음에 드시면, 내 코드를 알려 준 분과 나 모두 {formatKrw(REFERRAL_DISCOUNT_KRW)}씩 혜택을 받아요.</span>
            </div>
          </div>
        </section>

        <section className="bk-section bkl-alt">
          <div className="bk-wrap">
            <div className="bkl-head">
              <p className="bk-kicker">부모님 이야기를 지키는 약속</p>
              <h2>책에 실을지는 부모님이 정하세요</h2>
            </div>
            <ul className="bkl-promises">
              <li>
                <Lock size={22} aria-hidden="true" />
                <h3>“이건 빼 줘”는 끝까지 지켜요</h3>
                <p>부모님이 빼 달라고 하신 이야기는 책에서 빠지고, 가족도 운영자도 내용을 볼 수 없어요. 다시 넣는 것도 부모님만 할 수 있어요.</p>
              </li>
              <li>
                <ShieldCheck size={22} aria-hidden="true" />
                <h3>AI를 쓰는 곳을 숨기지 않아요</h3>
                <p>말씀을 글로 정리할 때 해외 AI 서비스(Anthropic, OpenAI 등)를 써요. 주문할 때 알려 드리고 동의를 받아요. 대답에 없던 연도나 이름이 들어가면 ‘확인 필요’로 표시해서 가족이 꼭 읽어 보게 해요.</p>
              </li>
              <li>
                <Trash2 size={22} aria-hidden="true" />
                <h3>요청하면 모두 지워요</h3>
                <p>링크는 우리 가족만 열 수 있어요. 책을 받은 뒤 요청하시면 사진과 인터뷰 기록을 모두 지워 드려요.</p>
              </li>
            </ul>
          </div>
        </section>

        <section id="faq" className="bk-section">
          <div className="bk-wrap bk-narrow">
            <div className="bkl-head">
              <p className="bk-kicker">자주 묻는 질문</p>
              <h2>궁금한 점이 있으세요?</h2>
            </div>
            <div className="bkl-faq">
              <details>
                <summary>부모님이 스마트폰을 잘 못 쓰시는데 괜찮을까요?</summary>
                <p>카카오톡으로 받은 링크 하나만 누르시면 돼요. 글씨가 크고, 마이크 버튼을 누르고 말씀하시면 글로 바뀌어요. 그래도 어려우시면 전화하거나 찾아뵐 때 가족이 ‘함께 인터뷰’로 대신 받아 적을 수 있어요. 질문은 타치가 화면에 띄워 드려요.</p>
              </details>
              <details>
                <summary>사투리나 부모님 말투도 살릴 수 있나요?</summary>
                <p>기본은 부모님 입말 그대로예요. “~했지”, “~했어” 같은 말끝과 사투리를 살려요. 원하시면 단정한 글말로 바꿀 수도 있어요.</p>
              </details>
              <details>
                <summary>얼마나 걸리나요?</summary>
                <p>인터뷰 6주(가족 추억책은 8주), 가족 검토 5일, 인쇄와 배송 약 10일이에요. 기념일 날짜를 알려 주시면 그날에 맞춰 일정을 거꾸로 짜 드려요. 위의 날짜 계산기로 미리 확인해 보세요.</p>
              </details>
              <details>
                <summary>환불은 어떻게 되나요?</summary>
                <p>인터뷰를 시작하기 전에는 전액 환불해 드려요. 인터뷰를 시작한 뒤에는 진행된 만큼을 빼고 돌려드리고, 인쇄에 들어간 뒤에는 환불이 어려워요.</p>
              </details>
              <details>
                <summary>책을 더 받고 싶으면요?</summary>
                <p>한 권에 {formatKrw(EXTRA_COPY_KRW)}으로 추가할 수 있어요. 주문할 때 고르시거나, 원고를 확정하기 전까지 말씀해 주세요. 형제자매가 한 권씩 나눠 가지려면 ‘가족 추억책’이 좋아요.</p>
              </details>
              <details>
                <summary>부모님이 안 하시려고 하면요?</summary>
                <p>처음엔 쑥스러워하시는 분이 많아요. 명절이나 찾아뵐 때 ‘함께 인터뷰’로 한두 이야기를 같이 해 보세요. 한 번 이야기가 책 한 쪽이 되는 걸 보시면 대부분 즐거워하세요. 질문이 어려우면 ‘다른 질문’으로 넘길 수 있어요.</p>
              </details>
            </div>
          </div>
        </section>

        <LeadForm />
      </main>

      <footer className="bkl-foot">
        <div className="bk-wrap">
          <p><b>타치 추억책</b> · 부모님의 이야기를 한 권의 책으로</p>
          <p>(사업자 정보 입력 예정) 상호 · 대표자 · 사업자등록번호 · 통신판매업 신고번호 · 주소 · 고객센터</p>
          <p><Link to="/book/order" className="bk-link">주문하기</Link> · <a href="#faq" className="bk-link">자주 묻는 질문</a></p>
        </div>
      </footer>
    </div>
  );
}

function DeadlineCalculator() {
  const [date, setDate] = useState('');
  const [plan, setPlan] = useState<PlanKey>('classic');
  const today = kstDate(new Date());
  const copies = BOOK_PLANS.find(p => p.key === plan)!.copies;
  const est = useMemo(() => (date && date > today ? estimateTimeline(plan, copies, date) : undefined), [date, plan, copies, today]);
  return (
    <section className="bk-section bkl-alt" aria-labelledby="calc-h">
      <div className="bk-wrap">
        <div className="bkl-head">
          <p className="bk-kicker">날짜 계산기</p>
          <h2 id="calc-h">기념일에 맞추려면 언제까지 주문해야 할까요?</h2>
        </div>
        <div className="bkl-calc">
          <div className="bk-card">
            <div className="bk-field">
              <label className="bk-label" htmlFor="calc-date">기념일 (팔순 잔치, 생신, 어버이날 등)</label>
              <input id="calc-date" className="input" type="date" min={addDays(today, 1)} max={addDays(today, 730)} value={date} onChange={e => setDate(e.target.value)} />
            </div>
            <div className="bk-field">
              <span className="bk-label" id="calc-plan">상품</span>
              <div className="bk-seg" role="group" aria-labelledby="calc-plan">
                {BOOK_PLANS.map(p => <button key={p.key} type="button" aria-pressed={plan === p.key} onClick={() => setPlan(p.key)}>{p.name}</button>)}
              </div>
            </div>
          </div>
          <div className="bk-card" aria-live="polite">
            {!est ? (
              <p className="bk-muted">기념일을 고르면 주문 마감일과 진행 일정을 보여 드려요.</p>
            ) : (
              <>
                {est.relaxedBy && est.relaxedBy >= today ? (
                  <p className="bkl-advice">여유 있게 하려면 <b>{short(est.relaxedBy)}</b>까지, 늦어도 <b>{short(est.latestBy)}</b>까지 주문하세요.</p>
                ) : est.latestBy && est.latestBy >= today ? (
                  <p className="bkl-advice">조금 빠듯해요. <b>{short(est.latestBy)}</b>까지는 꼭 주문하세요. 인터뷰 기간이 짧아져요.</p>
                ) : (
                  <p className="bkl-advice">일정이 촉박해요. 이야기 수를 줄이거나, 디지털 책을 먼저 받고 인쇄본은 나중에 받는 방법을 권해요.</p>
                )}
                <ol className="bkl-timeline">
                  <li><span>오늘 주문하면 인터뷰 시작</span><b>{short(est.today)}</b></li>
                  <li><span>인터뷰 마무리</span><b>{short(est.interviewEnd)}</b></li>
                  <li><span>가족 검토·확정</span><b>{short(est.approveBy)}</b></li>
                  <li><span>{copies > 0 ? '책 도착 (예상)' : 'PDF·웹북 전달 (예상)'}</span><b>{short(est.deliverBy)}</b></li>
                </ol>
                {est.late && <p className="bk-err" style={{ marginTop: 12 }}>지금 주문하면 기념일보다 늦게 도착할 수 있어요.</p>}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function LeadForm() {
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [occasion, setOccasion] = useState('');
  const [occasionDate, setOccasionDate] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle');
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!name.trim() || !contact.trim()) { setErr('이름과 연락처를 적어 주세요.'); return; }
    setState('sending');
    try {
      await api('/leads', { body: { name, contact, occasion: occasion || undefined, occasionDate: occasionDate || undefined, anonId: anonId() } });
      setState('done');
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : '보내지 못했어요. 잠시 후 다시 시도해 주세요.');
      setState('idle');
    }
  };
  return (
    <section className="bk-section bkl-alt" aria-labelledby="lead-h">
      <div className="bk-wrap bk-narrow">
        <div className="bk-card">
          {state === 'done' ? (
            <div role="status">
              <h2 id="lead-h">고마워요, {name}님</h2>
              <p className="bk-muted">진행 안내와 샘플 페이지를 곧 보내 드릴게요.</p>
            </div>
          ) : (
            <form onSubmit={submit} noValidate>
              <h2 id="lead-h">아직 고민 중이세요?</h2>
              <p className="bk-muted bk-small" style={{ marginBottom: 16 }}>안내와 샘플 페이지를 보내 드릴게요. 광고 메시지는 보내지 않아요.</p>
              <div className="bkl-lead-grid">
                <div className="bk-field">
                  <label className="bk-label" htmlFor="lead-name">이름</label>
                  <input id="lead-name" className="input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={20} />
                </div>
                <div className="bk-field">
                  <label className="bk-label" htmlFor="lead-contact">휴대폰 또는 이메일</label>
                  <input id="lead-contact" className="input" autoComplete="tel" value={contact} onChange={e => setContact(e.target.value)} maxLength={60} />
                </div>
                <div className="bk-field">
                  <label className="bk-label" htmlFor="lead-occ">어떤 날을 준비하세요? (선택)</label>
                  <select id="lead-occ" className="input" value={occasion} onChange={e => setOccasion(e.target.value)}>
                    <option value="">고르지 않음</option>
                    {OCCASIONS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                  </select>
                </div>
                <div className="bk-field">
                  <label className="bk-label" htmlFor="lead-date">날짜 (선택)</label>
                  <input id="lead-date" className="input" type="date" value={occasionDate} onChange={e => setOccasionDate(e.target.value)} />
                </div>
              </div>
              {err && <p className="bk-err" role="alert" style={{ marginTop: 12 }}>{err}</p>}
              <div className="bk-row" style={{ marginTop: 16 }}>
                <button type="submit" className="btn btn-primary bk-btn-lg" disabled={state === 'sending'}>
                  {state === 'sending' ? '보내는 중…' : '안내 받기'}
                </button>
                <span className="bk-hint">개인정보는 안내 목적으로만 쓰고, 요청하시면 바로 지워요.</span>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
