// Meaning search and hybrid recall (P3): int8 vectors in the working set, the background worker, and recall's choices
// (names first, meaning only when they are not enough, ties, time, privacy) — with a deterministic fake embedder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { usersFor } from '../../shared/constants';
import type { Memory } from '../../shared/types';
import { openDb, type Db } from '../db';
import { normalize, quantize } from '../db/vectors';
import { fakeEmbedder, type Embedder } from './embedder';
import { EmbeddingWorker, memoryText } from './embedIndex';
import { BrainGraph } from './graph';
import { MemoryBrain, type BrainHost } from './index';
import { createRecall, looksLikeRemembering } from './recall';
import { timeHint } from './timeHint';

const users = usersFor('ko');
const MEMS = (): Memory[] => [
  { id: 'mem-wedding-1976', ownerId: 'mom', status: 'saved', title: '1976년 가을, 명동성당 결혼식', story: '1976년 가을, 명동성당에서 영수 씨와 결혼식을 올렸다.', summary: '명동성당에서 영수 씨와 올린 가을 결혼식.', year: 1976, season: '가을', place: '서울 명동성당', placeId: 'seoul-myeongdong-cathedral', people: [{ name: '박영수', relation: '남편' }], event: '결혼식', emotions: ['설렘'], tags: ['웨딩드레스'], visibility: 'private', createdAt: '2026-11-05T01:20:00Z' },
  { id: 'mem-haeundae-1988', ownerId: 'mom', status: 'saved', title: '1988년 여름, 해운대 가족 피서', story: '온 가족이 해운대로 피서를 갔다. 민준이는 튜브를 타고 수박을 먹었다.', summary: '튜브와 수박, 온 가족의 해운대 여름.', year: 1988, season: '여름', place: '부산 해운대', placeId: 'busan-haeundae', people: [{ name: '박영수', relation: '남편' }, { name: '김지은', relation: '딸' }], event: '가족여행', emotions: ['즐거움'], tags: ['튜브', '수박'], visibility: 'family', createdAt: '2026-11-20T06:00:00Z' },
  { id: 'mem-graduation-1999', ownerId: 'mom', status: 'saved', title: '1999년 겨울, 지은이 대학 졸업식', story: '신촌에서 지은이의 졸업식이 있었다. 꽃다발을 안겨 주었다.', summary: '학사모를 쓴 딸에게 꽃다발.', year: 1999, season: '겨울', place: '서울 신촌', placeId: 'seoul-sinchon', people: [{ name: '김지은', relation: '딸' }, { name: '박영수', relation: '남편' }], event: '졸업식', emotions: ['뿌듯함'], tags: ['꽃다발'], visibility: 'family', createdAt: '2026-11-20T06:20:00Z' },
];
/** meaning stand-ins: words that share no letters with her memories, mapped onto what they mean */
const SYN = { '파도 소리': '해운대 피서 튜브 수박 여름', '하얀 드레스': '명동성당 결혼식 웨딩드레스 가을' };
const LOOSE = { floor: 0.2, strong: 0.95, lead: 0.05, band: 0.05 };

let dir: string; let db: Db; let mems: Memory[]; let brain: MemoryBrain; let graph: BrainGraph; let gen = 0;
const sources = () => ({ memories: () => mems, page: (s: string) => brain.store.page(s), pages: () => brain.livePages(), gen: () => gen });
function recallWith(embedder: Embedder, mirror?: { deepRecall: () => Promise<never[]> }) {
  return createRecall({
    graph, brain: () => brain, vectors: () => db.vectors, embedder, memories: () => mems, locale: () => 'ko', now: () => new Date('2026-11-26T05:00:00Z'),
    mirror: mirror ? () => mirror as never : undefined, meaning: LOOSE,
  });
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-recall-'));
  db = await openDb(dir, { household: 'recall' });
  mems = MEMS();
  const host: BrainHost = {
    locale: () => 'ko', now: () => new Date('2026-11-26T05:00:00Z'), senior: () => users[0], users: () => users, memories: () => mems, memory: id => mems.find(m => m.id === id),
    viewerLevel: id => (id === 'mom' ? 'all' : 'kin'), sharedWithFamily: m => m.visibility === 'family', seniorMessages: () => [],
  };
  brain = new MemoryBrain(db.brain, host);
  brain.rebuild();
  graph = new BrainGraph(() => db.brain, { locale: () => 'ko', senior: () => users[0], memories: () => mems });
  const w = new EmbeddingWorker(fakeEmbedder(256, SYN), db.vectors, sources());
  w.backfill();
  await w.flush();
});
after(async () => { await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('vectors: int8 keeps the cosine, survives a restart, filters by model and owner', async () => {
  const [a, b] = await fakeEmbedder(256).embed(['해운대 여름 바다', '해운대 겨울 바다']);
  const exact = a.reduce((s, x, i) => s + x * b[i], 0);
  const { vec, scale } = quantize(normalize(a));
  const approx = vec.reduce((s, x, i) => s + x * scale * b[i], 0);
  assert.ok(Math.abs(exact - approx) < 0.01, `${exact} vs ${approx}`);
  assert.equal(db.vectors.count('memory'), 3);
  assert.ok(db.vectors.count('page') >= 5, 'people, places, events, topics');
  assert.ok(!db.vectors.ids('page').some(id => id.startsWith('eras/') || id.startsWith('memories/') || id === 'self/me'), 'eras, memory pages and her own page are not embedded');
  const model = 'fake@256';
  const [q] = await fakeEmbedder(256, SYN).embed(['파도 소리']);
  assert.equal(db.vectors.search('memory', q, { model, limit: 1 })[0].ownerId, 'mem-haeundae-1988');
  assert.deepEqual(db.vectors.search('memory', q, { model: 'other@256' }), [], 'another model never mixes in');
  assert.equal(db.vectors.search('memory', q, { model, ids: new Set(['mem-wedding-1976']) })[0].ownerId, 'mem-wedding-1976');
  await db.flush();
  const again = await openDb(dir, { household: 'recall-copy' }); // a different household sees none of them
  assert.equal(again.vectors.count(), 0);
  await again.close();
  const rows = await db.sql.query<{ n: number; bytes: number }>("select count(*)::int as n, max(length(vec))::int as bytes from embeddings where household_id = 'recall' and kind = 'memory'");
  assert.deepEqual(rows[0], { n: 3, bytes: 256 }, 'one byte per dimension in Postgres');
});

test('worker: only what changed is re-embedded; drafts and deleted pages lose their vector; a reset drops results; no provider, no calls', async () => {
  const e = fakeEmbedder(256, SYN);
  const w = new EmbeddingWorker(e, db.vectors, sources());
  w.backfill();
  await w.flush();
  assert.equal(e.calls, 0, 'nothing changed since the first backfill (content hashes)');
  const before = db.vectors.get('memory', 'mem-haeundae-1988')!.hash;
  mems[1] = { ...mems[1], story: `${mems[1].story} 파라솔도 폈다.` };
  w.touchMemory('mem-haeundae-1988');
  await w.flush();
  assert.equal(e.calls, 1);
  assert.notEqual(db.vectors.get('memory', 'mem-haeundae-1988')!.hash, before);
  assert.equal(w.stats.embedded, 1);
  mems[2] = { ...mems[2], status: 'draft' };
  w.touchMemory('mem-graduation-1999');
  await w.flush();
  assert.equal(db.vectors.get('memory', 'mem-graduation-1999'), undefined, 'a draft has no vector');
  mems[2] = MEMS()[2];
  // a reset while the embedding call is in flight: the results belong to the old household
  w.touchMemory('mem-graduation-1999');
  const slow = new EmbeddingWorker({ ...e, embed: async t => { gen++; return e.embed(t); } }, db.vectors, sources());
  slow.touchMemory('mem-graduation-1999');
  await slow.flush();
  assert.equal(db.vectors.get('memory', 'mem-graduation-1999'), undefined, 'dropped');
  await w.flush();
  assert.ok(db.vectors.get('memory', 'mem-graduation-1999'));
  // no provider: marks wait, nothing is sent, nothing spins
  const off = fakeEmbedder(256);
  const none = new EmbeddingWorker({ ...off, available: () => false }, db.vectors, sources());
  none.backfill();
  await none.flush();
  assert.equal(off.calls, 0);
  assert.ok(none.pending > 0);
  assert.match(memoryText(mems[1]), /부산 해운대, 1988, 여름, 가족여행, 박영수\(남편\), 김지은\(딸\), 튜브, 수박, 즐거움/);
});

test('recall: names that single out a memory need no embedding call; meaning finds what names cannot; unrelated finds nothing', async () => {
  const e = fakeEmbedder(256, SYN);
  const recall = recallWith(e);
  const byName = await recall('해운대 기억나?');
  assert.equal(byName.hits[0].memoryId, 'mem-haeundae-1988');
  assert.equal(byName.hits[0].via, 'graph');
  assert.equal(byName.semanticUsed, false);
  assert.equal(e.calls, 0, 'the ~200 ms call is skipped');
  const byMeaning = await recall('파도 소리 들리던 날');
  assert.equal(byMeaning.semanticUsed, true);
  assert.equal(byMeaning.hits[0].memoryId, 'mem-haeundae-1988');
  assert.equal(byMeaning.hits[0].via, 'semantic');
  assert.match(byMeaning.hits[0].query, /^embeddings\[memory:mem-haeundae-1988\] cosine 0\.\d\d \(fake@256\)/);
  assert.deepEqual(byMeaning.hits[0].path.nodes.map(n => n.label), ['Memory']);
  const dress = await recall('하얀 드레스 입던 날');
  assert.equal(dress.hits[0].memoryId, 'mem-wedding-1976');
  const nothing = await recall('오늘 점심 뭐 먹지');
  assert.deepEqual(nothing.hits, []);
  assert.equal((await recall('해운대', { semantic: 'never' })).semanticUsed, false);
});

test('recall: a name in every memory decides nothing; ties share a rank, so "영감이랑 결혼하던 날" is the wedding', async () => {
  const recall = recallWith(fakeEmbedder(256, SYN));
  const r = await recall('영감이랑 결혼하던 날');
  assert.equal(r.hits[0].memoryId, 'mem-wedding-1976');
  assert.deepEqual(r.lists.links.sort(), ['mem-graduation-1999', 'mem-haeundae-1988', 'mem-wedding-1976'], '영감 → 박영수 → all three');
  assert.ok(r.hits[0].matched.includes('결혼식'), "'결혼하던' reaches 결혼식 (verb ending stripped)");
});

test('recall for family: shared memories only, never her private aliases or brain pages by meaning', async () => {
  const e = fakeEmbedder(256, SYN);
  const recall = recallWith(e);
  const p = brain.store.page('people/김지은')!;
  brain.store.putPage({ ...p, aliases: [...p.aliases, '우리 강아지'] });
  const shared = mems.filter(m => m.visibility === 'family').map(m => m.id);
  const hers = await recall('우리 강아지 졸업하던 날', { semantic: 'never' });
  assert.equal(hers.hits[0].memoryId, 'mem-graduation-1999');
  const fam = await recall('우리 강아지 기억나', { level: 'kin', visibleMemoryIds: shared, semantic: 'never' });
  assert.ok(!fam.hits.some(h => h.matched.includes('김지은') && h.query.includes("as '우리 강아지'")), 'no private alias for family');
  const wedding = await recall('하얀 드레스 입던 날', { level: 'kin', visibleMemoryIds: shared });
  assert.ok(!wedding.hits.some(h => h.memoryId === 'mem-wedding-1976'), 'a private memory never surfaces, even by meaning');
  assert.deepEqual(wedding.lists.links, [], 'no brain pages for family');
});

test('recall: time phrases rank, a said year demotes the rest; the GBrain mirror only when nothing else is found', async () => {
  const mirrorCalls: string[] = [];
  const recall = recallWith(fakeEmbedder(256, SYN), { deepRecall: async () => { mirrorCalls.push('x'); return []; } });
  const r = await recall('영감이랑 1999년에', { semantic: 'never' });
  assert.equal(r.time?.label, '1999년');
  assert.equal(r.hits[0].memoryId, 'mem-graduation-1999');
  const young = await recall('젊었을 때 영감이랑', { semantic: 'never' });
  assert.equal(young.time?.explicit, false);
  assert.ok(young.time!.from <= 1976 && young.time!.to >= 1976, `${young.time?.from}-${young.time?.to}`);
  assert.deepEqual(young.hits.slice(0, 2).map(h => h.memoryId).sort(), ['mem-haeundae-1988', 'mem-wedding-1976'], '18–40: the wedding and the 해운대 summer');
  assert.equal(young.hits.at(-1)?.memoryId, 'mem-graduation-1999', 'she was 51 at the graduation');
  assert.equal(mirrorCalls.length, 0);
  await recall('오늘 점심 뭐 먹지');
  assert.equal(mirrorCalls.length, 1);
});

test('time phrases and remembering', () => {
  assert.deepEqual(timeHint('1988년 여름에'), { from: 1988, to: 1988, explicit: true, label: '1988년' });
  assert.deepEqual(timeHint('80년대에 갔던'), { from: 1980, to: 1989, explicit: true, label: '80년대' });
  assert.deepEqual(timeHint('1970년대 결혼'), { from: 1970, to: 1979, explicit: true, label: '1970년대' });
  assert.deepEqual(timeHint('back in the 60s', {}), { from: 1960, to: 1969, explicit: true, label: 'the 60s' });
  assert.equal(timeHint('어렸을 때', {}), undefined, 'needs her age');
  assert.deepEqual(timeHint('어렸을 때 살던 집', { birthYear: 1948, nowYear: 2026 }), { from: 1948, to: 1960, explicit: false, label: '어렸을 때' });
  assert.equal(timeHint('오늘 날씨'), undefined);
  for (const t of ['해운대 기억나?', '그때 참 좋았지', '옛날에 살던 집', 'do you remember the beach', '영감이랑 갔던 데']) assert.ok(looksLikeRemembering(t), t);
  for (const t of ['오늘 날씨 좋네', '약 먹었어', 'what time is it']) assert.ok(!looksLikeRemembering(t), t);
});
