// The LLM passes (P3): extraction from her message and page narratives — what survives the server's checks, where it
// lands, and who may see it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usersFor } from '../../shared/constants';
import type { Memory } from '../../shared/types';
import type { TimelineEntry } from '../../shared/memoryBrain';
import { WriteQueue } from '../db/queue';
import type { Sql } from '../db/sql';
import { extractionPrompt, verifyExtraction } from './extract';
import { MemoryBrain, type BrainHost } from './index';
import { narrativePrompt, narrativeShown, verifyNarrative } from './narrative';
import { BrainStore } from './store';

const SINK: Sql = { kind: 'pglite', query: async () => [], exec: async () => undefined, transaction: async fn => fn({ query: async () => [] }), lockHousehold: async () => true, close: async () => undefined };
const users = usersFor('ko');
const MEMS: Memory[] = [
  { id: 'mem-haeundae-1988', ownerId: 'mom', status: 'saved', title: '1988년 여름, 해운대 가족 피서', story: '온 가족이 해운대로 피서를 갔다.', summary: '해운대의 여름.', year: 1988, season: '여름', place: '부산 해운대', placeId: 'busan-haeundae', people: [{ name: '박영수', relation: '남편' }, { name: '김지은', relation: '딸' }], event: '가족여행', emotions: [], tags: ['수박'], visibility: 'family', createdAt: '2026-11-20T06:00:00Z' },
  { id: 'mem-wedding-1976', ownerId: 'mom', status: 'saved', title: '1976년 가을, 명동성당 결혼식', story: '명동성당에서 결혼식을 올렸다.', summary: '가을 결혼식.', year: 1976, season: '가을', place: '서울 명동성당', people: [{ name: '박영수', relation: '남편' }], event: '결혼식', emotions: [], tags: [], visibility: 'private', createdAt: '2026-11-05T01:20:00Z' },
];

function setup() {
  const mems = MEMS.map(m => ({ ...m }));
  const changes: { slugs: string[]; why: string }[] = [];
  const host: BrainHost = {
    locale: () => 'ko', now: () => new Date('2026-11-26T05:00:00Z'), senior: () => users[0], users: () => users, memories: () => mems, memory: id => mems.find(m => m.id === id),
    viewerLevel: id => (id === 'mom' ? 'all' : id === 'jieun' ? 'kin' : 'none'), sharedWithFamily: m => m.visibility === 'family', seniorMessages: () => [],
    onChange: (slugs, why) => changes.push({ slugs, why }),
  };
  const brain = new MemoryBrain(new BrainStore(new WriteQueue(SINK), 't'), host);
  brain.rebuild();
  return { brain, changes, mems };
}

const MSG = '우리 큰오빠 김철수는 철도청에 다녔어. 정숙이랑은 남산에서 소풍을 갔지. 혈압약은 아침에 먹었어';

test('extraction: only what her words say survives — verbatim quote, value inside it, no health, nothing the rules found', () => {
  const raw = {
    people: [
      { name: '김철수', relation: '오빠', quote: '우리 큰오빠 김철수는' },
      { name: '정숙', quote: '정숙이랑은 남산에서' },        // the rules found her
      { name: '영감', quote: '우리 큰오빠' },                   // not a name, and not in the quote
      { name: '박민수', quote: '박민수랑 놀았어' },              // she never said it
    ],
    places: [{ name: '남산', quote: '남산에서 소풍을 갔지' }, { name: '부산', quote: '철도청에 다녔어' }],
    events: [{ name: '소풍', year: 1965, quote: '남산에서 소풍을 갔지' }],
    claims: [
      { about: '김철수', key: 'job', value: '철도청', quote: '철도청에 다녔어' },
      { about: 'self', key: 'job', value: '선생님', quote: '선생님이었어' },
      { about: 'self', key: 'likes', value: '혈압약', quote: '혈압약은 아침에 먹었어' },
      { about: 'self', key: 'salary', value: '많이', quote: '철도청에 다녔어' },
    ],
  };
  const v = verifyExtraction(raw, MSG, { already: ['정숙', '정숙이', '남산'], nowYear: 2026, known: ['박영수'] });
  assert.deepEqual(v.kept.map(k => `${k.type}:${'name' in k ? k.name : `${k.about}.${k.key}=${k.value}`}`), ['person:김철수', 'event:소풍', 'claim:김철수.job=철도청']);
  const kept = v.kept[0];
  assert.ok(kept.type === 'person' && kept.relation === '오빠');
  const ev = v.kept[1];
  assert.ok(ev.type === 'event' && ev.year === undefined, 'a year she did not say is not kept');
  const why = v.dropped.map(d => d.why);
  for (const w of ['the rules found it', 'not a name', 'quote is not her words', 'name not in the quote', 'health', 'not a claim']) assert.ok(why.includes(w), `${w} in ${why.join(' / ')}`);
  assert.deepEqual(verifyExtraction('nonsense', MSG, { already: [], nowYear: 2026 }).kept, []);
  assert.deepEqual(verifyExtraction({ people: [{ name: '김철수', quote: '김철수' }] }, '안녕', { already: [], nowYear: 2026 }).kept, []);
  const p = extractionPrompt(MSG, { locale: 'ko', known: [{ name: '박영수', relation: '남편' }], already: ['정숙'] });
  assert.match(p.system, /건강/);
  assert.match(p.user, /\[아는 사람\] 박영수\(남편\)/);
});

test('extracted evidence lands on the right pages, marked as found by AI, and never reaches the family', () => {
  const { brain } = setup();
  const v = verifyExtraction({
    people: [{ name: '김철수', relation: '오빠', quote: '우리 큰오빠 김철수는' }],
    claims: [{ about: '김철수', key: 'job', value: '철도청', quote: '철도청에 다녔어' }, { about: 'self', key: 'hometown', value: '경주', quote: '경주' }],
  }, `${MSG} 나는 경주 사람이야`, { already: [], nowYear: 2026 });
  const touched = brain.addExtracted({ msgId: 'msg-1', userId: 'mom', items: v.kept });
  assert.ok(touched.includes('people/김철수'));
  assert.equal(brain.addExtracted({ msgId: 'msg-1', userId: 'jieun', items: v.kept }).length, 0, 'only her words');
  brain.settle();
  const view = brain.view('people/김철수', 'mom')!;
  assert.equal(view.page.relation, '오빠');
  assert.ok(view.timeline.every(e => e.method === 'llm' && e.source.kind === 'chat'));
  assert.ok(view.timeline.some(e => e.claim?.key === 'job' && e.claim.value === '철도청'));
  assert.match(view.markdown, /대화 · AI가 찾음 — /);
  assert.ok(brain.view('self/me', 'mom')!.timeline.some(e => e.claim?.key === 'hometown' && e.method === 'llm'));
  assert.equal(brain.view('people/김철수', 'jieun'), null, 'learned in conversation: not in the family projection');
  const again = brain.store.timeline('people/김철수').length;
  brain.addExtracted({ msgId: 'msg-1', userId: 'mom', items: v.kept });
  assert.equal(brain.store.timeline('people/김철수').length, again, 'idempotent per message');
});

test('narrative: a sentence survives only with citations of this audience\'s evidence and numbers that are in them', () => {
  const entries: TimelineEntry[] = [
    { id: 3, slug: 'x', toldAt: '2026-11-20T06:00:00Z', source: { kind: 'memory', ref: 'm', by: 'mom' }, summary: '기억 저장: 해운대의 여름', when: { year: 1988 } },
    { id: 7, slug: 'x', toldAt: '2026-11-21T06:00:00Z', source: { kind: 'chat', ref: 'c', by: 'mom' }, summary: '대화: 수박을 좋아했어', quote: '영감은 수박을 참 좋아했어' },
  ];
  const v = verifyNarrative({ sentences: [
    { text: '1988년 여름, 온 가족이 해운대에 갔어요.', cites: [3] },
    { text: '1987년이었다고도 하셨어요.', cites: [3] },          // a number not in the cited evidence
    { text: '아버님은 수박을 좋아하셨어요.', cites: [7, 99] },     // cites something this audience may not see
    { text: '혈압약을 챙겨 드셨어요.', cites: [7] },              // health
    { text: '근거 없는 문장이에요.', cites: [] },
    { text: '아버님은 수박을 참 좋아하셨어요.', cites: [7] },
  ] }, entries)!;
  assert.deepEqual(v.sentences.map(s => s.text), ['1988년 여름, 온 가족이 해운대에 갔어요.', '아버님은 수박을 참 좋아하셨어요.']);
  assert.deepEqual(v.dropped.map(d => d.why), ['the number 1987 is not in what it cites', 'cites evidence this audience may not see (or none at all)', 'health', 'no citation']);
  assert.equal(verifyNarrative({ sentences: [{ text: '아무 말', cites: [1] }] }, entries), undefined);
  const n = { sentences: v.sentences, basedOn: 7, at: '', model: 'x' };
  assert.equal(narrativeShown(n, entries), n);
  assert.equal(narrativeShown(n, [...entries, { ...entries[0], id: 9, corrects: true }]), undefined, 'a later correction hides it until rewritten');
  const p = narrativePrompt({ page: { slug: 'people/박영수', type: 'person', title: '박영수', relation: '남편' }, entries, level: 'all', seniorName: '김순자' }, 'ko');
  assert.match(p.user, /\[7\] 대화: 수박을 좋아했어 — "영감은 수박을 참 좋아했어"/);
});

test('narratives per audience: family get theirs (from family evidence only) or none — never hers', () => {
  const { brain, changes } = setup();
  brain.ingestMessage({ text: '영감은 수박을 참 좋아했어', msgId: 'c1', userId: 'mom' });
  brain.settle();
  const all = brain.narrativeInput('people/박영수', 'all')!;
  const kin = brain.narrativeInput('people/박영수', 'kin')!;
  assert.ok(all.entries.some(e => e.source.kind === 'chat'), 'hers includes what she said');
  assert.ok(!kin.entries.some(e => e.source.kind === 'chat'), 'family input never does');
  assert.ok(!kin.entries.some(e => e.memoryId === 'mem-wedding-1976'), 'nor a private memory');
  assert.deepEqual(brain.narrativeDue(['people/박영수', 'eras/1980년대', 'nope'], 'all'), ['people/박영수'], 'eras get none; unknown pages none');
  changes.length = 0;
  brain.setNarrative('people/박영수', 'all', { sentences: [{ text: '아버님은 수박을 좋아하셨어요.', cites: [all.entries.at(-1)!.id] }], basedOn: all.entries.at(-1)!.id, at: 'now', model: 'x' });
  assert.deepEqual(changes.at(-1), { slugs: ['people/박영수'], why: 'narrative-own' });
  assert.match(brain.view('people/박영수', 'mom')!.page.narrative!.sentences[0].text, /수박/);
  const fam = brain.view('people/박영수', 'jieun')!;
  assert.equal(fam.page.narrative, undefined, 'hers is never shown to family');
  assert.equal((fam.page as { narrativeKin?: unknown }).narrativeKin, undefined);
  brain.setNarrative('people/박영수', 'kin', { sentences: [{ text: '아버님은 해운대 여름 기억에 나와요.', cites: [kin.entries[0].id] }], basedOn: kin.entries.at(-1)!.id, at: 'now', model: 'x' });
  assert.match(brain.view('people/박영수', 'jieun')!.page.narrative!.sentences[0].text, /해운대/);
  assert.match(brain.view('people/박영수', 'mom')!.page.narrative!.sentences[0].text, /수박/, 'she still sees hers');
  assert.deepEqual(brain.narrativeDue(['people/박영수'], 'all'), [], 'up to date');
  brain.ingestMessage({ text: '영감은 경주 사람이었어', msgId: 'c2', userId: 'mom' });
  brain.settle();
  assert.deepEqual(brain.narrativeDue(['people/박영수'], 'all'), ['people/박영수'], 'new evidence → rewrite');
  assert.match(brain.view('people/박영수', 'mom')!.markdown, /아버님은 수박을 좋아하셨어요\. \[\d+\]/);
  const ctx = brain.context('영감 생각나', {});
  assert.ok(ctx.lines.some(l => l.includes('아버님은 수박을 좋아하셨어요.')), 'the agent gets her telling too');
});
