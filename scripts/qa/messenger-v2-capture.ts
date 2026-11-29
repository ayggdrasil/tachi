// Messenger v2 scenes: Mom's Tachi room mid-story (memory card with inline buttons + reply keyboard), in-chat search,
// family group with person colours, dark mode, phone.   BASE=http://localhost:4440 OUT=docs/messenger/v2 npx tsx scripts/qa/messenger-v2-capture.ts
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { io as connect } from 'socket.io-client';
import type { Page } from 'playwright';
const { chromium, devices } = createRequire(import.meta.url)('playwright') as typeof import('playwright');

const BASE = process.env.BASE ?? 'http://localhost:4440';
const OUT = process.env.OUT ?? 'docs/messenger/v2';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function shot(page: Page, name: string) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); console.log('  shot', name); }

async function main() {
  // Director: fresh demo, then Mom tells the 1984 Gyeongju photo story up to Tachi's "share with the family?"
  const dir = connect(BASE, { transports: ['websocket'], forceNew: true });
  await new Promise(r => dir.on('connect', r));
  await new Promise(r => dir.emit('hello', { userId: 'director', key: process.env.TACHI_DIRECTOR_KEY ?? 'demo' }, r));
  dir.emit('demo:reset');
  await sleep(2500);
  let tachiN = 0;
  dir.on('message:new', (m: { roomId: string; senderId: string }) => { if (m.roomId === 'room-tachi-mom' && m.senderId === 'tachi') tachiN++; });
  const say = async (p: { text?: string; photoUrl?: string }) => {
    const n = tachiN;
    dir.emit('demo:say', { userId: 'mom', roomId: 'room-tachi-mom', ...p });
    const t0 = Date.now();
    while (tachiN === n && Date.now() - t0 < 15000) await sleep(80);
    await sleep(900);
  };
  dir.emit('demo:clock', { time: '14:10' });
  const browser = await chromium.launch();
  const init = 'window.__name = (f) => f;';

  // Mom's phone stays open while she tells the story: Tachi's question with the reply keyboard, then the memory card
  const c2 = await browser.newContext({ ...devices['iPhone 13'] });
  await c2.addInitScript(init);
  const p2 = await c2.newPage();
  await p2.goto(`${BASE}/m?as=mom&solo=room-tachi-mom`);
  await p2.waitForSelector('.tm-pane .tm-composer');
  await say({ photoUrl: '/demo-photos/gyeongju-1984.jpg' });
  await shot(p2, '01-senior-phone-question-keyboard');
  await say({ text: '1984년 봄이었어. 경주 불국사로 가족여행 갔을 때야' });
  await say({ text: '남편 영수 씨랑 지은이, 민준이. 넷이 같이 갔지' });
  await say({ text: '다보탑 앞에서 사진 찍는데 민준이가 자꾸 도망가서 한참 웃었어. 벚꽃이 참 예뻤지' });
  await sleep(1500);
  await shot(p2, '02-senior-phone-memory-card');
  const share = p2.locator('.tm-bubble .ml-actions .btn-primary').first();
  if (await share.count()) { await share.click(); await sleep(3000); await shot(p2, '03-senior-phone-shared'); }
  await c2.close();

  // Daughter, desktop: family group with person colours + the shared story; in-chat search
  const c3 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await c3.addInitScript(init);
  const p3 = await c3.newPage();
  await p3.goto(`${BASE}/m?as=jieun`);
  await p3.waitForSelector('.tm-pane');
  await sleep(1500);
  await shot(p3, '04-family-desktop');
  const groupPane = p3.locator('.tm-pane', { hasText: '우리 가족' }).first();
  await groupPane.locator('button[aria-label="이 대화에서 찾기"]').click();
  await groupPane.locator('.tm-findbar input').fill('불국사');
  await sleep(1500);
  await shot(p3, '05-in-chat-search');
  await c3.close();

  // Dark mode
  const c4 = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  await c4.addInitScript(init);
  const p4 = await c4.newPage();
  await p4.goto(`${BASE}/m?as=jieun`);
  await p4.waitForSelector('.tm-pane');
  await sleep(1500);
  await shot(p4, '06-dark');
  const overflow = await (async () => {
    const c5 = await browser.newContext({ ...devices['iPhone 13'] });
    await c5.addInitScript(init);
    const p5 = await c5.newPage();
    await p5.goto(`${BASE}/m?as=jieun&solo=room-family`);
    await p5.waitForSelector('.tm-pane .tm-row');
    await sleep(1000);
    await shot(p5, '07-phone-family');
    const o = await p5.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await c5.close();
    return o;
  })();
  console.log(`  phone horizontal overflow: ${overflow}px`);
  await browser.close();
  dir.close();
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
