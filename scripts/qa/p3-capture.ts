// P3 QA against a live Gemini server: her message → the LLM pass and narratives → the explorer, for her and the family.
//   BASE=http://localhost:4430 OUT=docs/memory/shots-p3 npx tsx scripts/qa/p3-capture.ts
// (server: NODE_ENV=production PORT=4430 TACHI_LOCALE=ko TACHI_DEFAULT_MODEL=gemini-flash TACHI_NARRATE_DEBOUNCE_MS=200
//  TACHI_NARRATE_COOLDOWN_MS=0 GEMINI_API_KEY=… NODE_USE_ENV_PROXY=1 TACHI_DATA_DIR=<tmp> npx tsx server/index.ts)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { io as connect } from 'socket.io-client';
const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright');
const BASE = process.env.BASE ?? 'http://localhost:4430';
const OUT = process.env.OUT ?? 'docs/memory/shots-p3';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function main() {
  const s = connect(BASE, { transports: ['websocket'], forceNew: true });
  await new Promise(r => s.on('connect', r));
  await new Promise(r => s.emit('hello', { userId: 'mom' }, r));
  let replies = 0;
  s.on('message:new', (m: { senderId: string; roomId: string }) => { if (m.roomId === 'room-tachi-mom' && m.senderId === 'tachi') replies++; });
  for (const text of ['우리 큰오빠 김철수는 평생 철도청에 다녔어. 혈압약은 아침에 먹었어', '차가운 바다 기억나?']) {
    const before = replies;
    s.emit('message:send', { roomId: 'room-tachi-mom', text, clientId: `c_${Math.random().toString(36).slice(2)}` }, () => undefined);
    const t0 = Date.now();
    while (replies === before && Date.now() - t0 < 30000) await sleep(100);
    await sleep(2000);
  }
  // narratives for the seed and her message are written in the background (a few seconds each)
  const want = async (slug: string, who: string) => {
    const t0 = Date.now();
    while (Date.now() - t0 < 120000) {
      const v = await new Promise<{ page?: { narrative?: unknown } }>(r => { const c = connect(BASE, { transports: ['websocket'], forceNew: true }); c.on('connect', () => c.emit('hello', { userId: who }, () => c.emit('brain:page', { slug }, (x: never) => { c.close(); r(x); }))); });
      if (v.page?.narrative) return true;
      await sleep(2000);
    }
    return false;
  };
  console.log('narratives ready:', await want('people/김철수', 'mom'), await want('memories/mem-haeundae-1988', 'jieun'), await want('memories/mem-haeundae-1988', 'mom'));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  await ctx.addInitScript('window.__name = (f) => f;');
  const page = await ctx.newPage();
  const shot = async (url: string, name: string) => {
    await page.goto(`${BASE}${url}`);
    await page.waitForSelector('.mb-page h1', { timeout: 15000 });
    await sleep(800);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    console.log('  shot', name);
  };
  await shot('/brain?as=mom&p=people/김철수', '01-ai-found-person');
  await shot('/brain?as=mom&p=memories/mem-haeundae-1988', '02-memory-narrative-mom');
  await shot('/brain?as=jieun&p=memories/mem-haeundae-1988', '03-memory-narrative-family');
  await shot('/brain?as=jieun&p=people/박영수', '04-person-narrative-family');
  await shot('/brain?as=mom&p=people/박영수', '05-person-narrative-mom');
  await browser.close();
  s.close();
}
main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
