// GBrain as an export / one-way sync target, end to end (P5).   TACHI_LOCALE=ko npx tsx server/scripts/gbrain.test.ts
// A real app (Postgres, family views) with a fake family-owned GBrain: the family projection lands there and follows
// sharing, privacy and deletion; her conversation writes nothing; "내려받기" gives her everything and the family only
// their projection, through a one-time link, with an audit row. Tachi never reads anything back from GBrain.
import '../util/env';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { inflateRawSync } from 'node:zlib';
import { io as connect, type Socket } from 'socket.io-client';
import { SENIOR_ROOM_ID, TACHI_ID } from '../../shared/constants';
import type { Bootstrap, ClientToServerEvents, Message, ServerToClientEvents } from '../../shared/types';
import { createApp } from '../orchestrator/app';
import { prepareBrainExport } from '../orchestrator/brainExport';
import { fullSlug } from '../gbrain/format';

type S = Socket<ServerToClientEvents, ClientToServerEvents>;
let failures = 0;
const check = (ok: unknown, label: string) => { console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}`); if (!ok) failures++; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ── a fake family-owned GBrain (the tools the sync uses) ──
const pages = new Map<string, string>();
const links: { from: string; to: string; type: string }[] = [];
let writes = 0;
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    if (req.headers.authorization !== 'Bearer family-token') { res.writeHead(401).end(); return; }
    const { id, params: { name, arguments: a } } = JSON.parse(body) as { id: number; params: { name: string; arguments: Record<string, unknown> } };
    const slug = String(a.slug ?? '').toLowerCase();
    let out: unknown = { status: 'ok' };
    if (name !== 'list_pages') writes++;
    if (name === 'list_pages') { const off = Number(a.offset ?? 0); out = [...pages.keys()].filter(s => s.startsWith(String(a.slug_prefix))).sort().slice(off, off + Number(a.limit)).map(s => ({ slug: s })); }
    else if (name === 'put_page') pages.set(slug, String(a.content));
    else if (name === 'delete_page') { pages.delete(slug); for (let i = links.length - 1; i >= 0; i--) if (links[i].from === slug || links[i].to === slug) links.splice(i, 1); }
    else if (name === 'add_link') links.push({ from: String(a.from), to: String(a.to), type: String(a.link_type) });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out) }] } }));
  });
});

async function client(url: string, id: string): Promise<{ sock: S; msgs: Message[] }> {
  const sock = connect(url, { transports: ['websocket'], forceNew: true }) as S;
  const msgs: Message[] = [];
  sock.on('message:new', m => msgs.push(m));
  await new Promise<void>(r => sock.on('connect', () => r()));
  await new Promise<Bootstrap>((res, rej) => sock.emit('hello', { userId: id }, b => ('error' in b ? rej(new Error(b.error)) : res(b))));
  return { sock, msgs };
}
type Ticket = { url: string; name: string; scope: 'all' | 'family'; pages: number; links: number; bytes: number };
const exportAs = (s: S) => new Promise<Ticket | { error: string }>(r => s.emit('brain:export', {}, r));
function unzip(buf: Buffer): Map<string, string> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = buf.readUInt32LE(end + 16);
  const out = new Map<string, string>();
  for (let i = 0, n = buf.readUInt16LE(end + 10); i < n; i++) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + size);
    out.set(name, (method === 8 ? inflateRawSync(body) : body).toString('utf8'));
    at += 46 + nameLen;
  }
  return out;
}

async function main() {
  await new Promise<void>(r => fake.listen(0, '127.0.0.1', () => r()));
  const gbUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/mcp`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-gbrain-'));
  const { listen, close, ctx } = await createApp({ port: 0, dataDir, paceMs: 20, quiet: true, book: { tickMs: 0 }, gbrain: { url: gbUrl, token: 'family-token', prefix: 'tachi', debounceMs: 20 } });
  const url = `http://localhost:${await listen(0)}`;
  const sync = ctx.sync!;
  const projection = async () => (await ctx.memory.gbrainPagesAs('kin', 'tachi')).map(p => fullSlug('tachi', p.slug)).sort();
  const settle = async () => { await sleep(80); await sync.flush(); };

  // ── on boot: the family projection, nothing else ──
  await settle();
  check(sync.status().state === 'ok', `the sync is healthy (${sync.status().state}${sync.status().lastError ? `: ${sync.status().lastError}` : ''})`);
  const p0 = await projection();
  check(JSON.stringify([...pages.keys()].sort()) === JSON.stringify(p0) && p0.length > 5, `the family's GBrain holds exactly their projection (${p0.length} pages, ${links.length} links)`);
  check(!pages.has('tachi/memories/mem-wedding-1976'), 'the private wedding is not there');
  check(links.some(l => l.type === 'attended') && links.some(l => l.type === 'partner_of'), 'typed links (attended, partner_of)');
  const status = await (await fetch(`${url}/api/status`)).json() as { memorySync?: { state: string; pages: number } };
  check(status.memorySync?.state === 'ok' && status.memorySync.pages === p0.length, `/api/status reports the sync (${JSON.stringify(status.memorySync)})`);

  const mom = await client(url, 'mom');
  const jieun = await client(url, 'jieun');

  // ── her conversation: the brain learns, the family's GBrain does not move ──
  const w0 = writes;
  const seen = mom.msgs.length;
  mom.sock.emit('message:send', { roomId: SENIOR_ROOM_ID, text: '영감은 젊을 때 목수였어. 손재주가 참 좋았지', clientId: 'c_gb_1' }, () => undefined);
  for (let i = 0; i < 200 && !mom.msgs.slice(seen).some(m => m.senderId === TACHI_ID); i++) await sleep(25);
  await settle();
  check(ctx.memory.store.allEntries().some(e => e.quote?.includes('목수')), 'the brain learned it');
  check(writes === w0, `…and the family's GBrain got no write at all (${writes - w0})`);
  check(![...pages.values()].some(c => c.includes('목수')), 'nothing she said is there');

  // ── sharing, privacy, deletion ──
  mom.sock.emit('memory:visibility', { memoryId: 'mem-wedding-1976', visibility: 'family' });
  await sleep(300); await settle();
  check(pages.has('tachi/memories/mem-wedding-1976'), 'she shares the wedding: it appears there');
  check(JSON.stringify([...pages.keys()].sort()) === JSON.stringify(await projection()), '…and the GBrain equals the projection again');
  mom.sock.emit('memory:visibility', { memoryId: 'mem-wedding-1976', visibility: 'private' });
  await sleep(300); await settle();
  check(!pages.has('tachi/memories/mem-wedding-1976'), 'private again: purged there');
  check(JSON.stringify([...pages.keys()].sort()) === JSON.stringify(p0), '…back to exactly the first projection');
  const del = await new Promise<{ ok: true } | { error: string }>(r => mom.sock.emit('memory:delete', { memoryId: 'mem-haeundae-1988' }, r));
  await settle();
  check('ok' in del && !pages.has('tachi/memories/mem-haeundae-1988'), 'she deletes the 해운대 memory: purged from the family brain');
  check(JSON.stringify([...pages.keys()].sort()) === JSON.stringify(await projection()), '…which still equals the projection');
  check(links.every(l => pages.has(l.from) && pages.has(l.to)), 'no link points at a page that is gone');

  // ── 내려받기 ──
  const famT = await exportAs(jieun.sock);
  check('url' in famT && famT.scope === 'family', `the family gets their projection (${'url' in famT ? `${famT.pages} pages, ${famT.bytes} bytes` : famT.error})`);
  const famZip = 'url' in famT ? Buffer.from(await (await fetch(`${url}${famT.url}`)).arrayBuffer()) : Buffer.alloc(0);
  const F = unzip(famZip);
  const famPages = [...F.keys()].filter(k => k.endsWith('.md') && k !== 'README.md').map(k => k.slice(0, -3)).sort();
  check(JSON.stringify(famPages.map(s => fullSlug('tachi', s))) === JSON.stringify(await projection()), 'the bundle is page for page the family projection');
  check(!F.has('memories/mem-wedding-1976.md') && ![...F.values()].some(c => c.includes('목수')), 'no private memory, nothing from her conversation');
  check(JSON.parse(F.get('manifest.json') ?? '{}').scope === 'family' && /가족에게 공유된 기억만/.test(F.get('README.md') ?? ''), 'manifest and README say what it is');
  const again = 'url' in famT ? await fetch(`${url}${famT.url}`) : undefined;
  check(again?.status === 404, 'the link works once');
  const momT = await exportAs(mom.sock);
  const M = 'url' in momT ? unzip(Buffer.from(await (await fetch(`${url}${momT.url}`)).arrayBuffer())) : new Map<string, string>();
  check('url' in momT && momT.scope === 'all' && M.has('memories/mem-wedding-1976.md') && [...M.values()].some(c => c.includes('목수')), 'hers holds everything (the private wedding, what she told Tachi)');
  check(await prepareBrainExport('stranger') === null, 'anyone else gets nothing');
  await ctx.db.flush();
  const audit = await ctx.db.audit.list(20);
  const rows = audit.filter(r => r.action === 'brain.export');
  check(rows.some(r => r.actor === 'jieun' && r.target === 'family') && rows.some(r => r.actor === 'mom' && r.target === 'all'), `the audit log has who exported which scope (${rows.length} rows)`);
  check(!JSON.stringify(rows).includes('해운대') && !JSON.stringify(rows).includes('목수'), '…never any content');

  mom.sock.close(); jieun.sock.close();
  await close();
  fake.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nGBRAIN EXPORT + SYNC OK');
  process.exit(failures ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
