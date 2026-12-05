// GBrain as an export / one-way sync target (P5): the format, the zip, the export bundle (hers vs the family's), and the
// sync against a fake `gbrain serve --http` that enforces what a real one does (lowercased slugs, revision_required,
// declared link types, add_link needs both pages, soft delete vs purge, paging). Tachi never reads memories back.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { crc32, inflateRawSync } from 'node:zlib';
import { after, before, test } from 'node:test';
import { usersFor } from '../../shared/constants';
import type { Memory } from '../../shared/types';
import { WriteQueue } from '../db/queue';
import { nullSql } from '../db/sql';
import { MemoryBrain, type BrainHost } from '../memory/index';
import { slugSegment } from '../memory/slug';
import { BrainStore } from '../memory/store';
import { zip } from '../util/zip';
import { GbrainClient, parseRpcResponse } from './client';
import { gbrainBundle } from './export';
import { GBRAIN_LINK_TYPES, brainLinkType, cleanPrefix, fullSlug } from './format';
import { GbrainSync, type SyncMemo } from './sync';

const DECLARED = new Set(['partner_of', 'relates_to', 'mentions', 'discusses', 'owes_to', 'awaiting_reply_from', 'founded', 'works_at', 'invested_in', 'advises', 'sourced_from', 'derived_from', 'supersedes', 'redirects_to', 'attended', 'authored', 'attributed_to']);

// ── fake gbrain ──
interface Page { content: string; deleted: boolean }
const pages = new Map<string, Page>();
const links: { from: string; to: string; link_type: string; context?: string }[] = [];
const calls: { tool: string; args: Record<string, unknown> }[] = [];
let down = false;
let server: http.Server;
let url = '';

function toolError(code: string, message: string) { return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: code, code, message }) }] }; }
function ok(body: unknown) { return { content: [{ type: 'text', text: JSON.stringify(body) }] }; }

/** Parameters each tool declares on gbrain 0.60 (subset we may send); a real server refuses anything else on writes. */
const PARAMS: Record<string, string[]> = {
  list_pages: ['type', 'tag', 'limit', 'offset', 'updated_after', 'updated_after_slug', 'sort', 'include_deleted', 'slug_prefix', 'where', 'source_id', 'source_ids'],
  put_page: ['source_id', 'expected_revision', 'force', 'request_id', 'content_origin', 'slug', 'content', 'allow_empty', 'allow_shrink', 'drop_timeline', 'wait_ms', 'reason'],
  delete_page: ['source_id', 'expected_revision', 'force', 'request_id', 'slug', 'purge'],
  add_link: ['request_id', 'from', 'to', 'link_type', 'context', 'link_source', 'valid_from', 'valid_until'],
};

function handle(tool: string, a: Record<string, unknown>) {
  const unknown = Object.keys(a).filter(k => !PARAMS[tool]?.includes(k));
  if (!PARAMS[tool]) return toolError('unknown_tool', tool);
  if (unknown.length) return toolError('invalid_params', `${unknown.join(',')} not declared in the ${tool} tool schema`);
  const slug = typeof a.slug === 'string' ? a.slug.toLowerCase() : '';
  switch (tool) {
    case 'list_pages': {
      const pre = String(a.slug_prefix ?? '');
      const off = Number(a.offset ?? 0);
      return ok([...pages].filter(([s, p]) => !p.deleted && s.startsWith(pre)).sort(([x], [y]) => x.localeCompare(y)).slice(off, off + Number(a.limit ?? 50)).map(([s]) => ({ slug: s })));
    }
    case 'put_page':
      if (pages.has(slug) && !a.force) return toolError('revision_required', 'The page already exists; an expected revision is required.');
      pages.set(slug, { content: String(a.content), deleted: false });
      return ok({ slug, status: 'created_or_updated' });
    case 'delete_page': {
      if (a.purge) { pages.delete(slug); for (let i = links.length - 1; i >= 0; i--) if (links[i].from === slug || links[i].to === slug) links.splice(i, 1); return ok({ slug, status: 'purged' }); }
      const p = pages.get(slug); if (p) p.deleted = true; return ok({ slug, status: 'soft_deleted' });
    }
    case 'add_link': {
      const from = String(a.from).toLowerCase(), to = String(a.to).toLowerCase();
      if (!DECLARED.has(String(a.link_type))) return toolError('invalid_params', `link type '${a.link_type}' is not declared`);
      for (const s of [from, to]) if (!pages.get(s) || pages.get(s)!.deleted) return toolError('page_not_found', `add_link to page "${s}" was not found`);
      if (!links.some(l => l.from === from && l.to === to && l.link_type === a.link_type)) links.push({ from, to, link_type: String(a.link_type), context: a.context as string });
      return ok({ status: 'ok' });
    }
  }
  return toolError('unknown_tool', tool);
}

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      if (down) { res.writeHead(503).end(); return; }
      if (req.headers.authorization !== 'Bearer test-token') { res.writeHead(401).end(); return; }
      const msg = JSON.parse(body) as { id: number; params: { name: string; arguments: Record<string, unknown> } };
      calls.push({ tool: msg.params.name, args: msg.params.arguments });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: handle(msg.params.name, msg.params.arguments) })}\n\n`);
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});
after(() => { server.close(); });

// ── a small brain: one shared memory, one private one, and whatever she says to Tachi ──
const users = usersFor('ko');
const MEMS = (): Memory[] => [
  { id: 'mem-haeundae-1988', ownerId: 'mom', status: 'saved', title: '1988년 여름, 해운대 가족 피서', story: '온 가족이 해운대로 피서를 갔다.', summary: '해운대의 여름.', year: 1988, season: '여름', place: '부산 해운대', placeId: 'busan-haeundae', people: [{ name: '박영수', relation: '남편' }, { name: '김지은', relation: '딸' }], event: '가족여행', emotions: [], tags: [], visibility: 'family', photoUrl: '/uploads/capability-secret.jpg', createdAt: '2026-11-20T06:00:00Z' },
  { id: 'mem-picnic-1965', ownerId: 'mom', status: 'saved', title: '1965년 봄, 남산 소풍', story: '고향 친구 최정숙이랑 남산에 소풍을 갔다.', summary: '남산 소풍.', year: 1965, season: '봄', place: '서울 남산', people: [{ name: '최정숙', relation: '친구' }], event: '소풍', emotions: [], tags: [], visibility: 'private', createdAt: '2026-11-05T01:20:00Z' },
];

function family(o: { retryMs?: number; token?: string; memo?: { v?: SyncMemo }; offline?: boolean } = {}) {
  const mems = MEMS();
  let clock = new Date('2026-11-26T05:00:00Z');
  let sync: GbrainSync | undefined;
  const host: BrainHost = {
    locale: () => 'ko', now: () => clock, senior: () => users[0], users: () => users, memories: () => mems, memory: id => mems.find(m => m.id === id),
    viewerLevel: id => (id === 'mom' ? 'all' : id === 'jieun' ? 'kin' : 'none'), sharedWithFamily: m => m.visibility === 'family' && m.status === 'saved',
    seniorMessages: () => [],
    // what the app does (memoryBrain.syncFamily) — except that here even her conversation is handed over, to prove it writes nothing
    onChange: slugs => { if (!o.offline) sync?.changed(slugs); },
  };
  const brain = new MemoryBrain(new BrainStore(new WriteQueue(nullSql()), 't'), host);
  brain.rebuild();
  const memo = o.memo ?? {};
  sync = new GbrainSync({ url, token: o.token ?? 'test-token', prefix: 'Tachi', timeoutMs: 1000 }, {
    all: prefix => brain.gbrainPagesAs('kin', prefix),
    some: (slugs, prefix) => brain.gbrainPagesFor('kin', slugs, prefix),
  }, { get: () => memo.v, set: v => { memo.v = v; } }, { debounceMs: 5, retryMs: o.retryMs ?? 60_000 });
  let n = 0;
  const say = (text: string) => { clock = new Date(clock.getTime() + 60_000); brain.ingestMessage({ text, msgId: `m${++n}`, userId: 'mom', at: clock.toISOString() }); brain.settle(); };
  return { brain, mems, sync, say, memo };
}
const reset = () => { pages.clear(); links.length = 0; calls.length = 0; down = false; };
const writes = () => calls.filter(c => c.tool !== 'list_pages').length;
const remote = () => [...pages].filter(([, p]) => !p.deleted).map(([s]) => s).sort();

/** A minimal ZIP reader (central directory → entries), checking every CRC. */
function unzip(buf: Buffer): Map<string, string> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const n = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = new Map<string, string>();
  for (let i = 0; i < n; i++) {
    assert.equal(buf.readUInt32LE(at), 0x02014b50);
    assert.equal(buf.readUInt16LE(at + 8) & 0x0800, 0x0800, 'UTF-8 names');
    const method = buf.readUInt16LE(at + 10), crc = buf.readUInt32LE(at + 16), size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(body) : body;
    assert.equal(crc32(data), crc, `${name}: CRC`);
    out.set(name, data.toString('utf8'));
    at += 46 + nameLen;
  }
  return out;
}

// ── format ──
test('slugs, prefixes and link types follow GBrain', () => {
  assert.equal(slugSegment('경주 불국사'), '경주-불국사');
  assert.equal(slugSegment('mem-AbC12xyz'), 'mem-abc12xyz');
  assert.equal(slugSegment('  (어머님) 친구!! '), '어머님-친구');
  assert.match(slugSegment('!!!'), /^x[0-9a-f]+$/);
  assert.equal(cleanPrefix('Tachi/Mom '), 'tachi/mom');
  assert.equal(fullSlug('tachi', 'people/박영수'), 'tachi/people/박영수');
  assert.equal(fullSlug('', 'memories/Mem-X'), 'memories/mem-x');
  for (const t of GBRAIN_LINK_TYPES) assert.ok(DECLARED.has(t), `${t} must be declared in gbrain-base-v2`);
  for (const t of ['appears_in', 'took_place_at', 'in_era', 'about', 'family_of', 'knows', 'mentions', 'supersedes', 'redirects_to']) assert.ok(DECLARED.has(brainLinkType(t)), `${t} → declared`);
  assert.equal(brainLinkType('family_of', '남편'), 'partner_of');
  assert.equal(brainLinkType('family_of', '딸'), 'relates_to');
  assert.equal(brainLinkType('about'), 'discusses');
});

test('MCP responses: SSE (multi-line data) and plain JSON', () => {
  assert.deepEqual(parseRpcResponse('event: message\ndata: {"jsonrpc":"2.0",\ndata: "id":3,"result":{}}\n\n', 3).id, 3);
  assert.deepEqual(parseRpcResponse('{"jsonrpc":"2.0","id":4,"result":{}}', 4).id, 4);
  assert.throws(() => parseRpcResponse('event: message\ndata: {"id":1}\n\n', 2), /unreadable/);
});

test('zip: deflated and stored entries, UTF-8 names, CRCs', () => {
  const files = unzip(zip([{ path: 'people/박영수.md', data: '# 박영수\n'.repeat(50) }, { path: 'a.json', data: '{}' }, { path: 'bin', data: Buffer.from([0, 1, 2, 3]) }]));
  assert.deepEqual([...files.keys()], ['people/박영수.md', 'a.json', 'bin']);
  assert.equal(files.get('people/박영수.md'), '# 박영수\n'.repeat(50));
  assert.equal(files.get('a.json'), '{}');
});

// ── export ──
test('export: hers holds everything, the family bundle only what the family sees in /brain', async () => {
  const { brain } = family({ offline: true });
  brain.ingestMessage({ text: '영감은 수박을 참 좋아했어', msgId: 'm1', userId: 'mom', at: '2026-11-26T05:01:00Z' });
  brain.settle();
  const at = new Date(2026, 11, 5, 14, 10);
  const hers = gbrainBundle(await brain.gbrainPagesAs('all'), { scope: 'all', seniorName: users[0].name, locale: 'ko', at });
  const fam = gbrainBundle(await brain.gbrainPagesAs('kin'), { scope: 'family', seniorName: users[0].name, locale: 'ko', at });
  assert.equal(fam.name, 'tachi-brain-family-20261205.zip');
  const H = unzip(hers.zip), F = unzip(fam.zip);
  const all = (m: Map<string, string>) => [...m.values()].join('\n');
  assert.ok(H.has('memories/mem-picnic-1965.md') && H.has('people/최정숙.md') && all(H).includes('수박'), 'her bundle: the private memory, its people, what she told Tachi');
  assert.ok(!F.has('memories/mem-picnic-1965.md') && !F.has('people/최정숙.md'), 'family bundle: no private memory, no one known only from it');
  assert.ok(!all(F).includes('수박') && !all(F).includes('최정숙'), 'family bundle: nothing from her conversation or the private memory, anywhere');
  assert.ok(!all(H).includes('capability-secret') && !all(F).includes('capability-secret'), 'photo capability URLs never leave Tachi');
  // every page file is exactly what the family's /brain shows for that page
  for (const [name, md] of F) {
    if (!name.endsWith('.md') || name === 'README.md') continue;
    assert.equal(md, (await brain.viewAs(name.slice(0, -3), 'jieun'))?.markdown, `${name} = the family's own view`);
  }
  assert.match(F.get('memories/mem-haeundae-1988.md')!, /^---\ntitle: "1988년 여름, 해운대 가족 피서"\ntype: "note"\ntachi_kind: "memory"/);
  assert.match(F.get('memories/mem-haeundae-1988.md')!, /\n---\n\n- \*\*\d{4}-\d{2}-\d{2}\*\* \| /, 'compiled truth, the --- line, the timeline');
  const manifest = JSON.parse(F.get('manifest.json')!);
  assert.equal(manifest.format, 'gbrain-markdown');
  assert.equal(manifest.scope, 'family');
  assert.equal(manifest.pages, [...F.keys()].filter(k => k.endsWith('.md') && k !== 'README.md').length);
  const L = JSON.parse(F.get('links.json')!) as { from: string; to: string; type: string; tachi_type: string }[];
  assert.ok(L.length > 0 && L.every(l => DECLARED.has(l.type) && F.has(`${l.from}.md`) && F.has(`${l.to}.md`)), 'typed links, declared, between pages in the bundle');
  assert.ok(L.some(l => l.from === 'people/박영수' && l.to === 'memories/mem-haeundae-1988' && l.type === 'attended'));
  assert.match(F.get('README.md')!, /가족에게 공유된 기억만/);
  assert.match(H.get('README.md')!, /전체/);
  assert.equal(fam.pages, manifest.pages);
});

// ── sync ──
test('sync: the family projection lands as GBrain pages + typed links; her conversation writes nothing', async () => {
  reset();
  const { brain, sync, say } = family();
  say('영감은 수박을 참 좋아했어');
  sync.reconcile();
  await sync.flush();
  assert.equal(sync.status().state, 'ok', sync.status().lastError ?? '');
  const fam = await brain.gbrainPagesAs('kin', 'tachi');
  assert.deepEqual(remote(), fam.map(p => fullSlug('tachi', p.slug)).sort(), 'exactly the family projection, under tachi/');
  assert.equal(sync.status().pages, fam.length);
  assert.ok(!remote().some(s => s.includes('최정숙') || s.includes('picnic')), 'no private memory');
  assert.ok(![...pages.values()].some(p => p.content.includes('수박')), 'nothing she said to Tachi');
  assert.match(pages.get('tachi/memories/mem-haeundae-1988')!.content, /\]\(tachi\/(people|places|eras|events)\//, 'markdown links point inside the prefix');
  assert.ok(links.some(l => l.from === 'tachi/people/박영수' && l.to === 'tachi/memories/mem-haeundae-1988' && l.link_type === 'attended'));
  assert.ok(links.some(l => l.link_type === 'partner_of' && l.from === 'tachi/people/박영수'), 'her husband is a partner');
  assert.ok(calls.filter(c => c.tool === 'delete_page').length === 0);

  calls.length = 0;
  say('영감이 젊을 때 부산 해운대에서 수영을 잘했어'); // about a shared memory's people and place — still her conversation
  say('지은이는 어릴 때 겁이 많았지');
  await sync.flush();
  assert.equal(writes(), 0, 'her conversation is not in the projection: not one write (not even a timestamp)');
  assert.ok(![...pages.values()].some(p => /수박|수영|겁이/.test(p.content)));
  sync.stop();
});

test('sync: sharing adds pages, making it private again or deleting it purges them there (no soft delete)', async () => {
  reset();
  const { brain, mems, sync } = family();
  sync.reconcile();
  await sync.flush();
  const before = remote();

  mems[1] = { ...mems[1], visibility: 'family' };
  brain.notifyAround('memories/mem-picnic-1965', 'visibility');
  await sync.flush();
  assert.ok(remote().includes('tachi/memories/mem-picnic-1965') && remote().includes('tachi/people/최정숙'), 'shared: the memory and her friend appear');
  assert.ok(links.some(l => l.from === 'tachi/people/최정숙' && l.to === 'tachi/memories/mem-picnic-1965'));
  assert.deepEqual(remote(), (await brain.gbrainPagesAs('kin', 'tachi')).map(p => fullSlug('tachi', p.slug)).sort());

  mems[1] = { ...mems[1], visibility: 'private' };
  brain.notifyAround('memories/mem-picnic-1965', 'visibility');
  await sync.flush();
  assert.deepEqual(remote(), before, 'private again: back to exactly what it was');
  assert.ok(!pages.has('tachi/memories/mem-picnic-1965') && !pages.has('tachi/people/최정숙'), 'purged, not soft-deleted');
  assert.ok(calls.filter(c => c.tool === 'delete_page').every(c => c.args.purge === true));
  assert.ok(!links.some(l => l.to.includes('최정숙') || l.from.includes('최정숙') || l.to.includes('picnic')), 'no link left pointing at them');
  for (const l of links) assert.ok(pages.has(l.from) && pages.has(l.to), `link ${l.from} → ${l.to} joins two live pages`);

  // deleting the shared memory (what forget.ts does: the record goes, the brain forgets, the sync follows)
  mems.splice(0, 1);
  const f = brain.forgetMemory('mem-haeundae-1988');
  sync.changed([...f.deleted, ...f.touched]);
  await sync.flush();
  assert.ok(!pages.has('tachi/memories/mem-haeundae-1988'), 'a deleted memory is purged from the family brain too');
  assert.deepEqual(remote(), (await brain.gbrainPagesAs('kin', 'tachi')).map(p => fullSlug('tachi', p.slug)).sort());
  for (const l of links) assert.ok(pages.has(l.from) && pages.has(l.to));
  sync.stop();
});

test('sync: a full pass repairs the family brain (missing page rewritten, stray page purged, others untouched)', async () => {
  reset();
  const { sync, memo } = family();
  sync.reconcile();
  await sync.flush();
  pages.delete('tachi/self/me');
  pages.set('tachi/people/someone-old', { content: '# old', deleted: false });
  pages.set('notes/mine', { content: '# the family’s own page', deleted: false });
  sync.reconcile();
  await sync.flush();
  assert.ok(pages.has('tachi/self/me'), 'removed there by hand: written again');
  assert.ok(!pages.has('tachi/people/someone-old'), 'a stray page under tachi/ is purged');
  assert.ok(pages.has('notes/mine'), 'nothing outside tachi/ is touched');

  // a restart with the remembered hashes: nothing to write
  calls.length = 0;
  const again = family({ memo });
  again.sync.reconcile();
  await again.sync.flush();
  assert.equal(writes(), 0, 'after a restart, an unchanged projection costs one listing and no writes');
  sync.stop(); again.sync.stop();
});

test('sync: a down or unauthorized brain never breaks Tachi, and it catches up when it answers again', async () => {
  reset();
  const bad = family({ token: 'wrong' });
  bad.sync.reconcile();
  await bad.sync.flush();
  assert.equal(bad.sync.status().state, 'error');
  assert.match(bad.sync.status().lastError ?? '', /HTTP 401/);
  bad.sync.stop();

  reset();
  down = true;
  const { sync, brain } = family({ retryMs: 40 });
  const t = Date.now();
  sync.reconcile();
  await sync.flush();
  assert.equal(sync.status().state, 'error');
  assert.ok(Date.now() - t < 2000);
  assert.ok((await brain.gbrainPagesAs('kin')).length > 0, 'the brain itself is unaffected');
  down = false;
  for (let i = 0; i < 100 && sync.status().state !== 'ok'; i++) { await new Promise(r => setTimeout(r, 20)); await sync.flush(); }
  assert.equal(sync.status().state, 'ok', 'retried on its own');
  assert.deepEqual(remote(), (await brain.gbrainPagesAs('kin', 'tachi')).map(p => fullSlug('tachi', p.slug)).sort());
  sync.stop();
});

test('the client sends only declared parameters', async () => {
  reset();
  const c = new GbrainClient(url, 'test-token');
  await c.call('put_page', { slug: 'tachi/x', content: '# x', force: true, reason: 'test' }, 1000);
  await assert.rejects(c.call('put_page', { slug: 'tachi/x', content: '# x', bogus: 1 }, 1000), /not declared/);
});
