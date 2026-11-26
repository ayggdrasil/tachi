// Memory-brain QA: screenshots + live-update timing in a real browser.
//   BASE=http://localhost:4410 OUT=docs/memory/shots npx tsx scripts/qa/brain-capture.ts
// (server: npm run build && NODE_ENV=production PORT=4410 TACHI_LOCALE=ko TACHI_DATA_DIR=<tmp> npx tsx server/index.ts)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { io as connect, type Socket } from 'socket.io-client';
import type { Page } from 'playwright';
const { chromium, devices } = createRequire(import.meta.url)('playwright') as typeof import('playwright');

const BASE = process.env.BASE ?? 'http://localhost:4410';
const OUT = process.env.OUT ?? 'docs/memory/shots';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Mom tells Tachi a few things (each waits for Tachi's answer so turns never interleave). */
async function momTalks(lines: string[]): Promise<Socket> {
  const s = connect(BASE, { transports: ['websocket'], forceNew: true });
  await new Promise(r => s.on('connect', r));
  await new Promise(r => s.emit('hello', { userId: 'mom' }, r));
  let tachiCount = 0;
  s.on('message:new', (m: { senderId: string; roomId: string }) => { if (m.roomId === 'room-tachi-mom' && m.senderId === 'tachi') tachiCount++; });
  for (const text of lines) {
    const before = tachiCount;
    await new Promise(r => s.emit('message:send', { roomId: 'room-tachi-mom', text, clientId: `c_qa_${Math.random().toString(36).slice(2)}` }, r));
    const t0 = Date.now();
    while (tachiCount === before && Date.now() - t0 < 8000) await sleep(50);
    await sleep(600);
  }
  return s;
}

async function shot(page: Page, name: string, settle = 300) { await page.waitForTimeout(settle); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); console.log('  shot', name); }

async function main() {
  const mom = await momTalks([
    '우리 영감은 경주 사람이었어',
    '영감은 수박을 참 좋아했어',
    '정숙이랑 소풍 갔던 게 생각나네. 1965년 봄이었지',
    '해운대 간 게 1987년이었나 그랬지',
    '아니 그게 1986년이었어',
  ]);
  const browser = await chromium.launch();
  const init = 'window.__name = (f) => f;';

  // ── desktop, as Mom ──
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(init);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/brain?as=mom&p=self/me`);
  await page.waitForSelector('.mb-page h1');
  await shot(page, '01-self');
  await page.goto(`${BASE}/brain?as=mom&p=people/박영수`);
  await page.waitForSelector('.mb-page h1');
  await shot(page, '02-person-husband');
  await page.goto(`${BASE}/brain?as=mom&p=memories/mem-haeundae-1988`);
  await page.waitForSelector('.mb-page h1');
  await shot(page, '03-memory-corrected');
  await page.click('.mb-toggle');
  await shot(page, '04-gbrain-markdown');

  // live: she says something new while the page is open → the page rewrites itself
  await page.goto(`${BASE}/brain?as=mom&p=people/박영수`);
  await page.waitForSelector('.mb-page h1');
  const t0 = Date.now();
  mom.emit('message:send', { roomId: 'room-tachi-mom', text: '영감은 목수로 일했어. 손재주가 좋았지', clientId: 'c_qa_live' });
  await page.waitForFunction(() => document.querySelector('.mb-page')?.textContent?.includes('하던 일: 목수'), undefined, { timeout: 10000 });
  const liveMs = Date.now() - t0;
  console.log(`  live: her message → his page rewritten on screen in ${liveMs} ms`);
  await shot(page, '05-live-update');

  // tidy-up (dream) as Mom
  await page.click('.mb-btn');
  await page.waitForFunction(() => location.search.includes('sources'), undefined, { timeout: 10000 });
  await page.waitForSelector('.mb-page h1');
  await shot(page, '06-dream-report', 2600);
  await ctx.close();

  // ── desktop, as the daughter: the family projection ──
  const fam = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await fam.addInitScript(init);
  const fp = await fam.newPage();
  await fp.goto(`${BASE}/brain?as=jieun&p=people/박영수`);
  await fp.waitForSelector('.mb-page h1');
  const leaked = await fp.evaluate(() => /경주|영감|목수|명동성당/.test(document.body.textContent ?? ''));
  console.log(`  family projection leaks private evidence: ${leaked}`);
  await shot(fp, '07-family-projection');
  await fam.close();

  // ── phone, as Mom ──
  const phone = await browser.newContext({ ...devices['iPhone 13'] });
  await phone.addInitScript(init);
  const pp = await phone.newPage();
  await pp.goto(`${BASE}/brain?as=mom`);
  await pp.waitForSelector('.mb-row');
  await shot(pp, '08-phone-index');
  await pp.click('.mb-row >> text=박영수');
  await pp.waitForSelector('.mb-page h1');
  await shot(pp, '09-phone-page');
  const overflow = await pp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  console.log(`  phone horizontal overflow: ${overflow}`);
  await phone.close();

  await browser.close();
  mom.close();
  fs.writeFileSync(path.join(OUT, 'timings.json'), JSON.stringify({ liveUpdateMs: liveMs, familyLeak: leaked, phoneOverflow: overflow }, null, 2));
  process.exit(leaked || overflow ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
