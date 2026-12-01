// The memory graph is a view of the memory brain + the record (server/memory/graph.ts): one node per brain page (aliases
// and merges collapsed), edges from what each saved memory says, family links to her, privacy-aware search.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usersFor } from '../../shared/constants';
import type { Memory } from '../../shared/types';
import { BrainGraph } from '../memory/graph';
import { MemoryBrain, type BrainHost } from '../memory/index';
import { BrainStore } from '../memory/store';
import { WriteQueue } from '../db/queue';
import type { Sql } from '../db/sql';

const SINK: Sql = { kind: 'pglite', query: async () => [], exec: async () => undefined, transaction: async fn => fn({ query: async () => [] }), lockHousehold: async () => true, close: async () => undefined };

const m1: Memory = {
  id: 'm1', ownerId: 'mom', title: '1984년 봄, 경주 불국사 가족여행', story: '다보탑 앞에서 사진을 찍는데 민준이가 도망가서 한참 웃었어요.', summary: '가족과 불국사에 갔어요.',
  year: 1984, era: '1980년대', season: '봄', place: '경주 불국사', placeId: 'gyeongju-bulguksa',
  people: [{ name: '박영수', relation: '남편' }, { name: '김지은', relation: '딸' }], event: '가족여행', emotions: ['즐거움', '그리움'], tags: ['다보탑', '벚꽃'],
  visibility: 'family', status: 'saved', createdAt: '2026-11-09T01:00:00.000Z',
};
const m2: Memory = {
  id: 'm2', ownerId: 'mom', title: '1988년 여름, 해운대', story: '튜브 타고 바다에서 놀았어요.', summary: '해운대 피서.', year: 1988, era: '1980년대', season: '여름',
  place: '해운대', placeId: 'busan-haeundae', people: [{ name: '영감', relation: '남편' }], event: '피서', emotions: ['행복'], tags: ['튜브'],
  visibility: 'private', status: 'saved', createdAt: '2026-11-09T02:00:00.000Z',
};
const draft: Memory = { ...m2, id: 'd1', title: '쓰는 중', status: 'draft', place: '제주', placeId: undefined, people: [] };

function setup(mems: Memory[] = [m1, m2, draft]) {
  const users = usersFor('ko');
  const list = [...mems];
  const host: BrainHost = {
    locale: () => 'ko', now: () => new Date('2026-11-26T05:00:00Z'), senior: () => users[0], users: () => users,
    memories: () => list, memory: id => list.find(m => m.id === id),
    viewerLevel: id => (id === 'mom' ? 'all' : 'kin'), sharedWithFamily: m => m.visibility === 'family',
    seniorMessages: () => [],
  };
  const brain = new MemoryBrain(new BrainStore(new WriteQueue(SINK), 'test'), host);
  brain.rebuild();
  const graph = new BrainGraph(() => brain.store, { locale: () => 'ko', senior: () => users[0], memories: () => list });
  return { brain, graph, list, users };
}

test('nodes are brain pages: one node per person/place/era, the alias she used lands on the named person', () => {
  const { graph } = setup();
  const d1 = graph.memoryDelta(m1);
  assert.ok(d1.nodes.some(n => n.id === 'memories/m1' && n.label === 'Memory' && n.props?.memoryId === 'm1'));
  assert.ok(d1.nodes.some(n => n.id === 'places/gyeongju-bulguksa' && n.label === 'Place' && n.name === '경주 불국사'));
  assert.ok(d1.edges.some(e => e.id === 'TAKEN_AT:memories/m1->places/gyeongju-bulguksa'));
  assert.ok(d1.edges.some(e => e.id === 'APPEARS_IN:people/박영수->memories/m1'), 'person → memory');
  assert.ok(d1.nodes.some(n => n.label === 'Era' && n.name === '1980년대'), 'time is the brain era page (decade)');
  assert.ok(d1.nodes.some(n => n.label === 'Emotion' && n.name === '그리움') && d1.nodes.some(n => n.label === 'Topic' && n.name === '다보탑'));

  const d2 = graph.memoryDelta(m2);
  const husband = d2.nodes.find(n => n.label === 'Person')!;
  assert.equal(husband.id, 'people/박영수', "'영감' (her word) is 박영수's node");
  assert.equal(husband.name, '박영수');

  const all = graph.subgraph();
  assert.equal(all.nodes.filter(n => n.id === 'people/박영수').length, 1, 'one node, not one per memory');
  assert.equal(all.edges.filter(e => e.type === 'APPEARS_IN' && e.source === 'people/박영수').length, 2);
  assert.equal(all.nodes.filter(n => n.label === 'Era').length, 1, 'both memories share the 1980s');
  assert.equal(graph.memoryDelta(draft).nodes.length, 0, 'drafts are not in the graph');
  assert.ok(!all.nodes.some(n => n.id === 'memories/d1'));
});

test('her node and the family links appear only in the full graph', () => {
  const { graph } = setup();
  const all = graph.subgraph();
  assert.ok(all.nodes.some(n => n.id === 'self/me' && n.label === 'Person'));
  const fam = all.edges.filter(e => e.type === 'FAMILY_OF');
  assert.ok(fam.some(e => e.source === 'people/박영수' && e.target === 'self/me' && e.props?.relation === '남편'));
  assert.ok(fam.some(e => e.source === 'people/김지은' && e.props?.relation === '딸'));
  assert.ok(fam.length >= 5, 'every family member, even without a memory');
  const family = graph.subgraph(['m1']);
  assert.ok(family.nodes.some(n => n.id === 'memories/m1') && !family.nodes.some(n => n.id === 'memories/m2'));
  assert.ok(!family.nodes.some(n => n.id === 'self/me') && !family.edges.some(e => e.type === 'FAMILY_OF'));
  assert.deepEqual(graph.subgraph([]).nodes, [], 'nothing visible → nothing');
  const st = graph.stats();
  assert.equal(st.engine, 'brain');
  assert.equal(st.nodes, all.nodes.length);
});

test('the record decides the edges: a corrected place moves at once (the brain keeps both links)', () => {
  const { brain, graph, list } = setup();
  const fixed: Memory = { ...m2, place: '광안리', placeId: undefined };
  list[1] = fixed;
  brain.ingestMemory(fixed);
  assert.ok(brain.store.linksFrom('memories/m2').filter(l => l.type === 'took_place_at').length >= 2, 'the brain is append-only');
  const places = graph.memoryDelta(fixed).nodes.filter(n => n.label === 'Place').map(n => n.name);
  assert.deepEqual(places, ['광안리']);
});

test('a relation-only person is folded into the named page once she names him', () => {
  const early: Memory = { ...m2, id: 'm0', title: '남편이랑 시장', place: '남대문시장', placeId: undefined, people: [{ name: '남편', relation: '남편' }], event: undefined, tags: [], emotions: [], createdAt: '2026-11-01T00:00:00.000Z' };
  const { graph } = setup([early, m1]);
  const ids = graph.subgraph().nodes.filter(n => n.label === 'Person' && n.id !== 'self/me').map(n => n.id);
  assert.equal(ids.filter(id => id === 'people/박영수').length, 1);
  assert.ok(!ids.includes('people/남편'), `no separate '남편' node (${ids.join(', ')})`);
  assert.ok(graph.memoryDelta(early).edges.some(e => e.source === 'people/박영수'));
});

test('search: place, person (and her words for him), story text, visibility, particles; query names the page and link', async () => {
  const { graph } = setup();
  const hits = await graph.search(['불국사']);
  assert.equal(hits[0].memoryId, 'm1');
  assert.deepEqual(hits[0].path.nodes.map(n => n.label), ['Place', 'Memory']);
  assert.equal(hits[0].path.edges.length, 1);
  assert.equal(hits[0].query, "memories/m1 ─took_place_at→ brain_pages[places/gyeongju-bulguksa] title = '경주 불국사'");
  assert.ok(hits[0].matched.includes('경주 불국사'));
  assert.ok(!hits.some(h => h.memoryId === 'm2'));

  const husband = await graph.search(['영감']);
  assert.deepEqual(husband.map(h => h.memoryId).sort(), ['m1', 'm2'], "'영감' finds both memories with 박영수");
  assert.match(husband.find(h => h.memoryId === 'm1')!.query, /brain_pages\[people\/박영수\] title = '박영수' \(as '영감'\) ─appears_in→ memories\/m1/);
  assert.equal((await graph.search(['영수 씨랑', '박영수'])).length, 2);
  const story = await graph.search(['도망가서']);
  assert.equal(story[0].memoryId, 'm1');
  assert.match(story[0].query, /^memories WHERE status = 'saved' AND \(title ILIKE '%도망가서%'/);
  assert.equal((await graph.search(['불국사'], { visibleMemoryIds: ['m2'] })).length, 0);
  assert.equal((await graph.search(['불국사와'])).at(0)?.memoryId, 'm1');
  assert.equal((await graph.search(['쓰는 중'])).length, 0, 'drafts are never found');
  assert.deepEqual(await graph.search([' ']), []);
});

test('family search never matches the names she uses in private conversation', async () => {
  const { brain, graph } = setup();
  const p = brain.store.page('people/김지은')!;
  brain.store.putPage({ ...p, aliases: [...p.aliases, '우리 강아지'] }); // learned from her chat
  assert.equal((await graph.search(['우리 강아지'])).at(0)?.memoryId, 'm1', 'she and the Director: yes');
  assert.deepEqual(await graph.search(['우리 강아지'], { level: 'kin' }), [], 'family: no');
  assert.equal((await graph.search(['김지은'], { level: 'kin' })).at(0)?.memoryId, 'm1', 'the name itself is a family fact');
  assert.ok(graph.nodeNames().includes('우리 강아지'), 'intent spotting (hers) knows the alias');
  // a word that is only PART of an alias is not that person ('우리' is in '우리 양반', a word for 남편)
  assert.deepEqual(await graph.search(['우리']), []);
  assert.deepEqual((await graph.search(['우리 양반이랑'])).map(h => h.memoryId).sort(), ['m1', 'm2']);
});

test('no brain yet (fresh boot, failed ingest): the graph still comes from the record, with the same ids', async () => {
  const users = usersFor('ko');
  const g = new BrainGraph(() => undefined, { locale: () => 'ko', senior: () => users[0], memories: () => [m1] });
  const d = g.memoryDelta(m1);
  assert.ok(d.nodes.some(n => n.id === 'people/박영수') && d.nodes.some(n => n.id === 'places/gyeongju-bulguksa'));
  assert.equal((await g.search(['불국사'])).at(0)?.memoryId, 'm1');
  assert.ok(g.nodeNames().includes('경주 불국사') && g.nodeNames().includes('다보탑'));
});

test('English memories', async () => {
  const users = usersFor('en');
  const m: Memory = {
    id: 'e1', ownerId: 'mom', title: 'Summer 1988 at Haeundae', story: 'We rode tubes in the sea.', summary: 'Beach trip.', year: 1988, season: 'summer',
    place: 'Haeundae Beach', placeId: 'busan-haeundae', people: [{ name: 'Youngsu Park', relation: 'husband' }], emotions: ['joy'], tags: ['tube'],
    visibility: 'family', status: 'saved', createdAt: '2026-11-09T02:00:00.000Z',
  };
  const g = new BrainGraph(() => undefined, { locale: () => 'en', senior: () => users[0], memories: () => [m] });
  assert.ok(g.memoryDelta(m).nodes.some(n => n.label === 'Era' && n.name === '1980s'));
  assert.equal((await g.search(["Haeundae's beach"])).at(0)?.memoryId, 'e1');
  assert.equal((await g.search(['the', 'Youngsu'])).at(0)?.path.nodes[0].label, 'Person');
});
