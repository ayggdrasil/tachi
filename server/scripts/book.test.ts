// Memory Book end-to-end: order → payment → onboarding → interviews (senior + assisted) → stories → review → approve →
// ship → complete → referral, plus the scheduler, Toss confirm, privacy and cross-project isolation.
//   npx tsx server/scripts/book.test.ts
import '../util/env';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../orchestrator/app';
import type { BookView, OpsMetrics, OpsProjectDetail, OpsProjectRow, OrderResult, OutboxItem, PublicConfig, BookSession, BookStory } from '../../shared/book';

let failures = 0;
const check = (ok: unknown, label: string) => { console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}`); if (!ok) failures++; };

const OPS = 'ops-test-key-123';
let nowMs = Date.parse('2026-12-01T01:00:00Z'); // Tue 10:00 KST
const DAY = 86400000;

// mock Toss Payments API
let tossCalls = 0;
const toss = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    tossCalls++;
    const okAuth = req.headers.authorization === `Basic ${Buffer.from('test_sk_123:').toString('base64')}`;
    const j = JSON.parse(body || '{}');
    if (!okAuth || req.url !== '/v1/payments/confirm') { res.writeHead(401); res.end(JSON.stringify({ code: 'UNAUTHORIZED', message: 'bad key' })); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'DONE', totalAmount: j.amount, method: '카드', approvedAt: new Date().toISOString() }));
  });
});

async function main() {
  await new Promise<void>(r => toss.listen(0, '127.0.0.1', () => r()));
  process.env.TOSS_API_BASE = `http://127.0.0.1:${(toss.address() as { port: number }).port}`;
  process.env.TOSS_CLIENT_KEY = 'test_ck_123';
  process.env.TOSS_SECRET_KEY = 'test_sk_123';
  process.env.TACHI_BOOK_BANK = '농협은행|301-0000-0000-00|타치';
  delete process.env.TACHI_PUBLIC_URL;

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-book-'));
  const { listen, close, book } = await createApp({ port: 0, dataDir, paceMs: 20, quiet: true, book: { llm: null, opsKey: OPS, tickMs: 0, now: () => new Date(nowMs) } });
  const base = `http://localhost:${await listen(0)}`;

  type Res<T> = { status: number; body: T; headers: Headers };
  async function call<T = unknown>(method: string, url: string, body?: unknown, h: Record<string, string> = {}): Promise<Res<T>> {
    const res = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...h }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, body: parsed as T, headers: res.headers };
  }
  const as = (token: string) => ({ authorization: `Bearer ${token}` });
  const opsH = { 'x-ops-key': OPS };
  const tokenOf = (link: string) => link.split('/').pop()!;
  const outbox = async (pid: string) => (await call<OpsProjectDetail>('GET', `/api/book/ops/projects/${pid}`, undefined, opsH)).body.outbox;

  // ── public config & order ──
  const cfg = await call<PublicConfig>('GET', '/api/book/config');
  check(cfg.status === 200 && cfg.body.plans.length === 3 && cfg.body.bank?.bankName === '농협은행' && cfg.body.toss?.clientKey === 'test_ck_123', 'config: plans, bank, toss client key (never the secret)');
  check(!JSON.stringify(cfg.body).includes('test_sk_123'), 'config never exposes the Toss secret key');
  check((await call('POST', '/api/book/track', { type: 'landing_view', anonId: 'anon-1' })).status === 204, 'track landing view');
  await call('POST', '/api/book/track', { type: 'order_started', anonId: 'anon-1' });

  const order = {
    organizer: { name: '김지은', phone: '010-1234-5678', email: 'jieun@example.com', relation: '딸' },
    senior: { name: '김순자', callName: '어머니', birthYear: 1947 },
    occasion: 'palsun', occasionDate: '2027-03-20', plan: 'classic', extraCopies: 1, paymentMethod: 'bank',
    consent: { privacy: true, terms: true, overseas: true }, anonId: 'anon-1',
  };
  const noConsent = await call<{ error: string }>('POST', '/api/book/orders', { ...order, consent: { privacy: true, terms: true, overseas: false } });
  check(noConsent.status === 400 && /동의/.test(noConsent.body.error), 'order refused without all required consents');
  const badPhone = await call('POST', '/api/book/orders', { ...order, organizer: { ...order.organizer, phone: '123' } });
  check(badPhone.status === 400, 'order refused with a bad phone number');
  const o1 = await call<OrderResult>('POST', '/api/book/orders', order);
  check(o1.status === 200 && o1.body.quote.totalKrw === 249_000 + 39_000 && o1.body.quote.copies === 2, `order created: 소장 + 1 extra copy = ${o1.body.quote?.totalKrw}`);
  check(o1.body.payment.bank?.account === '301-0000-0000-00' && o1.body.payment.depositorName.startsWith('김지은'), 'bank transfer instructions with depositor name');
  check(!!o1.body.schedule && o1.body.schedule.deliverBy < '2027-03-20', `schedule planned backwards from the occasion (deliver by ${o1.body.schedule?.deliverBy})`);
  const pid = o1.body.projectId;
  const orgT = tokenOf(o1.body.organizerLink);

  let v = (await call<BookView>('GET', '/api/book/me', undefined, as(orgT))).body;
  check(v.project.stage === 'awaiting_payment' && v.me.role === 'organizer', 'organizer link opens the project (awaiting payment)');
  check(v.questions.length === 39 && v.questions.every(q => q.source === 'plan'), 'question bank seeded (39 plan questions)');
  const seniorMemberId = v.members.find(m => m.role === 'senior')!.id;
  check(!!v.links?.[seniorMemberId]?.includes('/s/'), 'organizer can copy the senior link');
  check((await call('POST', '/api/book/me/onboarding', {}, as(orgT))).status === 409, 'cannot start before payment');
  check((await call('GET', '/api/book/me', undefined, as('x'.repeat(24)))).status === 401, 'unknown token → 401');

  // ── operator: payment ──
  check((await call('GET', '/api/book/ops/projects')).status === 401, 'ops API requires the ops key');
  const rows = (await call<OpsProjectRow[]>('GET', '/api/book/ops/projects', undefined, opsH)).body;
  check(rows.length === 1 && rows[0].code === o1.body.code && rows[0].paymentStatus === 'pending', 'ops list shows the new order');
  let ob = await outbox(pid);
  check(ob.some(x => x.template === 'order_received' && x.text.includes('301-0000-0000-00')) && ob.some(x => x.template === 'ops_alert'), 'outbox: deposit instructions + ops alert queued (manual channel)');
  const paid = await call<OpsProjectDetail>('POST', `/api/book/ops/projects/${pid}/paid`, { depositorName: '김지은' }, opsH);
  check(paid.status === 200 && paid.body.project.stage === 'onboarding' && paid.body.project.payment.status === 'paid', 'operator confirms the deposit → onboarding');
  check(paid.body.outbox.some(x => x.template === 'payment_confirmed' && x.link?.includes('/b/')), 'payment confirmation carries the organizer link');

  // ── onboarding ──
  const upd = await call<BookView>('PATCH', '/api/book/me/project', { senior: { hometown: '경주', birthYear: 1947 }, cadence: { days: [2, 5], hour: 10 }, title: '김순자의 여든 해', voice: 'spoken' }, as(orgT));
  check(upd.status === 200 && upd.body.project.senior.hometown === '경주' && upd.body.project.cadence.days.join() === '2,5', 'organizer sets profile and cadence');
  check((await call('PATCH', '/api/book/me/project', { cadence: { days: [], hour: 10 } }, as(orgT))).status === 400, 'cadence needs at least one day');
  const inv = await call<{ link: string; member: { id: string } }>('POST', '/api/book/me/members', { name: '김민지', relation: '딸', phone: '010-2222-3333' }, as(orgT));
  check(inv.status === 200 && inv.body.link.includes('/b/'), 'organizer invites a sibling');
  const famT = tokenOf(inv.body.link);
  const fv = (await call<BookView>('GET', '/api/book/me', undefined, as(famT))).body;
  check(fv.me.role === 'family' && !fv.links && !fv.members.find(m => m.role === 'organizer')?.phone && !fv.project.shipping, 'family view hides contacts, links and payment details');
  check((await call('PATCH', '/api/book/me/project', { title: 'x' }, as(famT))).status === 403, 'family cannot change project settings');
  const famQ = await call<BookView>('POST', '/api/book/me/questions', { text: '엄마, 아빠를 처음 만났을 때 어땠어요?' }, as(famT));
  check(famQ.status === 200 && famQ.body.questions.some(q => q.source === 'family' && q.chapter === 'love'), 'family question added and filed under 사랑과 결혼');

  const photoFile = path.join(process.cwd(), 'demo', 'photos', 'wedding-1976.jpg');
  const form = new FormData();
  form.append('photo', new Blob([fs.readFileSync(photoFile)], { type: 'image/jpeg' }), 'wedding.jpg');
  const up = await fetch(`${base}/api/book/me/upload`, { method: 'POST', headers: as(famT), body: form });
  const upBody = await up.json() as { url: string };
  check(up.status === 200 && /^\/book-uploads\/[\w-]+\.jpg$/.test(upBody.url), 'photo upload → capability URL');
  check((await fetch(base + upBody.url)).headers.get('cache-control')?.includes('no-store'), 'uploaded photos are served no-store');
  const ph = await call<{ photo: { id: string }; question: { source: string } }>('POST', '/api/book/me/photos', { url: upBody.url, caption: '1976년 결혼식', year: 1976, askAbout: true }, as(famT));
  check(ph.status === 200 && ph.body.question?.source === 'photo', 'photo with "ask about this" becomes a photo question');
  check((await call('POST', '/api/book/me/photos', { url: '/book-uploads/../../etc/passwd' }, as(famT))).status === 400, 'photo URL must be an uploaded file');

  const ob1 = await call<BookView>('POST', '/api/book/me/onboarding', {}, as(orgT));
  check(ob1.status === 200 && ob1.body.project.stage === 'interviewing' && !!ob1.body.project.schedule, 'onboarding complete → interviewing');
  ob = await outbox(pid);
  const invite = ob.find(x => x.template === 'senior_invite');
  check(!!invite && invite.to.via === '어머니께 전달' && invite.link?.includes('/s/'), 'senior invite goes through the organizer (no phone) with the senior link');
  const senT = tokenOf(invite!.link!);

  // ── senior interview ──
  let sv = (await call<BookView>('GET', '/api/book/me', undefined, as(senT))).body;
  check(sv.me.role === 'senior' && sv.letters.length === 0 && sv.questions.length <= 1 && !sv.project.payment.depositorName && !sv.members.some(m => m.phone), 'senior view: next question only, no contacts or payment');
  check(sv.nextQuestion?.source === 'family', 'family question is asked first');
  check((await call('POST', '/api/book/me/sessions', {}, as(senT))).status === 428, 'senior must consent before the first session');
  await call('POST', '/api/book/me/consent', {}, as(senT));
  let st = await call<{ session: BookSession }>('POST', '/api/book/me/sessions', {}, as(senT));
  check(st.status === 200 && st.body.session.turns[0].text.includes('민지가') && st.body.session.turns[0].text.includes('처음 만났을 때'), `opening names the asker: "${st.body.session.turns[0]?.text.slice(0, 70)}…"`);
  let sid = st.body.session.id;
  const answers = [
    '스물셋에 중매로 만났지. 1969년 봄이었어.',
    '경주 외갓집 마당에서 처음 봤는데, 키가 훤칠하고 말수가 적었어.',
    '부끄러워서 얼굴도 제대로 못 쳐다봤지. 그래도 마음이 참 설렜어.',
    '그 사람이 수줍게 웃던 얼굴이 아직도 생생해.',
  ];
  let story: BookStory | undefined;
  for (const a of answers) {
    const r = await call<{ session: BookSession; story?: BookStory }>('POST', `/api/book/me/sessions/${sid}/answer`, { text: a, via: 'voice' }, as(senT));
    if (r.status !== 200) { check(false, `answer failed ${r.status} ${JSON.stringify(r.body)}`); break; }
    if (r.body.story) { story = r.body.story; break; }
    check(/[?？]/.test(r.body.session.turns.at(-1)!.text), `follow-up asks one question: "${r.body.session.turns.at(-1)!.text}"`);
  }
  check(!!story, 'interview ends with a story');
  check(story?.chapter === 'love' && story.body.includes('중매') && story.year === 1969, `story keeps her words, chapter and year (${story?.title} · ${story?.year})`);
  check(story?.people.includes('그 사람') === false && story?.place === '경주', `story place parsed: ${story?.place}`);
  ob = await outbox(pid);
  check(ob.some(x => x.template === 'question_answered' && x.to.name === '김민지'), 'asker is told her question was answered');
  check(ob.some(x => x.template === 'new_story' && x.to.name === '김지은'), 'organizer is told a new story arrived');

  // photo question → skip it → next plan question, finish early
  st = await call<{ session: BookSession }>('POST', '/api/book/me/sessions', {}, as(senT));
  check(st.body.session.turns[0].text.includes('사진'), 'second session: the photo question');
  const skipped = await call<{ session: BookSession; skipped: boolean }>('POST', `/api/book/me/sessions/${st.body.session.id}/answer`, { text: '다른 질문 주세요' }, as(senT));
  check(skipped.status === 200 && skipped.body.skipped && skipped.body.session.id !== st.body.session.id, '"다른 질문 주세요" skips to a new question');
  sid = skipped.body.session.id;
  await call('POST', `/api/book/me/sessions/${sid}/answer`, { text: '우리 집은 초가집이었고 앞에 큰 감나무가 있었어. 가을이면 감 따 먹느라 바빴지.', via: 'voice' }, as(senT));
  const fin = await call<{ story: BookStory }>('POST', `/api/book/me/sessions/${sid}/finish`, {}, as(senT));
  check(fin.status === 200 && fin.body.story?.body.includes('감나무'), '"이야기 마치기" writes the story right away');
  const story2 = fin.body.story;

  // senior hides a story → family never sees its text
  await call('PATCH', `/api/book/me/stories/${story2.id}`, { hidden: true }, as(senT));
  const fvh = (await call<BookView>('GET', '/api/book/me', undefined, as(famT))).body;
  const hiddenForFam = fvh.stories.find(x => x.id === story2.id)!;
  check(hiddenForFam.hidden && hiddenForFam.body === '' && !JSON.stringify(fvh).includes('감나무'), 'a story the senior hid: family sees only that it was set aside');
  check((await call('PATCH', `/api/book/me/stories/${story2.id}`, { hidden: false }, as(orgT))).status === 403, 'organizer cannot un-hide what the senior hid');
  check((await call('PATCH', `/api/book/me/stories/${story2.id}`, { title: '바꿈' }, as(senT))).status === 403, 'senior can only hide/unhide, not edit text');
  const opsHidden = (await call<OpsProjectDetail>('GET', `/api/book/ops/projects/${pid}`, undefined, opsH)).body;
  check(!JSON.stringify(opsHidden.stories).includes('감나무'), 'senior-hidden text is hidden from the operator too');
  await call('PATCH', `/api/book/me/stories/${story2.id}`, { hidden: false }, as(senT));

  // assisted session by the organizer
  const as1 = await call<{ session: BookSession }>('POST', '/api/book/me/sessions', {}, as(orgT));
  check(as1.status === 200 && as1.body.session.assistedBy === v.me.id, 'organizer can run an assisted session (함께 인터뷰)');
  await call('POST', `/api/book/me/sessions/${as1.body.session.id}/answer`, { text: '첫 월급 타서 어머니 내복을 사 드렸지. 1966년 겨울이었어. 그때 참 뿌듯했어.' }, as(orgT));
  const asFin = await call<{ story: BookStory; session: BookSession }>('POST', `/api/book/me/sessions/${as1.body.session.id}/finish`, {}, as(orgT));
  check(asFin.body.session.turns.some(t => t.via === 'assisted') && !!asFin.body.story, 'assisted answers are marked and become a story');

  // family engagement
  await call('POST', `/api/book/me/stories/${story!.id}/comments`, { text: '엄마 이 얘기 처음 들어요!' }, as(famT));
  await call('POST', `/api/book/me/stories/${story!.id}/heart`, {}, as(famT));
  const letter = await call<BookView>('PUT', '/api/book/me/letter', { text: '엄마, 팔순 축하드려요. 엄마 딸이라 행복해요.' }, as(famT));
  check(letter.body.letters.length === 1 && letter.body.stories.find(x => x.id === story!.id)!.comments.length === 1, 'family comments, hearts and writes a letter');
  const edit = await call<BookView>('PATCH', `/api/book/me/stories/${story!.id}`, { title: '중매로 만난 그 사람' }, as(orgT));
  check(edit.body.stories.find(x => x.id === story!.id)?.status === 'edited', 'organizer edits a story title');
  check((await call('PATCH', `/api/book/me/stories/${story!.id}`, { title: '해킹' }, as(famT))).status === 403, 'family cannot edit story text (comments only)');

  // ── isolation: a second family cannot touch the first ──
  const o2 = await call<OrderResult>('POST', '/api/book/orders', { ...order, organizer: { ...order.organizer, name: '박영호', phone: '010-9999-8888' }, senior: { name: '박말순', callName: '어머님' }, plan: 'digital', extraCopies: 0 });
  const org2 = tokenOf(o2.body.organizerLink);
  check((await call('PATCH', `/api/book/me/stories/${story!.id}`, { title: 'x' }, as(org2))).status === 404, 'another family cannot edit this story');
  check((await call('POST', `/api/book/me/members/${seniorMemberId}/link`, {}, as(org2))).status === 404, 'another family cannot rotate this family’s links');
  check((await call('POST', `/api/book/me/sessions/${sid}/answer`, { text: '안녕' }, as(org2))).status === 404, 'another family cannot answer this family’s session');
  check(!JSON.stringify((await call('GET', '/api/book/me', undefined, as(org2))).body).includes('김순자'), 'second view contains nothing of the first project');

  // ── scheduler ──
  nowMs = Date.parse('2026-12-04T01:30:00Z'); // Fri 10:30 KST, a cadence day
  const t1 = await call<{ reminders: number }>('POST', '/api/book/ops/tick', {}, opsH);
  const t2 = await call<{ reminders: number }>('POST', '/api/book/ops/tick', {}, opsH);
  check(t1.body.reminders === 1 && t2.body.reminders === 0, 'session reminder on a cadence day, deduplicated on re-run');
  ob = await outbox(pid);
  const rem = ob.find(x => x.template === 'session_reminder');
  check(!!rem && rem.text.includes('오늘의 질문') && rem.link?.includes('/s/'), 'reminder carries today’s question and the senior link');
  nowMs = Date.parse('2026-12-13T11:00:00Z'); // Sun 20:00 KST, 9 days without a session
  await call('POST', '/api/book/ops/tick', {}, opsH);
  ob = await outbox(pid);
  check(ob.some(x => x.template === 'session_nudge'), 'a quiet week nudges the organizer to do an assisted session');
  const mark = await call<OutboxItem>('POST', `/api/book/ops/outbox/${rem!.id}`, { status: 'sent' }, opsH);
  check(mark.body.status === 'sent' && !!mark.body.sentAt, 'operator marks a manual message as sent');

  // ── manuscript → review → approve ──
  check((await call('POST', '/api/book/me/compose', {}, as(famT))).status === 403, 'only the organizer composes the manuscript');
  const comp = await call<BookView>('POST', '/api/book/me/compose', {}, as(orgT));
  check(comp.status === 200 && comp.body.project.stage === 'review' && !!comp.body.project.composedAt, 'compose → review');
  ob = await outbox(pid);
  check(ob.filter(x => x.template === 'review_ready').length === 2, 'review-ready goes to organizer and sibling');
  const bh = await call<string>('GET', '/api/book/me/book.html', undefined, as(orgT));
  check(bh.status === 200 && bh.body.includes('김순자의 여든 해') && bh.body.includes('중매로 만난 그 사람') && bh.body.includes('가족이 드리는 편지') && bh.body.includes('함께 걸은 길'), 'book preview: title, edited story, chapter, letters');
  check(bh.headers.get('content-security-policy')?.includes("default-src 'none'"), 'book HTML is served with a no-script CSP');
  check(bh.body.includes('딸 김민지의 질문'), 'the asker is credited on the page');
  check((await call('GET', '/api/book/me/book.html', undefined, as(senT))).status === 403, 'senior link cannot open the book preview');
  check((await fetch(`${base}/api/book/me/book.html?t=${orgT}`)).status === 200, 'preview opens in a new tab with ?t=');
  check((await call('POST', '/api/book/me/approve', { confirm: true }, as(orgT))).status === 400, 'approval needs a shipping address for printed copies');
  await call('PATCH', '/api/book/me/project', { shipping: { name: '김지은', phone: '010-1234-5678', address: '서울시 마포구 월드컵로 1', postcode: '04001' }, dedication: '팔순을 맞으신 어머니께, 사랑을 담아.' }, as(orgT));
  check((await call('POST', '/api/book/me/approve', {}, as(orgT))).status === 400, 'approval needs an explicit confirm');
  const appr = await call<BookView>('POST', '/api/book/me/approve', { confirm: true }, as(orgT));
  check(appr.status === 200 && appr.body.project.stage === 'production', 'approve → production');
  check((await call('PATCH', `/api/book/me/stories/${story!.id}`, { title: '늦은 수정' }, as(orgT))).status === 409, 'no edits after approval');

  const pdfOk = (await call<OpsProjectDetail>('GET', `/api/book/ops/projects/${pid}`, undefined, opsH)).body.pdfAvailable;
  if (pdfOk && !process.env.TACHI_SKIP_PDF) {
    const pdf = await fetch(`${base}/api/book/ops/projects/${pid}/book.pdf?key=${OPS}`);
    const buf = Buffer.from(await pdf.arrayBuffer());
    check(pdf.status === 200 && buf.subarray(0, 4).toString() === '%PDF' && buf.length > 20_000, `print PDF rendered (${Math.round(buf.length / 1024)} KB)`);
  } else console.log('  SKIP  PDF (Playwright not available)');

  // ── shipping → completion → referral ──
  check((await call('POST', `/api/book/ops/projects/${pid}/ship`, {}, opsH)).status === 400, 'shipping needs a tracking number');
  const ship = await call<OpsProjectDetail>('POST', `/api/book/ops/projects/${pid}/ship`, { carrier: 'CJ대한통운', number: '1234-5678-9012' }, opsH);
  check(ship.body.project.stage === 'shipped' && ship.body.outbox.some(x => x.template === 'shipped' && x.text.includes('1234-5678-9012')), 'shipped with tracking, family notified');
  nowMs = Date.parse('2027-03-23T03:00:00Z');
  const t3 = await call<{ completed: number }>('POST', '/api/book/ops/tick', {}, opsH);
  check(t3.body.completed === 1, 'after the occasion the project completes on its own');
  ob = await outbox(pid);
  const refMsg = ob.find(x => x.template === 'completed_referral');
  const refCode = (await call<OpsProjectDetail>('GET', `/api/book/ops/projects/${pid}`, undefined, opsH)).body.project.referralCode;
  check(!!refMsg && refMsg.text.includes(refCode), `referral code sent after completion (${refCode})`);
  const codeCheck = await call<{ valid: boolean; discountKrw: number }>('GET', `/api/book/code/${refCode}`);
  check(codeCheck.body.valid && codeCheck.body.discountKrw === 30_000, 'referral code validates');
  check(!(await call<{ valid: boolean }>('GET', '/api/book/code/NOPE99')).body.valid, 'unknown code is invalid');

  // ── Toss card payment with a referral code ──
  const o3 = await call<OrderResult>('POST', '/api/book/orders', { ...order, organizer: { ...order.organizer, name: '이수정', phone: '010-5555-6666' }, senior: { name: '이복례', callName: '할머니' }, occasion: 'chilsun', occasionDate: '2027-06-01', plan: 'family', extraCopies: 0, paymentMethod: 'toss', code: refCode });
  check(o3.status === 200 && o3.body.quote.discountKrw === 30_000 && o3.body.quote.totalKrw === 319_000 && o3.body.payment.method === 'toss', 'card order with referral discount (349,000 − 30,000)');
  const wrongAmt = await call('POST', '/api/book/payments/toss/confirm', { paymentKey: 'pk_test', orderId: o3.body.payment.orderId, amount: 1000 }, {});
  check(wrongAmt.status === 400 && tossCalls === 0, 'tampered amount is refused before calling Toss');
  const conf = await call<{ code: string }>('POST', '/api/book/payments/toss/confirm', { paymentKey: 'pk_test', orderId: o3.body.payment.orderId, amount: 319_000 });
  check(conf.status === 200 && tossCalls === 1, 'Toss confirm called with Basic auth');
  const v3 = (await call<BookView>('GET', '/api/book/me', undefined, as(tokenOf(o3.body.organizerLink)))).body;
  check(v3.project.payment.status === 'paid' && v3.project.stage === 'onboarding' && v3.project.referredBy === refCode, 'card payment confirmed → onboarding, referral recorded');
  await call('POST', '/api/book/payments/toss/confirm', { paymentKey: 'pk_test', orderId: o3.body.payment.orderId, amount: 319_000 });
  check(tossCalls === 1, 'confirm is idempotent (no second charge confirmation)');

  // ── metrics ──
  const met = (await call<OpsMetrics>('GET', '/api/book/ops/metrics', undefined, opsH)).body;
  const f = (k: string) => met.funnel.find(x => x.key === k)?.count;
  check(met.paidOrders === 2 && met.revenueKrw === 288_000 + 319_000, `revenue ${met.revenueKrw} from ${met.paidOrders} paid orders`);
  check(f('landing_view') === 1 && f('order_created') === 3 && f('paid') === 2 && f('completed') === 1 && met.referralShare === 0.5, 'funnel counts and referral share');
  check(met.completionRate === 1 && met.avgStoriesPerProject > 0, 'completion rate and stories per project');

  // ── data deletion ──
  check((await call('DELETE', `/api/book/ops/projects/${o2.body.projectId}`, { confirm: 'WRONG' }, opsH)).status === 400, 'deletion needs the project code as confirmation');
  check((await call('DELETE', `/api/book/ops/projects/${o2.body.projectId}`, { confirm: o2.body.code }, opsH)).status === 200, 'project deleted on request');
  check((await call('GET', '/api/book/me', undefined, as(org2))).status === 401, 'deleted project links stop working');

  // ── leads ──
  check((await call('POST', '/api/book/leads', { name: '최영미', contact: '010-7777-8888', occasion: 'palsun' })).status === 200, 'lead captured');
  check((await call<unknown[]>('GET', '/api/book/ops/leads', undefined, opsH)).body.length === 1, 'ops sees the lead');

  // ── demo reset must not touch customer data ──
  const { resetDemo } = await import('../orchestrator/reset');
  await resetDemo();
  check((await call('GET', '/api/book/me', undefined, as(orgT))).status === 200, 'demo reset leaves Memory Book data intact');
  check(book.service.db.projects.all().length === 2, 'both remaining projects survive the demo reset');

  await close();
  toss.close();
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
  process.exit(failures ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
