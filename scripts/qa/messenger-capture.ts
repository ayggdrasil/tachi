// Messenger QA: screenshots + real-browser timings.
//   BASE=http://localhost:4400 OUT=docs/messenger/shots npx tsx scripts/qa/messenger-capture.ts
// (server: npm run build && NODE_ENV=production PORT=4400 TACHI_DATA_DIR=<tmp> npx tsx server/index.ts)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { io as connect } from 'socket.io-client';
import type { Page } from 'playwright';
const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright');

const BASE = process.env.BASE ?? 'http://localhost:4400';
const OUT = process.env.OUT ?? 'docs/messenger/shots';
fs.mkdirSync(OUT, { recursive: true });
const results: Record<string, string> = {};

/** A long DM (300 messages) between jieun and suyeon, both claimed so no bot replies. */
async function seedLongChat(): Promise<string> {
  const a = connect(BASE, { transports: ['websocket'], forceNew: true });
  const b = connect(BASE, { transports: ['websocket'], forceNew: true });
  await Promise.all([new Promise(r => a.on('connect', r)), new Promise(r => b.on('connect', r))]);
  await new Promise(r => a.emit('hello', { userId: 'jieun' }, r));
  await new Promise(r => b.emit('hello', { userId: 'suyeon' }, r));
  const room = await new Promise<{ id: string }>(r => a.emit('room:dm', { userId: 'suyeon' }, r));
  for (let i = 0; i < 300; i++) {
    const who = i % 3 === 0 ? b : a;
    await new Promise(r => who.emit('message:send', { roomId: room.id, text: i % 3 === 0 ? `형님, ${i}번째 이야기예요. 주말에 어머님 댁 갈 때 뭐 사 갈까요?` : `${i}번째 답장: 과일이랑 떡 어때요? 어머님이 좋아하시잖아요.`, clientId: `c_seed_${i}_x` }, r));
  }
  a.close(); b.close();
  return room.id;
}

async function shot(page: Page, name: string) { await page.waitForTimeout(250); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); console.log('  shot', name); }

/** ms from pressing Enter to (1) the bubble on screen, (2) the server-confirmed tick. */
async function measureSend(page: Page, paneIndex: number, text: string) {
  return page.evaluate(async ({ paneIndex, text }) => {
    const pane = document.querySelectorAll('.tm-pane')[paneIndex];
    const ta = pane.querySelector('textarea') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(ta, text); ta.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => requestAnimationFrame(() => r(null)));
    const find = () => [...pane.querySelectorAll('.tm-row')].find(r => r.textContent?.includes(text));
    const t0 = performance.now();
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    let shown = 0, confirmed = 0;
    while (performance.now() - t0 < 5000) {
      const row = find();
      if (row && !shown) shown = performance.now() - t0;
      if (row && !row.classList.contains('tm-pending')) { confirmed = performance.now() - t0; break; }
      await new Promise(r => requestAnimationFrame(() => r(null)));
    }
    return { shown, confirmed };
  }, { paneIndex, text });
}

async function main() {
  const longRoom = await seedLongChat();
  const browser = await chromium.launch();

  // ── desktop multi-window (jieun) ──
  const desk = await browser.newContext({ viewport: { width: 1600, height: 940 }, deviceScaleFactor: 1, locale: 'ko-KR' });
  await desk.addInitScript('window.__name = (f) => f;'); // tsx keepNames helper inside page.evaluate callbacks
  await desk.addInitScript(() => {
    (window as unknown as { __firstRow?: number }).__firstRow = 0;
    new MutationObserver(() => { const w = window as unknown as { __firstRow?: number }; if (!w.__firstRow && document.querySelector('.tm-row')) w.__firstRow = performance.now(); })
      .observe(document, { childList: true, subtree: true });
  });
  const page = await desk.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${BASE}/m?as=jieun`);
  await page.waitForSelector('.tm-pane .tm-row', { timeout: 15000 });
  results['cold load → first message (no cache)'] = `${Math.round(await page.evaluate(() => (window as unknown as { __firstRow: number }).__firstRow))} ms`;
  await page.waitForTimeout(800);
  await page.reload();
  await page.waitForSelector('.tm-pane .tm-row', { timeout: 15000 });
  results['reload → first message (device cache)'] = `${Math.round(await page.evaluate(() => (window as unknown as { __firstRow: number }).__firstRow))} ms`;
  await page.waitForTimeout(600);

  // three windows: Tachi (personal) · family group · long DM
  await page.locator(`.tm-chatrow[data-room="${longRoom}"]`).click({ modifiers: ['Control'] });
  await page.waitForTimeout(500);
  const panes = await page.locator('.tm-pane').count();
  results['windows open side by side'] = `${panes}`;

  const s1 = await measureSend(page, 1, `속도 측정 ${Date.now()}`);
  const s2 = await measureSend(page, 1, `한 번 더 ${Date.now()}`);
  results['Enter → bubble on screen'] = `${Math.round(Math.max(s1.shown, s2.shown))} ms`;
  results['Enter → server-confirmed ✓'] = `${Math.round(Math.max(s1.confirmed, s2.confirmed))} ms`;

  // chat switch time: click a row, wait for its header
  const sw = await page.evaluate(async () => {
    const rows = [...document.querySelectorAll<HTMLElement>('.tm-chatrow[data-room]')];
    const times: number[] = [];
    for (const r of rows.slice(0, 4)) {
      const t0 = performance.now();
      r.click();
      const title = r.querySelector('.tm-rowtop b')?.textContent ?? '';
      while (performance.now() - t0 < 3000) {
        if ([...document.querySelectorAll('.tm-pane.tm-active .tm-head-text h2')].some(h => h.textContent === title)) break;
        await new Promise(res => requestAnimationFrame(() => res(null)));
      }
      times.push(performance.now() - t0);
    }
    return Math.max(...times);
  });
  results['chat switch (click → window shows it)'] = `${Math.round(sw)} ms`;

  // open the 300-message chat fresh in a single window: only the newest page is in the DOM
  while (await page.locator('.tm-pane .tm-pane-head button[aria-label="창 닫기"]').count() > 0) {
    await page.locator('.tm-pane .tm-pane-head button[aria-label="창 닫기"]').last().click();
    await page.waitForTimeout(150);
  }
  await page.locator('.tm-chatrow').first().click();
  await page.waitForTimeout(300);
  const big = await page.evaluate(async (id) => {
    const row = document.querySelector<HTMLElement>(`.tm-chatrow[data-room="${id}"]`)!;
    const title = row.querySelector('.tm-rowtop b')?.textContent ?? '';
    const t0 = performance.now();
    row.click();
    while (performance.now() - t0 < 3000) {
      const pane = document.querySelector('.tm-pane.tm-active');
      if (pane?.querySelector('.tm-head-text h2')?.textContent === title && pane.querySelector('.tm-row')) break;
      await new Promise(r => requestAnimationFrame(() => r(null)));
    }
    const ms = performance.now() - t0;
    await new Promise(r => setTimeout(r, 300));
    return { ms, rows: document.querySelectorAll('.tm-pane.tm-active .tm-row').length };
  }, longRoom);
  results['open 300-message chat'] = `${Math.round(big.ms)} ms (${big.rows} rows in DOM)`;
  // scroll up: older pages arrive and the reader stays in place
  const older = await page.evaluate(async () => {
    const sc = document.querySelector<HTMLElement>('.tm-pane.tm-active .tm-scroll')!;
    const before = document.querySelectorAll('.tm-pane.tm-active .tm-row').length;
    const t0 = performance.now();
    for (let i = 0; i < 12; i++) { sc.scrollTop = Math.max(0, sc.scrollTop - 4000); sc.dispatchEvent(new Event('scroll')); await new Promise(r => setTimeout(r, 160)); }
    return { before, after: document.querySelectorAll('.tm-pane.tm-active .tm-row').length, ms: performance.now() - t0 };
  });
  results['scroll up: older messages paged in'] = `${older.before} → ${older.after} rows`;

  // put the three windows back: personal + family + long DM
  await page.locator('.tm-chatrow').first().click();
  for (const name of ['우리 가족', '수연']) { await page.locator('.tm-chatrow', { hasText: name }).first().click({ modifiers: ['Control'] }); await page.waitForTimeout(200); }
  await page.waitForTimeout(500);
  await shot(page, '01-desktop-three-windows');

  // context menu on a bubble
  const bubble = page.locator('.tm-pane').nth(1).locator('.tm-row.tm-mine .tm-bubble').last();
  await bubble.click({ button: 'right' });
  await shot(page, '02-context-menu');
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);

  // reply to Tachi in the family group → Tachi answers there
  const famPane = page.locator('.tm-pane').filter({ has: page.locator('h2', { hasText: '우리 가족' }) }).first();
  const tachiMsg = famPane.locator('.tm-row.tm-other').filter({ has: page.locator('.tm-from-tachi') }).last();
  if (await tachiMsg.count()) {
    await tachiMsg.locator('.tm-bubble').click({ button: 'right' });
    await page.locator('.tm-menu button', { hasText: '답장' }).click();
    await famPane.locator('textarea').fill('그럼 이번 주말엔 어떠셨는지도 알려 줘요');
    await famPane.locator('textarea').press('Enter');
    await page.waitForTimeout(3500);
    await shot(page, '03-group-reply-to-tachi');
  }

  // personal Tachi: catch-up
  const mePane = page.locator('.tm-pane').filter({ has: page.locator('p', { hasText: '나만 보는' }) }).first();
  if (await mePane.count()) {
    await mePane.locator('textarea').fill('가족방 요약해 줘');
    await mePane.locator('textarea').press('Enter');
    await page.waitForTimeout(2500);
    await shot(page, '04-personal-tachi-catchup');
  }

  // search
  await page.keyboard.press('Control+k');
  await page.keyboard.type('과일');
  await page.waitForTimeout(700);
  await shot(page, '05-search');

  // ── senior, large text ──
  const sp = await desk.newPage();
  await sp.goto(`${BASE}/m?as=mom`);
  await sp.waitForSelector('.tm-pane .tm-row');
  await sp.waitForTimeout(600);
  await shot(sp, '06-senior-large-text');

  // ── phone (minjun) ──
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ko-KR', hasTouch: true, isMobile: true });
  await phone.addInitScript('window.__name = (f) => f;');
  const pp = await phone.newPage();
  pp.on('pageerror', e => errors.push(e.message));
  await pp.goto(`${BASE}/m?as=minjun`);
  await pp.waitForSelector('.tm-chatrow');
  await pp.waitForTimeout(800);
  await shot(pp, '07-phone-list');
  await pp.locator('.tm-chatrow', { hasText: '타치' }).first().click();
  await pp.waitForSelector('.tm-pane');
  await pp.locator('textarea').fill('엄마 요즘 어떠셔?');
  await pp.locator('textarea').press('Enter');
  await pp.waitForTimeout(2500);
  await shot(pp, '08-phone-personal-tachi');
  const overflow = await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  results['phone horizontal overflow'] = `${overflow}px`;

  // ── multi-window stage (three people) ──
  const st = await browser.newContext({ viewport: { width: 1680, height: 1000 }, deviceScaleFactor: 1, locale: 'ko-KR' });
  const stp = await st.newPage();
  await stp.goto(`${BASE}/m/stage`);
  await stp.waitForTimeout(3000);
  await shot(stp, '09-stage-three-people');

  await browser.close();
  console.log('\nTimings (Chromium, local server):');
  for (const [k, v] of Object.entries(results)) console.log(`  ${k.padEnd(42)} ${v}`);
  fs.writeFileSync(path.join(OUT, 'timings.json'), JSON.stringify(results, null, 2));
  console.log(errors.length ? `\npage errors:\n  ${[...new Set(errors)].join('\n  ')}` : '\nno page errors');
}
main().catch(e => { console.error(e); process.exit(1); });
