// Messenger v3 scenes: three columns on desktop (list | chat | info), search in the header, the one menu (text size),
// the message menu, the senior's phone (list → chat with Tachi's question → memory card → info), tablet overlay,
// everyone-at-once stage, dark with extra-large text.
//   TACHI_DIRECTOR_KEY=… BASE=http://localhost:4440 OUT=docs/messenger/v3 npx tsx scripts/qa/messenger-v3-capture.ts
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { io as connect } from 'socket.io-client';
import type { Browser, Page } from 'playwright';
const { chromium, devices } = createRequire(import.meta.url)('playwright') as typeof import('playwright');

const BASE = process.env.BASE ?? 'http://localhost:4440';
const OUT = process.env.OUT ?? 'docs/messenger/v3';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const errors: string[] = [];
async function shot(page: Page, name: string) { await page.mouse.move(2, (page.viewportSize()?.height ?? 800) - 2); await page.waitForTimeout(450); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); console.log('  shot', name); }
async function page(b: Browser, opts: Parameters<Browser['newContext']>[0], url: string, ready: string): Promise<Page> {
  const c = await b.newContext(opts);
  await c.addInitScript('window.__name = (f) => f;');
  const p = await c.newPage();
  p.on('pageerror', e => errors.push(`${url}: ${e}`));
  p.on('console', m => { if (m.type() === 'error') errors.push(`${url}: ${m.text()}`); });
  await p.goto(`${BASE}${url}`);
  await p.waitForSelector(ready);
  await sleep(1200);
  return p;
}

async function main() {
  // Director: fresh demo, then Mom tells the 1984 Gyeongju photo story while her phone is open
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
  const phone = { ...devices['iPhone 13'] };
  const desk = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

  // Mom's phone: the list, then her Tachi chat while she tells the story, the memory card, the chat info
  const p1 = await page(browser, phone, '/m?as=mom', '.tm-left .tm-chatrow');
  await shot(p1, '01-phone-list');
  await p1.locator('.tm-chatrow[data-room="room-tachi-mom"]').click();
  await sleep(600);
  await say({ photoUrl: '/demo-photos/gyeongju-1984.jpg' });
  await shot(p1, '02-phone-chat-question');
  await say({ text: '1984년 봄이었어. 경주 불국사로 가족여행 갔을 때야' });
  await say({ text: '남편 영수 씨랑 지은이, 민준이. 넷이 같이 갔지' });
  await say({ text: '다보탑 앞에서 사진 찍는데 민준이가 자꾸 도망가서 한참 웃었어. 벚꽃이 참 예뻤지' });
  await sleep(1500);
  await shot(p1, '03-phone-memory-card');
  const share = p1.locator('.tm-bubble .ml-actions .btn-primary').first();
  if (await share.count()) { await share.click(); await sleep(3000); }
  await p1.locator('.tm-l-chat .tm-who').click();
  await sleep(500);
  await shot(p1, '04-phone-info');
  await p1.goBack(); await sleep(400); await p1.goBack(); await sleep(400);
  const backTo = await p1.locator('.tm-narrow').getAttribute('data-view');
  const overflow = await p1.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await p1.context().close();

  // Daughter, desktop: the family group with its info column, search in the header, the menu, the message menu
  const p2 = await page(browser, desk, '/m?as=jieun', '.tm-chat .tm-composer');
  await p2.locator('.tm-chatrow[data-room="room-family"]').click();
  await sleep(900);
  if (!(await p2.locator('.tm-right.tm-show').count())) await p2.locator('.tm-who').click();
  await sleep(500);
  await shot(p2, '05-desktop-three-columns');
  const sizes = await p2.evaluate(() => {
    const px = (sel: string) => { const el = document.querySelector(sel); return el ? parseFloat(getComputedStyle(el).fontSize) : 0; };
    const visible = [...document.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== 'hidden'; });
    return { message: px('.tm-bubble'), title: px('.tm-rowtop b'), preview: px('.tm-prev'), input: px('.tm-input'), chromeButtons: visible.filter(b => !b.closest('.tm-scroll, .tm-rows, .tm-info-body')).length };
  });
  await p2.locator('button[aria-label="이 대화에서 찾기"]').click();
  await p2.locator('.tm-findfield input').fill('도망');
  await sleep(1500);
  await shot(p2, '06-desktop-search');
  await p2.keyboard.press('Escape');
  await p2.locator('button[aria-label="메뉴"]').click();
  await sleep(300);
  await shot(p2, '07-desktop-menu');
  await p2.keyboard.press('Escape');
  const bubble = p2.locator('.tm-other .tm-bubble').filter({ hasText: '다행이다' }).first();
  await bubble.click({ button: 'right' });
  await sleep(300);
  await shot(p2, '08-desktop-message-menu');
  await p2.keyboard.press('Escape');
  await p2.context().close();

  // Tablet: two columns, the info slides over the chat
  const p3 = await page(browser, { viewport: { width: 1100, height: 820 }, deviceScaleFactor: 2 }, '/m?as=minjun', '.tm-chat .tm-composer');
  await p3.locator('.tm-chatrow[data-room="room-family"]').click();
  await sleep(700);
  await p3.locator('.tm-who').click();
  await sleep(500);
  await shot(p3, '09-tablet-info-over');
  await p3.context().close();

  // Everyone at once: three people's chats side by side (each frame is one chat on its own)
  const p5 = await page(browser, { viewport: { width: 1600, height: 900 } }, '/m/stage', '.tm-stage iframe');
  await sleep(4000);
  await shot(p5, '11-stage');
  await p5.context().close();

  // Dark, extra-large text
  const p4 = await page(browser, { ...desk, colorScheme: 'dark' }, '/m?as=jieun', '.tm-chat .tm-composer');
  await p4.locator('button[aria-label="메뉴"]').click();
  await p4.locator('.tm-seg button').nth(1).click();
  await p4.keyboard.press('Escape');
  await p4.locator('.tm-chatrow[data-room="room-family"]').click();
  await sleep(900);
  await shot(p4, '10-dark-xl');
  await p4.context().close();

  console.log(`  text: message ${sizes.message}px · chat title ${sizes.title}px · preview ${sizes.preview}px · composer ${sizes.input}px`);
  console.log(`  buttons on the frame (outside the list, messages and info body): ${sizes.chromeButtons}`);
  console.log(`  phone back gesture ends on: ${backTo} · phone horizontal overflow: ${overflow}px`);
  console.log(`  page errors: ${errors.length ? errors.join('\n') : 'none'}`);
  await browser.close();
  dir.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
