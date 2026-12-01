// Privacy by structure (P4) at the brain level: scope on everything written, the family projection built only from
// family-visible rows, and real deletion (a memory, or one message she asked Tachi to forget) with everything derived.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usersFor } from '../../shared/constants';
import type { Memory } from '../../shared/types';
import { WriteQueue } from '../db/queue';
import { nullSql } from '../db/sql';
import { MemoryBrain, type BrainHost } from './index';
import { kinRowsFromStore } from './kin';
import { BrainStore } from './store';

const users = usersFor('ko');
const MEMS = (): Memory[] => [
  { id: 'mem-haeundae-1988', ownerId: 'mom', status: 'saved', title: '1988년 여름, 해운대 가족 피서', story: '온 가족이 해운대로 피서를 갔다.', summary: '해운대의 여름.', year: 1988, season: '여름', place: '부산 해운대', placeId: 'busan-haeundae', people: [{ name: '박영수', relation: '남편' }, { name: '김지은', relation: '딸' }], event: '가족여행', emotions: [], tags: [], visibility: 'family', createdAt: '2026-11-20T06:00:00Z' },
  { id: 'mem-picnic-1965', ownerId: 'mom', status: 'saved', title: '1965년 봄, 남산 소풍', story: '고향 친구 최정숙이랑 남산에 소풍을 갔다.', summary: '남산 소풍.', year: 1965, season: '봄', place: '서울 남산', people: [{ name: '최정숙', relation: '친구' }], event: '소풍', emotions: [], tags: [], visibility: 'private', createdAt: '2026-11-05T01:20:00Z' },
];

function setup() {
  const mems = MEMS();
  const changes: { slugs: string[]; why: string }[] = [];
  let clock = new Date('2026-11-26T05:00:00Z');
  const host: BrainHost = {
    locale: () => 'ko', now: () => clock, senior: () => users[0], users: () => users, memories: () => mems, memory: id => mems.find(m => m.id === id),
    viewerLevel: id => (id === 'mom' ? 'all' : id === 'jieun' ? 'kin' : 'none'), sharedWithFamily: m => m.visibility === 'family' && m.status === 'saved',
    seniorMessages: () => [], onChange: (slugs, why) => changes.push({ slugs, why }),
  };
  const brain = new MemoryBrain(new BrainStore(new WriteQueue(nullSql()), 't'), host);
  brain.rebuild();
  let n = 0;
  const say = (text: string) => { clock = new Date(clock.getTime() + 60_000); const id = `m${++n}`; brain.ingestMessage({ text, msgId: id, userId: 'mom', at: clock.toISOString() }); brain.settle(); return id; };
  return { brain, mems, changes, say };
}

test('everything written carries its scope: memory, conversation, family fact', () => {
  const { brain, say } = setup();
  say('영감은 수박을 참 좋아했어');
  const es = brain.store.allEntries();
  assert.ok(es.filter(e => e.memoryId).every(e => e.scope === `memory:${e.memoryId}`));
  assert.ok(es.filter(e => e.source.kind === 'chat').every(e => e.scope === 'senior_only'));
  assert.ok(es.filter(e => e.source.kind === 'seed').every(e => e.scope === 'household'));
  const ls = brain.store.allLinks();
  assert.ok(ls.filter(l => l.source.startsWith('chat:')).every(l => l.scope === 'senior_only'));
  assert.ok(ls.filter(l => l.source === 'mem-picnic-1965').every(l => l.scope === 'memory:mem-picnic-1965'));
  assert.ok(ls.some(l => l.type === 'family_of' && l.scope === 'household'));
});

test('the family projection holds only family-visible rows; sharing a memory changes it, nothing else does', async () => {
  const { brain, mems, say } = setup();
  say('영감은 수박을 참 좋아했어');
  const rows = () => kinRowsFromStore(brain.store, mems, m => m.visibility === 'family');
  let r = rows();
  assert.ok(r.evidence.every(e => e.scope === 'household' || e.scope === 'memory:mem-haeundae-1988'));
  assert.ok(!r.pages.some(p => p.slug === 'people/최정숙' || p.slug === 'memories/mem-picnic-1965'), 'a private memory and its people do not exist for the family');
  assert.ok(!r.links.some(l => l.scope === 'senior_only'));
  assert.ok(!JSON.stringify(r).includes('수박'), 'nothing from her conversation');
  mems[1] = { ...mems[1], visibility: 'family' };
  r = rows();
  assert.ok(r.pages.some(p => p.slug === 'people/최정숙'), 'shared now: the friend appears');
  const v = await brain.viewAs('people/최정숙', 'jieun');
  assert.equal(v?.page.relation, '친구', 'relation from the shared memory itself');
  assert.equal(v?.page.aliases.length, 0);
});

test('a deleted memory takes its evidence, links, pages that only it knew, and the sentences citing it', async () => {
  const { brain, mems, say } = setup();
  say('정숙이랑 남산에서 김밥 먹었지');
  const before = brain.store.counts();
  assert.ok(brain.store.page('people/최정숙') && brain.store.page('memories/mem-picnic-1965'));
  const cite = brain.store.timeline('people/최정숙').find(e => e.memoryId === 'mem-picnic-1965')!.id;
  const keep = brain.store.timeline('people/최정숙').find(e => e.source.kind === 'chat')?.id;
  brain.setNarrative('people/최정숙', 'all', { sentences: [{ text: '정숙 님은 고향 친구예요.', cites: [cite] }, ...(keep ? [{ text: '남산에서 김밥을 드셨어요.', cites: [keep] }] : [])], basedOn: 99, at: 'now', model: 'x' });
  mems.splice(1, 1); // the record goes first
  const r = brain.forgetMemory('mem-picnic-1965');
  assert.ok(r.entries > 0 && r.links > 0);
  assert.ok(!brain.store.allEntries().some(e => e.memoryId === 'mem-picnic-1965' || e.scope === 'memory:mem-picnic-1965'));
  assert.ok(!brain.store.allLinks().some(l => l.source === 'mem-picnic-1965' || l.from === 'memories/mem-picnic-1965' || l.to === 'memories/mem-picnic-1965'));
  assert.equal(brain.store.page('memories/mem-picnic-1965'), undefined, 'the memory page is gone');
  assert.ok(r.deleted.includes('memories/mem-picnic-1965'));
  const jeong = brain.store.page('people/최정숙');
  if (jeong) {
    assert.ok(brain.store.timeline('people/최정숙').length > 0, 'she survives only because the conversation still mentions her');
    assert.equal(jeong.relation, undefined, 'the relation came only from the deleted memory');
    assert.ok(!jeong.narrative?.sentences.some(s => s.cites.includes(cite)), 'no sentence cites deleted evidence');
  }
  assert.ok(brain.store.counts().entries < before.entries);
  assert.ok(!(await brain.viewAs('memories/mem-picnic-1965', 'mom')));
});

test('forgetting a message removes what it taught: evidence (rules and AI), links, names she used, relations, pages', () => {
  const { brain, say } = setup();
  const id = say('순덕이는 고향 친구야. 순덕이가 그때 김밥을 싸 왔어');
  const extra = say('영감은 수박을 참 좋아했어');
  assert.ok(brain.store.page('people/순덕'));
  brain.addExtracted({ msgId: id, userId: 'mom', items: [{ type: 'claim', about: '순덕', key: 'likes', value: '김밥', quote: '김밥을 싸 왔어' }] });
  brain.settle();
  const yeong = brain.store.page('people/박영수')!;
  assert.ok(yeong.aliases.includes('영감') && yeong.aliasFrom?.['영감'] === extra, 'the alias remembers which message taught it');
  const r = brain.forgetMessage(id);
  assert.ok(r.entries >= 2, `${r.entries} entries`);
  assert.ok(!brain.store.allEntries().some(e => e.source.ref === id), 'rules and AI evidence alike');
  assert.ok(!brain.store.allLinks().some(l => l.source === `chat:${id}`));
  assert.equal(brain.store.page('people/순덕'), undefined, 'a person known only from that message is gone');
  assert.ok(brain.store.page('people/박영수')!.aliases.includes('영감'), 'what another message taught stays');
  const r2 = brain.forgetMessage(extra);
  assert.ok(r2.aliases >= 1 && !brain.store.page('people/박영수')!.aliases.includes('영감'), "'영감' is forgotten with the message that taught it");
  assert.ok(brain.store.page('people/박영수'), 'he stays: memories and family facts know him');
  assert.equal(brain.store.page('people/박영수')!.relation, '남편', 'a relation the family facts support stays');
});
