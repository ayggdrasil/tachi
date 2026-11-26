// Memory Book visual QA: seeds one family through the real HTTP API, then screenshots every screen.
//   BASE=http://localhost:4300 OPS=<ops key> OUT=docs/market/shots npx tsx scripts/qa/book-capture.ts
// (server: NODE_ENV=production PORT=4300 TACHI_BOOK_OPS_KEY=<key> npx tsx server/index.ts, after `npm run build`)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Page } from 'playwright';
const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright');

const BASE = process.env.BASE ?? 'http://localhost:4300';
const OPS = process.env.OPS ?? 'qa-ops-key';
const OUT = process.env.OUT ?? 'docs/market/shots';
fs.mkdirSync(OUT, { recursive: true });

async function call<T = any>(method: string, url: string, body?: unknown, h: Record<string, string> = {}): Promise<T> {
  const r = await fetch(BASE + url, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...h }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${t}`);
  return (t ? JSON.parse(t) : undefined) as T;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const ops = { 'x-ops-key': OPS };
const tok = (link: string) => link.split('/').pop()!;

async function seed() {
  const order = await call('POST', '/api/book/orders', {
    organizer: { name: '김지은', phone: '010-1234-5678', relation: '딸' }, senior: { name: '김순자', callName: '어머니', birthYear: 1947 },
    occasion: 'palsun', occasionDate: '2027-03-20', plan: 'classic', extraCopies: 1, paymentMethod: 'bank', consent: { privacy: true, terms: true, overseas: true },
  });
  const org = tok(order.organizerLink);
  await call('POST', `/api/book/ops/projects/${order.projectId}/paid`, {}, ops);
  await call('PATCH', '/api/book/me/project', { senior: { hometown: '경북 경주' }, cadence: { days: [2, 5], hour: 10 } }, bearer(org));
  const inv = await call('POST', '/api/book/me/members', { name: '김민지', relation: '딸' }, bearer(org));
  const fam = tok(inv.link);
  await call('POST', '/api/book/me/questions', { text: '엄마, 아빠를 처음 만났을 때 어땠어요?' }, bearer(fam));
  const form = new FormData();
  form.append('photo', new Blob([fs.readFileSync('demo/photos/wedding-1976.jpg')], { type: 'image/jpeg' }), 'w.jpg');
  const up = await (await fetch(`${BASE}/api/book/me/upload`, { method: 'POST', headers: bearer(fam), body: form })).json();
  await call('POST', '/api/book/me/photos', { url: up.url, caption: '1976년 결혼식', year: 1976, askAbout: true }, bearer(fam));
  await call('POST', '/api/book/me/onboarding', {}, bearer(org));
  const detail = await call('GET', `/api/book/ops/projects/${order.projectId}`, undefined, ops);
  const seniorId = detail.members.find((m: any) => m.role === 'senior').id;
  const sen = tok(detail.links[seniorId]);
  await call('POST', '/api/book/me/consent', {}, bearer(sen));
  const tell = async (answers: string[]) => {
    const { session } = await call('POST', '/api/book/me/sessions', {}, bearer(sen));
    let story;
    for (const a of answers) { const r = await call('POST', `/api/book/me/sessions/${session.id}/answer`, { text: a, via: 'voice' }, bearer(sen)); if (r.story) { story = r.story; break; } }
    if (!story) story = (await call('POST', `/api/book/me/sessions/${session.id}/finish`, {}, bearer(sen))).story;
    return story;
  };
  const s1 = await tell(['스물셋에 중매로 만났지. 1969년 봄이었어.', '경주 외갓집 마당에서 처음 봤는데, 키가 훤칠하고 말수가 적었어.', '부끄러워서 얼굴도 못 쳐다봤지. 그래도 마음이 참 설렜어.', '그 사람이 수줍게 웃던 얼굴이 아직도 생생해.']);
  await tell(['결혼식은 명동 예식장에서 했어. 1976년 봄이었지. 친정어머니가 한복을 손수 지어 주셨어.', '사진 찍을 때 너무 떨려서 웃지도 못했어.']);
  await tell(['우리 집은 초가집이었고 마당에 큰 감나무가 있었어. 가을이면 동생들이랑 감 따 먹느라 바빴지.', '어머니가 감을 깎아서 처마 밑에 곶감을 주렁주렁 매달아 두셨어. 그 냄새가 아직도 나는 것 같아.']);
  await call('POST', `/api/book/me/stories/${s1.id}/comments`, { text: '엄마 이 얘기 처음 들어요!' }, bearer(fam));
  await call('POST', `/api/book/me/stories/${s1.id}/heart`, {}, bearer(fam));
  await call('PUT', '/api/book/me/letter', { text: '엄마, 팔순 축하드려요.\n\n엄마가 들려준 이야기 덕분에 엄마를 처음 만난 것 같아요. 오래오래 건강하세요.' }, bearer(fam));
  // a second, earlier-stage order for the pipeline
  await call('POST', '/api/book/orders', {
    organizer: { name: '박영호', phone: '010-9999-8888', relation: '아들' }, senior: { name: '박말순', callName: '어머님' },
    occasion: 'chilsun', occasionDate: '2027-05-08', plan: 'family', paymentMethod: 'bank', consent: { privacy: true, terms: true, overseas: true },
  });
  await call('POST', '/api/book/leads', { name: '최영미', contact: '010-7777-8888', occasion: '팔순', occasionDate: '2027-04-12' });
  return { pid: order.projectId, org, fam, sen };
}

async function shot(page: Page, name: string, full = false) {
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: full });
  console.log('  shot', name);
}

async function main() {
  const t = await seed();
  const browser = await chromium.launch();
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ko-KR' });
  const page = await phone.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(`${BASE}/book`); await shot(page, '01-landing');
  await page.locator('#pricing, [id*="pricing"]').first().scrollIntoViewIfNeeded().catch(() => undefined); await shot(page, '02-landing-pricing');
  await page.goto(`${BASE}/book/order?plan=classic`); await shot(page, '03-order');

  await page.goto(`${BASE}/b/${t.org}`); await page.waitForSelector('.bkw-hero'); await shot(page, '04-family-home');
  await page.getByRole('tab', { name: /이야기/ }).click(); await shot(page, '05-family-stories');
  await page.getByRole('tab', { name: /질문/ }).click(); await shot(page, '06-family-questions');
  await page.getByRole('tab', { name: /가족/ }).click(); await shot(page, '07-family-members');
  await page.getByRole('tab', { name: /진행/ }).click();
  await page.getByRole('button', { name: /함께 인터뷰 시작/ }).click();
  await page.getByRole('button', { name: /첫 질문 띄우기/ }).click();
  await page.waitForSelector('.bkw-turns'); await page.locator('.bkw-assist').scrollIntoViewIfNeeded(); await shot(page, '08-family-assisted');

  await page.goto(`${BASE}/s/${t.sen}`); await page.waitForTimeout(600); await shot(page, '09-senior-home');
  const start = page.getByRole('button', { name: /이어 하기|시작하기/ }).first();
  if (await start.count()) { await start.click(); await page.waitForTimeout(600); await shot(page, '10-senior-session'); }

  // manuscript → review
  await call('POST', '/api/book/me/compose', {}, bearer(t.org)).catch(() => undefined);
  await page.goto(`${BASE}/b/${t.org}`); await page.waitForSelector('.bkw-hero'); await page.getByRole('tab', { name: /진행/ }).click(); await shot(page, '11-family-review');
  await page.getByRole('tab', { name: /^책/ }).click(); await page.waitForTimeout(800); await shot(page, '12-family-book');

  const desk = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, locale: 'ko-KR' });
  const dp = await desk.newPage();
  dp.on('pageerror', e => errors.push(e.message));
  await dp.goto(`${BASE}/ops?key=${OPS}`); await dp.waitForSelector('.bko-table'); await shot(dp, '13-ops-pipeline');
  await dp.locator('.bko-table tbody tr').first().click(); await dp.waitForSelector('.bko-detail'); await shot(dp, '14-ops-detail', true);
  await dp.getByRole('button', { name: '보낼 메시지' }).click(); await dp.waitForTimeout(500); await shot(dp, '15-ops-outbox');
  await dp.getByRole('button', { name: '지표' }).click(); await dp.waitForTimeout(500); await shot(dp, '16-ops-metrics');
  await dp.goto(`${BASE}/api/book/ops/projects/${t.pid}/book.html?key=${OPS}`); await shot(dp, '17-book-preview', false);

  // horizontal overflow check at phone width
  for (const u of ['/book', '/book/order', `/b/${t.org}`, `/s/${t.sen}`]) {
    await page.goto(BASE + u); await page.waitForTimeout(400);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    console.log(`  overflow ${u.replace(/\/[A-Za-z0-9_-]{24}$/, '/…')}: ${over}px${over > 1 ? '  ← FIX' : ''}`);
  }
  console.log(errors.length ? `console errors:\n  ${[...new Set(errors)].join('\n  ')}` : 'no console errors');
  await browser.close();
}
main().catch(e => { console.error(e); process.exit(1); });
