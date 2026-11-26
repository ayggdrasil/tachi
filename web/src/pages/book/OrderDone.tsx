// /book/order/done — after ordering: bank-transfer instructions (?order=), Toss card confirm (?pg=toss&paymentKey&orderId&amount)
// or a failed card payment (?pg=fail). The most important thing on this page is the organizer's own link.
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CircleCheck, Copy } from 'lucide-react';
import { formatKrw, type OrderResult } from '../../../../shared/book';
import { api, ApiError, copyText } from './api';
import './book.css';
import './landing.css';

function readOrder(orderId?: string | null): OrderResult | undefined {
  try {
    const raw = (orderId && sessionStorage.getItem(`tachi.book.order.${orderId}`)) || sessionStorage.getItem('tachi.book.lastOrder');
    const o = raw ? (JSON.parse(raw) as OrderResult) : undefined;
    return o && (!orderId || o.payment.orderId === orderId) ? o : undefined;
  } catch { return undefined; }
}

function useToast(): [string, (t: string) => void] {
  const [toast, setToast] = useState('');
  const timer = useRef<number>(undefined);
  const show = (t: string) => { setToast(t); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setToast(''), 2200); };
  return [toast, show];
}

function CopyButton({ text, label, onCopied }: { text: string; label: string; onCopied: (ok: boolean) => void }) {
  return (
    <button type="button" className="btn bkl-copy" onClick={async () => onCopied(await copyText(text))} aria-label={`${label} 복사`}>
      <Copy size={14} aria-hidden="true" />복사
    </button>
  );
}

export default function OrderDone() {
  const [params] = useSearchParams();
  const [toast, showToast] = useToast();
  const pg = params.get('pg');
  const copied = (ok: boolean) => showToast(ok ? '복사했어요' : '복사하지 못했어요. 길게 눌러 직접 복사해 주세요.');

  useEffect(() => { document.title = '주문 완료 — 타치 추억책'; }, []);

  return (
    <div className="bk bkl">
      <header className="bk-bar">
        <div className="bk-wrap bk-bar-in">
          <Link to="/book" className="bk-logo">타치 추억책</Link>
        </div>
      </header>
      <main className="bk-wrap bk-narrow bkl-done">
        {pg === 'toss' ? <TossConfirm params={params} onCopied={copied} />
          : pg === 'fail' ? <PayFailed params={params} />
            : <BankDone orderId={params.get('order')} onCopied={copied} />}
      </main>
      {toast && <div className="bk-toast" role="status">{toast}</div>}
    </div>
  );
}

function LinkCard({ link, onCopied }: { link?: string; onCopied: (ok: boolean) => void }) {
  if (!link) {
    return (
      <section className="bk-card" aria-labelledby="link-h">
        <h2 id="link-h">내 추억책 방 링크</h2>
        <p className="bk-muted">이 화면에서 링크를 찾지 못했어요. 주문하실 때 적은 휴대폰으로 링크를 보내 드렸어요. 받지 못하셨다면 그 메시지에 답장 주세요.</p>
      </section>
    );
  }
  return (
    <section className="bk-card" aria-labelledby="link-h">
      <h2 id="link-h">내 추억책 방 링크</h2>
      <p className="bk-small">이 링크가 주문하신 분의 열쇠예요. 잃어버리지 않게 <b>카카오톡 ‘나와의 채팅’</b>에 보내 두세요. 다른 사람에게는 보내지 마세요. 형제자매는 방 안에서 따로 초대할 수 있어요.</p>
      <p className="bkl-link-box">{link}</p>
      <div className="bk-row">
        <CopyButton text={link} label="내 추억책 방 링크" onCopied={onCopied} />
        <a href={link} className="btn btn-primary bk-btn-lg">추억책 방 열기</a>
      </div>
    </section>
  );
}

function NextSteps({ paid }: { paid: boolean }) {
  return (
    <section className="bk-card" aria-labelledby="next-h">
      <h2 id="next-h">이제 이렇게 진행돼요</h2>
      <ol className="bkl-next">
        <li><span>{paid ? <b>결제 확인 완료</b> : <><b>입금 확인</b> — 입금하시면 확인 후 문자로 알려 드려요. 보통 반나절 안에 확인돼요.</>}</span></li>
        <li><span><b>부모님 정보와 인터뷰 요일 정하기</b> — 추억책 방에서 3분이면 끝나요. 형제자매도 이때 초대하세요.</span></li>
        <li><span><b>부모님께 링크 전하기</b> — 부모님용 링크를 카카오톡으로 보내 드리면, 정해진 요일마다 타치가 질문을 드려요.</span></li>
      </ol>
    </section>
  );
}

function BankDone({ orderId, onCopied }: { orderId: string | null; onCopied: (ok: boolean) => void }) {
  const order = readOrder(orderId);
  if (!order) {
    return (
      <div className="bk-stack">
        <h1>주문이 접수됐어요</h1>
        <p className="bk-lead">이 기기에서는 주문 내용을 다시 불러올 수 없어요. 입금 안내와 ‘추억책 방’ 링크를 주문하실 때 적은 휴대폰으로 보내 드렸어요.</p>
        <p className="bk-small bk-muted">메시지를 받지 못하셨다면 <Link to="/book#faq" className="bk-link">자주 묻는 질문</Link>을 보시거나, 받은 안내 메시지에 답장 주세요.</p>
      </div>
    );
  }
  const p = order.payment;
  return (
    <div className="bk-stack">
      <div>
        <p className="bk-kicker">주문 번호 {order.code}</p>
        <h1>주문이 접수됐어요</h1>
        <p className="bk-lead">아래 계좌로 입금해 주시면 확인 후 바로 시작해요.</p>
      </div>
      <section className="bk-card" aria-labelledby="bank-h">
        <h2 id="bank-h">입금 안내</h2>
        {p.bank ? (
          <dl className="bkl-kv">
            <div><dt>은행</dt><dd>{p.bank.bankName}</dd><span /></div>
            <div><dt>계좌번호</dt><dd>{p.bank.account}</dd><CopyButton text={p.bank.account.replace(/[^\d]/g, '')} label="계좌번호" onCopied={onCopied} /></div>
            <div><dt>예금주</dt><dd>{p.bank.holder}</dd><span /></div>
            <div><dt>금액</dt><dd>{formatKrw(p.amount)}</dd><CopyButton text={String(p.amount)} label="금액" onCopied={onCopied} /></div>
            <div><dt>입금자명</dt><dd>{p.depositorName}</dd><CopyButton text={p.depositorName} label="입금자명" onCopied={onCopied} /></div>
          </dl>
        ) : (
          <dl className="bkl-kv">
            <div><dt>금액</dt><dd>{formatKrw(p.amount)}</dd><span /></div>
            <div><dt>입금자명</dt><dd>{p.depositorName}</dd><CopyButton text={p.depositorName} label="입금자명" onCopied={onCopied} /></div>
          </dl>
        )}
        <p className="bk-hint" style={{ marginTop: 10 }}>{p.bank ? '입금자명을 위와 같이 적어 주시면 더 빨리 확인돼요.' : '입금 계좌는 문자로 안내 드릴게요.'}</p>
      </section>
      <LinkCard link={order.organizerLink} onCopied={onCopied} />
      <NextSteps paid={false} />
    </div>
  );
}

function TossConfirm({ params, onCopied }: { params: URLSearchParams; onCopied: (ok: boolean) => void }) {
  const paymentKey = params.get('paymentKey') ?? '';
  const orderId = params.get('orderId') ?? '';
  const amount = Number(params.get('amount'));
  const [state, setState] = useState<{ s: 'confirming' | 'ok' | 'error'; link?: string; code?: string; error?: string }>({ s: 'confirming' });
  const started = useRef(false);

  const confirm = async () => {
    setState({ s: 'confirming' });
    try {
      const r = await api<{ code: string; organizerLink?: string }>('/payments/toss/confirm', { body: { paymentKey, orderId, amount } });
      setState({ s: 'ok', code: r.code, link: r.organizerLink ?? readOrder(orderId)?.organizerLink });
    } catch (x) {
      setState({ s: 'error', error: x instanceof ApiError ? x.message : '결제를 확인하지 못했어요.' });
    }
  };
  useEffect(() => {
    if (started.current) return; // StrictMode double effect; the server confirm is idempotent anyway
    started.current = true;
    if (!paymentKey || !orderId || !Number.isFinite(amount)) { setState({ s: 'error', error: '결제 정보가 빠져 있어요.' }); return; }
    void confirm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state.s === 'confirming') {
    return (
      <div className="bk-center" role="status" aria-live="polite">
        <div><div className="bkl-spin" aria-hidden="true" /><p>결제를 확인하고 있어요. 잠시만 기다려 주세요.</p></div>
      </div>
    );
  }
  if (state.s === 'error') {
    return (
      <div className="bk-stack" role="alert">
        <h1>결제를 확인하지 못했어요</h1>
        <p className="bk-lead">{state.error}</p>
        <p className="bk-small bk-muted">카드에서 돈이 빠져나갔는데 이 화면이 보이면, 다시 확인을 눌러 주세요. 두 번 결제되지 않아요.</p>
        <div className="bk-row">
          <button type="button" className="btn btn-primary bk-btn-lg" onClick={() => void confirm()}>다시 확인하기</button>
          <Link to="/book/order" className="btn bk-btn-lg">주문서로 돌아가기</Link>
        </div>
      </div>
    );
  }
  return (
    <div className="bk-stack">
      <div>
        <p className="bk-kicker">주문 번호 {state.code}</p>
        <h1><CircleCheck size={26} aria-hidden="true" style={{ verticalAlign: '-4px', marginRight: 6 }} />결제가 완료됐어요</h1>
        <p className="bk-lead">이제 추억책 방에서 부모님 정보와 인터뷰 요일을 정해 주세요.</p>
      </div>
      <LinkCard link={state.link} onCopied={onCopied} />
      <NextSteps paid />
    </div>
  );
}

function PayFailed({ params }: { params: URLSearchParams }) {
  const message = params.get('message');
  const code = params.get('code');
  const order = readOrder(params.get('order'));
  const cancelled = code === 'PAY_PROCESS_CANCELED' || code === 'USER_CANCEL';
  return (
    <div className="bk-stack" role="alert">
      <h1>{cancelled ? '결제를 취소하셨어요' : '결제가 끝나지 않았어요'}</h1>
      <p className="bk-lead">{cancelled ? '결제는 되지 않았어요. 언제든 다시 시도하실 수 있어요.' : message || '카드사에서 결제를 마치지 못했어요.'}</p>
      {order && (
        <p className="bk-small bk-muted">주문({order.code})은 접수돼 있어요. 계좌이체로 바꾸고 싶으면 운영팀에 알려 주세요.</p>
      )}
      <div className="bk-row">
        <Link to="/book/order" className="btn btn-primary bk-btn-lg">주문서로 돌아가기</Link>
        <Link to="/book" className="btn bk-btn-lg">처음으로</Link>
      </div>
    </div>
  );
}
