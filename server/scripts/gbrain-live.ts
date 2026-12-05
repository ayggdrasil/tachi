// Live check of the one-way family sync against a REAL `gbrain serve --http` (not part of `npm test`).
//   TACHI_GBRAIN_URL=http://127.0.0.1:3131/mcp TACHI_GBRAIN_TOKEN=gbrain_... npx tsx server/scripts/gbrain-live.ts
// Boots Tachi in a temp data dir with a throwaway page prefix, then checks on the real brain: the family projection is
// there page for page (with typed links), the private memory is not, sharing adds it and making it private purges it.
// At the end it purges everything it wrote. Tachi itself never reads from GBrain; only this check does.
import '../util/env';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GbrainClient } from '../gbrain/client';
import { fullSlug } from '../gbrain/format';
import { applyMemoryVisibility } from '../orchestrator/core';
import { createApp } from '../orchestrator/app';

const url = process.env.TACHI_GBRAIN_URL;
const token = process.env.TACHI_GBRAIN_TOKEN;
if (!url || !token) { console.error('Set TACHI_GBRAIN_URL and TACHI_GBRAIN_TOKEN first.'); process.exit(2); }
const prefix = `tachi-livecheck-${Date.now().toString(36)}`;

let failures = 0;
const check = (ok: boolean, label: string) => { console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}`); if (!ok) failures++; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const gb = new GbrainClient(url, token);
async function listAll(): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const rows = await gb.call<{ slug: string }[]>('list_pages', { slug_prefix: `${prefix}/`, limit: 100, offset }, 10000);
    out.push(...rows.map(r => r.slug));
    if (rows.length < 100) return out.sort();
  }
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-gbrain-live-'));
const { listen, close, ctx } = await createApp({ port: 0, dataDir, paceMs: 30, quiet: true, locale: 'ko', gbrain: { url, token, prefix, debounceMs: 50 } });
await listen(0);
const sync = ctx.sync!;
const settle = async () => { await sleep(200); await sync.flush(); };
const projection = async () => (await ctx.memory.gbrainPagesAs('kin', prefix)).map(p => fullSlug(prefix, p.slug)).sort();
await settle();
console.log(`gbrain live check: ${url}  prefix=${prefix}/`);
check(sync.status().state === 'ok', `sync healthy (${sync.status().lastError ?? 'ok'})`);

const p0 = await projection();
check(JSON.stringify(await listAll()) === JSON.stringify(p0), `the family projection is there page for page (${p0.length} pages)`);
check(!p0.includes(`${prefix}/memories/mem-wedding-1976`), 'the private wedding is not');
const around = await gb.call<{ link_type?: string }[]>('traverse_graph', { slug: `${prefix}/memories/mem-haeundae-1988`, depth: 1 }, 10000);
check(Array.isArray(around) && around.some(l => l.link_type === 'attended'), 'typed links (attended) exist');

applyMemoryVisibility('mem-wedding-1976', 'family');
await settle();
check((await listAll()).includes(`${prefix}/memories/mem-wedding-1976`), 'shared: the wedding appears');
applyMemoryVisibility('mem-wedding-1976', 'private');
await settle();
check(JSON.stringify(await listAll()) === JSON.stringify(p0), 'private again: purged, back to the first projection');

for (const slug of await listAll()) await gb.call('delete_page', { slug, force: true, purge: true }, 10000);
check((await listAll()).length === 0, 'cleanup: every page under the throwaway prefix purged');
await close();
fs.rmSync(dataDir, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : '\nGBRAIN LIVE OK');
process.exit(failures ? 1 : 0);
