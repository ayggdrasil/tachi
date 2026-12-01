// Memory-graph QA (P2: the graph is drawn from the memory brain): screenshots + what each audience receives.
//   BASE=http://localhost:4420 KEY=<director key> OUT=docs/memory/shots-graph npx tsx scripts/qa/graph-capture.ts
// (server: npm run build && NODE_ENV=production PORT=4420 TACHI_LOCALE=ko TACHI_DIRECTOR_KEY=<key> TACHI_DATA_DIR=<tmp> npx tsx server/index.ts)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { io as connect, type Socket } from 'socket.io-client';
import type { Page } from 'playwright';
const { chromium } = createRequire(import.meta.url)('playwright') as typeof import('playwright');

const BASE = process.env.BASE ?? 'http://localhost:4420';
const KEY = process.env.KEY ?? '';
const OUT = process.env.OUT ?? 'docs/memory/shots-graph';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface Delta { nodes: { id: string; label: string; name: string }[]; edges: { type: string; source: string; target: string }[] }

/** Mom says something and waits for Tachi's card. */
async function momAsks(text: string): Promise<{ s: Socket; card?: { payload: { query?: string; matched: string[]; path: Delta } } }> {
  const s = connect(BASE, { transports: ['websocket'], forceNew: true });
  await new Promise(r => s.on('connect', r));
  await new Promise(r => s.emit('hello', { userId: 'mom' }, r));
  let card: { payload: { query?: string; matched: string[]; path: Delta } } | undefined;
  s.on('message:new', (m: { senderId: string; roomId: string; kind: string; payload: never }) => { if (m.roomId === 'room-tachi-mom' && m.kind === 'recall_card') card = m; });
  await new Promise(r => s.emit('message:send', { roomId: 'room-tachi-mom', text, clientId: `c_qa_${Math.random().toString(36).slice(2)}` }, r));
  const t0 = Date.now();
  while (!card && Date.now() - t0 < 10000) await sleep(50);
  return { s, card };
}

async function shot(page: Page, name: string, settle = 600) { await page.waitForTimeout(settle); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); console.log('  shot', name); }

async function main() {
  const report: Record<string, unknown> = {};
  const { s, card } = await momAsks('영감이랑 해운대 갔던 거 기억나?');
  report.recall = card ? { matched: card.payload.matched, path: card.payload.path.nodes.map(n => `${n.label}:${n.name}`), query: card.payload.query } : null;
  console.log('  recall', JSON.stringify(report.recall));

  const full = await (await fetch(`${BASE}/api/graph?key=${KEY}`)).json() as Delta;
  const fam = await (await fetch(`${BASE}/api/graph`)).json() as Delta;
  const summary = (d: Delta) => ({
    nodes: d.nodes.length, edges: d.edges.length,
    labels: Object.fromEntries([...new Set(d.nodes.map(n => n.label))].map(l => [l, d.nodes.filter(n => n.label === l).map(n => n.name)])),
    familyLinks: d.edges.filter(e => e.type === 'FAMILY_OF').length,
    hasHerNode: d.nodes.some(n => n.id === 'self/me'),
  });
  report.fullGraph = summary(full);
  report.familyGraph = summary(fam);
  report.status = await (await fetch(`${BASE}/api/status`)).json();
  console.log('  full  ', JSON.stringify(report.fullGraph));
  console.log('  family', JSON.stringify(report.familyGraph));

  const browser = await chromium.launch();
  const init = 'window.__name = (f) => f;';
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await desk.addInitScript(init);
  const d = await desk.newPage();
  await d.goto(`${BASE}/demo?key=${KEY}`);
  await sleep(3000);
  await d.locator('button.chip', { hasText: '기억 그래프' }).first().click().catch(() => undefined);
  await d.waitForSelector('.dc-graph', { timeout: 15000 }).catch(() => undefined);
  await sleep(2500);
  await shot(d, '01-director-graph');
  const strip = d.locator('.dc-graph');
  if (await strip.count()) { await strip.first().screenshot({ path: path.join(OUT, '02-director-graph-strip.png') }); console.log('  shot 02-director-graph-strip'); }

  const phone = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2 });
  await phone.addInitScript(init);
  const sp = await phone.newPage();
  await sp.goto(`${BASE}/senior?as=mom`);
  await sleep(2500);
  await sp.locator('.sa-tabs button', { hasText: '추억' }).click().catch(() => undefined);
  await sleep(2000);
  const g = sp.locator('.sa-graph').first();
  await g.scrollIntoViewIfNeeded().catch(() => undefined);
  await sleep(1500);
  await g.screenshot({ path: path.join(OUT, '03-senior-album-graph.png') }).catch(() => undefined);
  console.log('  shot 03-senior-album-graph');

  const fp = await desk.newPage();
  await fp.goto(`${BASE}/family?as=jieun`);
  await sleep(3000);
  await fp.locator('button', { hasText: '어머니 소식' }).first().click().catch(() => undefined);
  await sleep(2500);
  await shot(fp, '04-family-mom-panel');
  const mp = fp.locator('.mp-graph');
  if (await mp.count()) { await mp.first().screenshot({ path: path.join(OUT, '05-family-graph-only-shared.png') }); console.log('  shot 05-family-graph-only-shared'); }

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
  s.close();
}

main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
