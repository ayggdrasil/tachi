// P4 QA: deleting a memory from her album, "그 얘기는 잊어줘" in her chat, and what the family sees afterwards.
//   BASE=http://localhost:4440 OUT=docs/memory/shots-p4 npx tsx scripts/qa/p4-capture.ts
// (server: npm run build && NODE_ENV=production PORT=4440 TACHI_LOCALE=ko TACHI_DIRECTOR_KEY=<key> TACHI_DATA_DIR=<tmp> npx tsx server/index.ts)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright');
const BASE = process.env.BASE ?? 'http://localhost:4440';
const OUT = process.env.OUT ?? 'docs/memory/shots-p4';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function main() {
  const browser = await chromium.launch();
  const init = 'window.__name = (f) => f;';
  const phone = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2 });
  await phone.addInitScript(init);
  const p = await phone.newPage();
  await p.goto(`${BASE}/senior?as=mom`);
  await sleep(2500);

  // "그 얘기는 잊어줘" in her chat
  const input = p.locator('.cp-input').first();
  await input.fill('순덕이는 고향 친구야. 순덕이가 그때 김밥을 싸 왔어');
  await input.press('Enter');
  await sleep(2500);
  await p.screenshot({ path: path.join(OUT, '01-chat-told.png') });
  await input.fill('그 얘기는 잊어줘');
  await input.press('Enter');
  await sleep(2500);
  await p.screenshot({ path: path.join(OUT, '02-chat-forgotten.png') });
  console.log('  shot 01, 02 (forget)');

  // delete a memory from her album
  await p.locator('.sa-tabs button', { hasText: '추억' }).click();
  await sleep(1500);
  await p.locator('text=1988년 여름, 해운대').first().click();
  await sleep(1000);
  const del = p.locator('.sa-delete');
  await del.scrollIntoViewIfNeeded();
  await del.click();
  await sleep(500);
  await p.locator('.sa-confirm').scrollIntoViewIfNeeded();
  await sleep(300);
  await p.screenshot({ path: path.join(OUT, '03-album-delete-ask.png') });
  await p.locator('.btn-danger').click();
  await sleep(1500);
  await p.screenshot({ path: path.join(OUT, '04-album-after.png') });
  console.log('  shot 03, 04 (album delete)');

  // the family afterwards: the memory and its graph nodes are gone
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await desk.addInitScript(init);
  const f = await desk.newPage();
  await f.goto(`${BASE}/family?as=jieun`);
  await sleep(3000);
  await f.locator('button', { hasText: '어머니 소식' }).first().click().catch(() => undefined);
  await sleep(2500);
  await f.screenshot({ path: path.join(OUT, '05-family-after.png') });
  const audit = await (await fetch(`${BASE}/api/audit?key=${process.env.KEY ?? ''}`)).json();
  fs.writeFileSync(path.join(OUT, 'audit.json'), JSON.stringify(audit, null, 2));
  console.log('  shot 05; audit rows:', Array.isArray(audit) ? audit.length : audit);
  await browser.close();
}
main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
