// Memory Brain (GBrain-style pages of one life): signals, resolution, compiled truth, contradictions, answers,
// privacy projection, the dream cycle and the English locale — against a fake host and a temp SQLite.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usersFor } from '../../shared/constants';
import type { Locale, Memory } from '../../shared/types';
import { BrainStore } from './store';
import { WriteQueue } from '../db/queue';
import { nullSql, type Sql } from '../db/sql';
import { MemoryBrain, type BrainHost } from './index';
import { detectSignals } from './signals';
import { josa, mt } from './text';

const KO_MEMS = (): Memory[] => [
  { id: 'mem-wedding-1976', ownerId: 'mom', status: 'saved', title: '1976년 가을, 명동성당 결혼식', story: '1976년 가을, 명동성당에서 영수 씨와 결혼식을 올렸다.', summary: '명동성당에서 영수 씨와 올린 가을 결혼식.', year: 1976, era: '1970년대', season: '가을', place: '서울 명동성당', placeId: 'seoul-myeongdong-cathedral', people: [{ name: '박영수', relation: '남편' }], event: '결혼식', emotions: ['설렘'], tags: ['웨딩드레스'], visibility: 'private', createdAt: '2026-11-05T01:20:00Z' },
  { id: 'mem-haeundae-1988', ownerId: 'mom', status: 'saved', title: '1988년 여름, 해운대 가족 피서', story: '1988년 여름, 온 가족이 부산 해운대로 피서를 갔다. 민준이는 수박을 더 달라고 울다가 아빠 무릎에서 잠들었다.', summary: '차가운 바다와 수박, 온 가족이 함께한 해운대의 여름.', year: 1988, era: '1980년대', season: '여름', place: '부산 해운대', placeId: 'busan-haeundae', people: [{ name: '박영수', relation: '남편' }, { name: '김지은', relation: '딸' }], event: '가족여행', emotions: ['즐거움'], tags: ['튜브', '수박'], visibility: 'family', createdAt: '2026-11-20T06:00:00Z' },
  { id: 'mem-graduation-1999', ownerId: 'mom', status: 'saved', title: '1999년 겨울, 지은이 대학 졸업식', story: '1999년 겨울, 신촌에서 지은이의 대학 졸업식이 있었다. 끝나고 수박 화채를 먹었다.', summary: '학사모를 쓴 딸에게 꽃다발을 안겨 준 겨울날.', year: 1999, era: '1990년대', season: '겨울', place: '서울 신촌', placeId: 'seoul-sinchon', people: [{ name: '김지은', relation: '딸' }, { name: '박영수', relation: '남편' }], event: '졸업식', emotions: ['뿌듯함'], tags: ['꽃다발', '수박'], visibility: 'family', createdAt: '2026-11-20T06:20:00Z' },
];

const SINK: Sql = nullSql();

function harness(locale: Locale = 'ko', mems: Memory[] = KO_MEMS()) {
  const users = usersFor(locale);
  let clock = new Date('2026-11-26T05:00:00Z');
  const msgs: { id: string; text: string; createdAt: string }[] = [];
  const changes: { slugs: string[]; why: string }[] = [];
  const host: BrainHost = {
    locale: () => locale, now: () => clock, senior: () => users[0], users: () => users,
    memories: () => mems, memory: id => mems.find(m => m.id === id),
    viewerLevel: id => (id === 'mom' || id === 'director' ? 'all' : ['jieun', 'minjun', 'suyeon', 'harin'].includes(id) ? 'kin' : 'none'),
    sharedWithFamily: m => m.visibility === 'family' && m.status === 'saved',
    contacts: () => (locale === 'ko' ? [{ name: '최정숙', relation: '친구' }] : [{ name: 'Jungsook Choi', relation: 'friend' }]),
    seniorMessages: () => msgs,
    onChange: (slugs, why) => changes.push({ slugs, why }),
  };
  // the brain's logic runs on its in-memory working set; persistence is covered by server/db/store.test.ts
  const brain = new MemoryBrain(new BrainStore(new WriteQueue(SINK), 'test'), host);
  let n = 0;
  const say = (text: string) => {
    clock = new Date(clock.getTime() + 60_000);
    const msg = { id: `m${++n}`, text, createdAt: clock.toISOString() };
    msgs.push(msg);
    const r = brain.ingestMessage({ text, msgId: msg.id, userId: 'mom', at: msg.createdAt });
    brain.settle(); // a whole turn: evidence before the reply, compiled truth right after it
    return r;
  };
  /** only the part before Tachi's reply */
  const hear = (text: string) => {
    clock = new Date(clock.getTime() + 60_000);
    const msg = { id: `m${++n}`, text, createdAt: clock.toISOString() };
    msgs.push(msg);
    return brain.ingestMessage({ text, msgId: msg.id, userId: 'mom', at: msg.createdAt });
  };
  const tick = (ms: number) => { clock = new Date(clock.getTime() + ms); };
  const md = (slug: string, viewer = 'mom') => brain.view(slug, viewer)?.markdown ?? '';
  /** a family member's view: their projection, built only from what the family may see */
  const mdAs = async (slug: string, viewer: string) => (await brain.viewAs(slug, viewer))?.markdown ?? '';
  return { brain, mems, say, hear, tick, md, mdAs, changes, done: () => undefined };
}

test('signal detector: facts, episodes, corrections, names; health and small talk are never evidence', () => {
  const known = [{ name: '박영수', relation: '남편', aliases: ['영감', '영수', '남편'] }, { name: '최정숙', relation: '친구', aliases: ['정숙'] }];
  const s1 = detectSignals('우리 영감은 경주 사람이었어', { locale: 'ko', known });
  assert.equal(s1.kind, 'fact');
  assert.deepEqual(s1.mentions.filter(m => m.type === 'person').map(m => [m.name, m.surface]), [['박영수', '영감']]);
  assert.deepEqual(s1.claims.map(c => [typeof c.subject === 'string' ? c.subject : c.subject.name, c.key, c.value]), [['박영수', 'hometown', '경주']]);
  const s2 = detectSignals('정숙이랑 소풍 갔던 게 생각나네. 1965년 봄이었지', { locale: 'ko', known });
  assert.equal(s2.kind, 'episode');
  assert.deepEqual(s2.when, { year: 1965, era: '1960년대', season: '봄' });
  assert.ok(s2.mentions.some(m => m.type === 'person' && m.name === '최정숙'));
  assert.ok(s2.mentions.some(m => m.type === 'event' && m.name === '소풍'));
  assert.ok(detectSignals('순덕이가 그때 김밥을 싸 왔어', { locale: 'ko', known }).mentions.some(m => m.name === '순덕'), 'an unknown given name the way she says it');
  assert.ok(!detectSignals('사람이랑 같이 시장에 갔었지', { locale: 'ko', known }).mentions.some(m => m.name === '사람'), 'common nouns are not names');
  assert.deepEqual(detectSignals('아니 그게 1986년이었어', { locale: 'ko', known }).correction, { key: 'year', value: '1986' });
  assert.equal(detectSignals('나는 수박을 제일 좋아했어', { locale: 'ko', known }).claims[0]?.subject, 'self');
  assert.equal(detectSignals('남편 박영수(2019년 작고)', { locale: 'ko', known }).claims[0]?.value, '2019년');
  assert.equal(detectSignals('혈압이 140에 90이야. 약은 먹었어', { locale: 'ko', known }).kind, 'none');
  assert.equal(detectSignals('응 고마워', { locale: 'ko', known }).kind, 'none');
});

test('Korean particles follow the word (josa)', () => {
  assert.equal(josa('연도', '을'), '를');
  assert.equal(josa('장소', '이'), '가');
  assert.equal(josa('1986년', '으로'), '으로');
  assert.equal(josa('서울', '으로'), '로');
  assert.equal(josa('1987', '이라고'), '이라고');
  assert.equal(josa('1984', '이라고'), '라고');
  assert.equal(mt('ko', 'tl.correction', { key: '연도', value: '1986년' }), '연도를 1986년으로 바로잡아 주셨어요');
});

test('rebuild from the record: self, family, memories, persona facts; deterministic', () => {
  const h = harness();
  const st = h.brain.rebuild();
  assert.equal(st.pages.self, 1);
  assert.equal(st.pages.memory, 3);
  assert.ok(st.pages.person >= 5, 'every family member + the husband from the memories');
  assert.equal(st.pages.place, 3);
  const self = h.md('self/me');
  assert.match(self, /> 김순자 — 78세, 서울 마포\. 기억 3개/);
  assert.match(self, /## 가족\n\n(- .*\n)*- \[박영수 — 남편\]\(people\/박영수\)/);
  assert.match(h.md('people/박영수'), /돌아가신 해: 2019년/, 'persona "(2019년 작고)" is seed evidence on his page');
  assert.match(h.md('people/박영수'), /> 박영수 — 어머님의 남편\. 기억 3개에 나와요\./);
  assert.match(h.md('memories/mem-haeundae-1988'), /## 이어지는 기억\n\n- \[1999년 겨울, 지은이 대학 졸업식 — /, 'related memories through shared person/place/era pages');
  const page = h.md('memories/mem-haeundae-1988');
  assert.match(page, /\n---\n\n- \*\*2026-11-20\*\* \| 기억 — 기억 저장: /, 'GBrain format: compiled truth, the --- line, then the timeline');
  const before = h.brain.livePages().map(p => h.md(p.slug)).join('\n');
  h.brain.rebuild();
  assert.equal(h.brain.livePages().map(p => h.md(p.slug)).join('\n'), before, 'the same record gives the same brain');
  h.done();
});

test('brain-first resolution: what she calls him lands on his page; facts accumulate with her words', () => {
  const h = harness();
  h.brain.rebuild();
  const r = h.say('우리 영감은 경주 사람이었어');
  assert.equal(r.signal, 'fact');
  assert.ok(r.touched.includes('people/박영수'));
  h.say('영감은 수박을 참 좋아했어');
  const p = h.md('people/박영수');
  assert.match(p, /aliases: \["영감"\]/);
  assert.match(p, /- 부르는 이름: 영감/);
  assert.match(p, /- 고향: 경주/);
  assert.match(p, /- 좋아하는 것: 수박/);
  assert.match(p, /“영감은 수박을 참 좋아했어”/);
  assert.match(p, /\| 대화 — 고향: 경주\. “우리 영감은 경주 사람이었어”/);
  assert.deepEqual(h.brain.recallTerms('영감이랑 찍은 사진 있나'), ['박영수', '영감']);
  assert.ok(h.brain.livePages().some(x => x.slug === 'places/gyeongju'), 'a place said in passing gets a page');
  assert.ok(h.brain.store.allLinks().some(l => l.from === 'people/박영수' && l.to === 'places/gyeongju'), 'and a link from the person (hometown)');
  h.done();
});

test('a relation-only page takes the real name when she says it (merge with supersedes, timeline kept)', () => {
  const extra: Memory = { id: 'mem-sujebi', ownerId: 'mom', status: 'saved', title: '어머니의 수제비', story: '비 오는 날이면 어머니가 수제비를 끓여 주셨다.', summary: '어머니가 끓여 주시던 수제비.', people: [{ name: '이옥순', relation: '어머니' }], emotions: ['그리움'], tags: [], visibility: 'private', createdAt: '2026-11-26T06:00:00Z' };
  const mems = KO_MEMS();
  const h = harness('ko', mems);
  h.brain.rebuild();
  h.say('어머니가 해 주시던 수제비가 그리워. 비 오는 날이면 끓여 주셨지');
  assert.ok(h.brain.store.page('people/어머니'), 'unique relation → its own page until the name is known');
  mems.push(extra);
  h.brain.ingestMemory(extra);
  assert.equal(h.brain.store.page('people/어머니')?.mergedInto, 'people/이옥순');
  assert.equal(h.brain.canonical('people/어머니')?.title, '이옥순');
  assert.ok(h.brain.store.allLinks().some(l => l.from === 'people/이옥순' && l.to === 'people/어머니' && l.type === 'supersedes'));
  const p = h.md('people/어머니'); // the old slug redirects
  assert.match(p, /^---\ntitle: "이옥순"/);
  assert.match(p, /수제비가 그리워/, 'evidence told under the old page stays on the timeline');
  assert.match(p, /'어머니' 페이지를 합쳤어요/);
  h.done();
});

test('a different year in passing is a contradiction to ask about; her correction wins and updates the memory', () => {
  const h = harness();
  h.brain.rebuild();
  h.say('해운대 간 게 1987년이었나 그랬지');
  let page = h.brain.store.page('memories/mem-haeundae-1988')!;
  const c = page.threads.find(t => t.kind === 'contradiction');
  assert.equal(c?.id, 'memories/mem-haeundae-1988#contradiction:year');
  assert.match(c!.question, /연도가 1988년인지 1987년인지 헷갈려요/);
  assert.match(h.md('memories/mem-haeundae-1988'), /- 1988년 여름 \(1980년대\)/, 'the saved memory still holds until she corrects it');
  const r = h.say('아니 그게 1986년이었어');
  assert.equal(r.signal, 'correction');
  assert.deepEqual(r.patch, { memoryId: 'mem-haeundae-1988', kind: 'correction', patch: { year: 1986, era: '1980년대' } });
  page = h.brain.store.page('memories/mem-haeundae-1988')!;
  assert.ok(!page.threads.some(t => t.kind === 'contradiction'), 'resolved by her correction');
  assert.match(h.md('memories/mem-haeundae-1988'), /- 1986년 여름 \(1980년대\) \(앞서 1988년, 1987년이라고도 하셨어요\)/);
  assert.match(h.md('memories/mem-haeundae-1988'), /연도를 1986년으로 바로잡아 주셨어요/);
  h.done();
});

test('before the reply only evidence is written; this message\'s pages are rewritten for the reply, the rest right after', async () => {
  const h = harness();
  h.brain.rebuild();
  h.changes.length = 0;
  const self0 = h.brain.store.page('self/me')!.compiledAt;
  h.tick(60_000);
  h.hear('해운대 간 게 1987년이었나 그랬지');
  assert.ok(h.brain.unsettled, 'compiled truth waits');
  assert.equal(h.changes.length, 0, 'no screen push before the reply');
  assert.equal(h.brain.store.page('self/me')!.compiledAt, self0, 'her own page (it summarises everything) is not rewritten before the reply');
  // the reply asks about it right away: the page this message is about is rewritten for the context
  const ctx = h.brain.context('해운대 간 게 1987년이었나 그랬지', { offerThread: true });
  assert.equal(ctx.thread?.id, 'memories/mem-haeundae-1988#contradiction:year');
  assert.equal(h.brain.store.page('self/me')!.compiledAt, self0);
  await new Promise(r => setTimeout(r, 5)); // after the reply
  assert.ok(!h.brain.unsettled);
  assert.ok(h.changes.some(c => c.why === 'chat' && c.slugs.includes('memories/mem-haeundae-1988')), 'screens hear about it once settled');
  assert.notEqual(h.brain.store.page('self/me')!.compiledAt, self0);
  h.done();
});

test('one gentle question at a time: her answer fills the gap; no nagging', () => {
  const noYear: Memory = { id: 'mem-market', ownerId: 'mom', status: 'saved', title: '남대문 시장 나들이', story: '지은이 손을 잡고 남대문 시장에 갔다.', summary: '지은이와 남대문 시장.', place: '서울 남대문시장', people: [{ name: '김지은', relation: '딸' }], emotions: [], tags: [], visibility: 'private', createdAt: '2026-11-21T01:00:00Z' };
  const h = harness('ko', [...KO_MEMS(), noYear]);
  h.brain.rebuild();
  assert.ok(h.brain.store.page('memories/mem-market')!.threads.some(t => t.kind === 'missing_when'));
  const ctx1 = h.brain.context('오늘 날씨가 좋네', { offerThread: true });
  assert.equal(ctx1.thread?.id, 'memories/mem-market#missing_when', 'the most useful gap first');
  assert.ok(ctx1.lines.some(l => l.startsWith('궁금한 것') && l.includes('남대문 시장 나들이')));
  assert.equal(h.brain.context('그렇구나', { offerThread: true }).thread, undefined, 'at most one question every 6 hours');
  const r = h.say('그게 1972년쯤이었지');
  assert.equal(r.patch?.kind, 'answer');
  assert.deepEqual(r.patch?.patch, { year: 1972, era: '1970년대' });
  assert.equal(r.resolved, 'memories/mem-market#missing_when');
  assert.ok(!h.brain.store.page('memories/mem-market')!.threads.some(t => t.kind === 'missing_when'));
  h.done();
});

test('privacy: family see a projection compiled from shared memories only; others see nothing', async () => {
  const h = harness();
  h.brain.rebuild();
  h.say('우리 영감은 경주 사람이었어');
  h.say('순덕이가 그때 김밥을 싸 왔어');
  h.say('영감은 수박을 참 좋아했어');
  h.brain.dream(); // the topic page 수박 now also holds the shared Haeundae memory, so the family may see the page …
  const kinView = (await h.brain.viewAs('people/박영수', 'jieun'))!;
  assert.ok(!kinView.links.out.some(l => l.to === 'topics/수박'), '… but not the link she made in conversation (he loved watermelon)');
  assert.ok(h.brain.view('people/박영수', 'mom')!.links.out.some(l => l.to === 'topics/수박'));
  const kin = await h.mdAs('people/박영수', 'jieun');
  assert.match(kin, /> 박영수 — 어머님의 남편\. 기억 2개에 나와요\./, 'the private wedding does not count');
  assert.ok(!/경주|영감|명동성당|aliases/.test(kin), 'nothing from her private conversation or private memories');
  assert.equal((await h.brain.viewAs('people/박영수', 'jieun'))?.projected, true);
  assert.equal(h.brain.view('people/박영수', 'jieun'), null, 'the synchronous (full-brain) view never answers a family member');
  assert.equal(await h.brain.viewAs('memories/mem-wedding-1976', 'jieun'), null);
  const rows = (await h.brain.indexAs('jieun'))!.rows.map(r => r.slug);
  assert.ok(!rows.includes('memories/mem-wedding-1976') && !rows.includes('people/순덕') && !rows.includes('places/gyeongju'));
  assert.ok(rows.includes('memories/mem-haeundae-1988') && rows.includes('self/me'));
  const selfKin = await h.mdAs('self/me', 'jieun');
  assert.ok(selfKin.length > 0 && !/명동성당/.test(selfKin), 'her page for the family: no private memory');
  assert.equal(await h.brain.indexAs('stranger'), null);
  assert.equal(await h.brain.viewAs('self/me', 'stranger'), null);
  assert.deepEqual(await h.brain.visibleSlugsAs('kin', ['people/순덕', 'people/박영수']), ['people/박영수']);
  const before = h.brain.store.counts().entries;
  h.say('혈압이 140에 90이야. 약은 먹었어');
  assert.equal(h.brain.store.counts().entries, before, 'health never enters the memory brain');
  h.done();
});

test('dream cycle: merges a given-name page, adds missed cross-references, recurring topics, writes a report page', async () => {
  const mems = KO_MEMS();
  const h = harness('ko', mems);
  h.brain.rebuild();
  h.say('정순이가 시집가던 날 많이 울었어');
  assert.ok(h.brain.store.page('people/정순'));
  const sister: Memory = { id: 'mem-sister', ownerId: 'mom', status: 'saved', title: '정순이 결혼식', story: '동생 정순이가 시집가던 날이었다.', summary: '여동생 정순이의 결혼식.', year: 1980, people: [{ name: '김정순', relation: '여동생' }], event: '결혼식', emotions: [], tags: [], visibility: 'private', createdAt: '2026-11-26T07:00:00Z' };
  mems.push(sister);
  h.brain.ingestMemory(sister);
  const r = h.brain.dream();
  assert.deepEqual(r.merged.map(m => [m.from, m.into]), [['people/정순', 'people/김정순']]);
  assert.ok(r.linksAdded >= 1);
  assert.ok(h.brain.store.allLinks().some(l => l.from === 'memories/mem-haeundae-1988' && l.to === 'people/박민준' && l.type === 'mentions'), '민준이 is in the story but not tagged');
  assert.match(h.md('people/박민준'), /「1988년 여름, 해운대 가족 피서」 이야기 속에 나와요/);
  assert.ok(h.brain.store.page('topics/수박'), 'a tag in two memories becomes a topic page');
  assert.match(h.md('topics/수박'), /> 수박 — 여러 기억에 나오는 이야깃거리 \(2개\)\./);
  assert.equal(r.slug, 'sources/maintenance-2026-11-26');
  assert.match(h.md(r.slug), /## 정리한 내용\n\n- \[정순 → 김정순 \(이름이 같아요\)\]\(people\/김정순\)/);
  assert.equal(await h.brain.viewAs(r.slug, 'jieun'), null, 'maintenance reports are for her and the Director');
  assert.ok(h.changes.some(c => c.why === 'dream'));
  h.done();
});

test('English: the same structure in the default product language', () => {
  const mems: Memory[] = [{ id: 'mem-beach', ownerId: 'mom', status: 'saved', title: 'Summer 1988, family vacation at Haeundae Beach', story: 'The whole family went to Haeundae.', summary: 'Cold waves and watermelon at Haeundae.', year: 1988, era: '1980s', season: 'Summer', place: 'Haeundae Beach, Busan', placeId: 'busan-haeundae', people: [{ name: 'Youngsu Park', relation: 'husband' }], event: 'Family trip', emotions: ['Joy'], tags: ['watermelon'], visibility: 'family', createdAt: '2026-11-20T06:00:00Z' }];
  const h = harness('en', mems);
  h.brain.rebuild();
  const r = h.say('My husband was from Gyeongju, you know');
  assert.ok(r.touched.includes('people/youngsu-park'));
  const p = h.md('people/youngsu-park');
  assert.match(p, /> Youngsu Park — her husband\. Appears in 1 memories\./);
  assert.match(p, /- Hometown: Gyeongju/);
  assert.match(p, /- Passed away: 2019/);
  assert.match(h.md('self/me'), /## Family/);
  h.done();
});

test('mixed-case memory ids (uid) resolve: page links, focus, visibility pushes', async () => {
  const mems = KO_MEMS();
  const h = harness('ko', mems);
  h.brain.rebuild();
  const m: Memory = { id: 'mem-AbC12xyz', ownerId: 'mom', status: 'saved', title: '1984년 봄, 경주 불국사 가족여행', story: '다보탑 앞에서 사진을 찍었다.', summary: '불국사 가족여행.', year: 1984, place: '경주 불국사', placeId: 'gyeongju-bulguksa', people: [{ name: '박영수', relation: '남편' }], emotions: [], tags: [], visibility: 'family', createdAt: '2026-11-26T08:00:00Z' };
  mems.push(m);
  h.brain.ingestMemory(m);
  const line = h.brain.view('people/박영수', 'mom')!.page.compiled.flatMap(s => s.lines).find(l => l.text.startsWith('1984년 봄'));
  assert.equal(line?.ref, 'memories/mem-abc12xyz');
  assert.ok(h.brain.view(line!.ref!, 'mom'), 'the link opens the page');
  assert.ok(await h.brain.viewAs(line!.ref!, 'jieun'), 'shared: the family can open it too');
  h.changes.length = 0;
  h.brain.notifyAround('memories/mem-abc12xyz', 'visibility');
  assert.ok(h.changes.some(c => c.why === 'visibility' && c.slugs.includes('people/박영수')));
  h.done();
});

test('a new story is not a retelling: an unmatched place or a generic event never lands on a saved memory', () => {
  const h = harness();
  h.brain.rebuild();
  h.brain.setFocus('mem-haeundae-1988'); // Tachi just talked about Haeundae
  // she starts telling a different trip: same generic event (가족여행), another place, another year
  const r1 = h.say('1984년 봄이었어. 경주 불국사로 가족여행 갔을 때야');
  assert.ok(!r1.touched.includes('memories/mem-haeundae-1988'), 'a place no memory has means a different story');
  const r2 = h.say('그해 가족여행 때 민준이가 자꾸 도망갔지');
  assert.ok(!r2.touched.includes('memories/mem-haeundae-1988'), 'an event alone with no matching year is not that memory');
  // while a new story is being told (interview / draft), nothing is matched or corrected on saved memories
  h.brain.setFocus('mem-haeundae-1988');
  const r3 = h.brain.ingestMessage({ text: '아니 그게 1985년이었어', msgId: 'ns1', userId: 'mom', newStory: true });
  assert.equal(r3.patch, undefined);
  assert.ok(!r3.touched.includes('memories/mem-haeundae-1988'));
  const page = h.md('memories/mem-haeundae-1988');
  assert.ok(!/1984|1985|도망/.test(page), 'the saved Haeundae memory is untouched');
  // a real retelling still works: the place she names
  const r4 = h.say('해운대 바닷물이 참 차가웠지');
  assert.ok(r4.touched.includes('memories/mem-haeundae-1988'));
  h.done();
});
