// Payments. Bootstrapping default is bank transfer (무통장입금) confirmed by the operator; Toss Payments card checkout
// is enabled when TOSS_CLIENT_KEY + TOSS_SECRET_KEY are set (결제창 → successUrl → server-side confirm with amount check).
import type { PublicConfig } from '../../shared/book';

export function bankFromEnv(): PublicConfig['bank'] | undefined {
  // TACHI_BOOK_BANK="농협은행|123-4567-8901-23|타치(홍길동)"
  const raw = process.env.TACHI_BOOK_BANK;
  if (!raw) return undefined;
  const [bankName, account, holder] = raw.split('|').map(s => s.trim());
  return bankName && account && holder ? { bankName, account, holder } : undefined;
}

export function tossFromEnv(): { clientKey: string; secretKey: string } | undefined {
  const clientKey = process.env.TOSS_CLIENT_KEY, secretKey = process.env.TOSS_SECRET_KEY;
  return clientKey && secretKey ? { clientKey, secretKey } : undefined;
}

export type TossConfirm =
  | { ok: true; method?: string; approvedAt?: string; totalAmount: number }
  | { ok: false; status: number; code?: string; message: string };

/** POST /v1/payments/confirm. The caller has already checked orderId ↔ order and amount ↔ stored quote. */
export async function confirmTossPayment(p: { paymentKey: string; orderId: string; amount: number }): Promise<TossConfirm> {
  const cfg = tossFromEnv();
  if (!cfg) return { ok: false, status: 503, message: 'card payments are not configured' };
  const base = (process.env.TOSS_API_BASE || 'https://api.tosspayments.com').replace(/\/$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${base}/v1/payments/confirm`, {
      method: 'POST', signal: ctrl.signal,
      headers: { Authorization: `Basic ${Buffer.from(`${cfg.secretKey}:`).toString('base64')}`, 'Content-Type': 'application/json', 'Idempotency-Key': p.orderId },
      body: JSON.stringify({ paymentKey: p.paymentKey, orderId: p.orderId, amount: p.amount }),
    });
    const body = (await res.json().catch(() => ({}))) as { code?: string; message?: string; totalAmount?: number; method?: string; approvedAt?: string; status?: string };
    if (!res.ok) return { ok: false, status: res.status, code: body.code, message: body.message ?? `toss ${res.status}` };
    if (typeof body.totalAmount === 'number' && body.totalAmount !== p.amount) return { ok: false, status: 409, message: 'amount mismatch in confirm response' };
    return { ok: true, method: body.method, approvedAt: body.approvedAt, totalAmount: body.totalAmount ?? p.amount };
  } catch (e) {
    return { ok: false, status: 502, message: e instanceof Error ? e.message : String(e) };
  } finally { clearTimeout(timer); }
}

/** Promo codes from env: TACHI_BOOK_PROMOS="FOUNDING:50000:30,FRIENDS:20000:100" (code:discount:limit). */
export function promosFromEnv(): Map<string, { discountKrw: number; limit: number }> {
  const out = new Map<string, { discountKrw: number; limit: number }>();
  for (const part of (process.env.TACHI_BOOK_PROMOS ?? '').split(',')) {
    const [code, d, l] = part.split(':').map(s => s.trim());
    if (code && Number(d) > 0) out.set(code.toUpperCase(), { discountKrw: Number(d), limit: Number(l) > 0 ? Number(l) : Infinity });
  }
  return out;
}
