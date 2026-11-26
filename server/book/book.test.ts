// Unit tests for the Memory Book's pure logic.  npx tsx --test server/book/book.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { BOOK_PLANS, CHAPTERS, planByKey, quote, type BookProject, type BookQuestion, type BookSession, type BookStory, type SessionTurn } from '../../shared/book';
import { computeSchedule, kstInstant, kstParts, nextQuestion, sessionDue, weekStart } from './schedule';
import { transitionBlocker } from './state';
import { isNonAnswer, parseAge, parsePeople, parsePlace, parseYear, tidySpoken } from './ko';
import { createBookAI, heuristicFollowUp, heuristicStory, opening, titleFromQuestion, validateDraft, type LlmJson } from './ai';
import { createSealer, hashToken, tokenFrom } from './auth';
import { openBookDb } from './db';
import { Outbox } from './notify';
import { composeManuscript, renderBookHtml } from './render';

const NOW = '2026-12-01T01:00:00.000Z';
function project(over: Partial<BookProject> = {}): BookProject {
  const plan = planByKey('classic')!;
  return {
    id: 'bp_1', code: 'TB-TEST', stage: 'interviewing', stageChangedAt: NOW, plan: 'classic', copies: 1, quote: quote(plan, 0),
    occasion: 'palsun', title: '김순자의 여든 해', senior: { name: '김순자', callName: '어머니', birthYear: 1947, hasPhone: false },
    voice: 'spoken', cadence: { days: [2, 5], hour: 10 }, payment: { method: 'bank', status: 'paid', orderId: 'tb_x' },
    referralCode: 'ABCDEF', createdAt: NOW, updatedAt: NOW, ...over,
  };
}
const q = (over: Partial<BookQuestion>): BookQuestion => ({ id: 'q', projectId: 'bp_1', chapter: 'roots', text: '고향은 어떤 곳이었어요?', source: 'plan', status: 'queued', order: 0, createdAt: NOW, ...over });
const session = (answers: string[], over: Partial<BookSession> = {}): BookSession => ({
  id: 'bs_1', projectId: 'bp_1', questionId: 'q', status: 'open', followUps: 0, startedAt: NOW,
  turns: ([{ role: 'tachi', text: '질문', at: NOW }, ...answers.flatMap(a => [{ role: 'senior', text: a, at: NOW }, { role: 'tachi', text: '후속', at: NOW }])] as SessionTurn[]).slice(0, answers.length * 2), ...over,
});
const story = (over: Partial<BookStory>): BookStory => ({
  id: 's', projectId: 'bp_1', chapter: 'roots', title: '제목', body: '본문입니다.', people: [], photoIds: [], status: 'draft', hidden: false, source: 'heuristic',
  version: 1, hearts: [], comments: [], createdAt: NOW, updatedAt: NOW, ...over,
});

// ── pricing ─────────────────────────────────────────────────────────────────
test('quote: extra copies capped at 10, discount capped at half', () => {
  const classic = planByKey('classic')!;
  assert.equal(quote(classic, 2).totalKrw, 249_000 + 2 * 39_000);
  assert.equal(quote(classic, 50).extraCopies, 10);
  assert.equal(quote(classic, 0, 999_999).discountKrw, Math.floor(249_000 / 2));
  assert.equal(quote(classic, 1).copies, 2);
  assert.equal(BOOK_PLANS.filter(p => p.recommended).length, 1);
});
test('question bank: every plan question has a short title', () => {
  for (const c of CHAPTERS) assert.equal(c.titles.length, c.questions.length, c.key);
  assert.equal(CHAPTERS.reduce((a, c) => a + c.questions.length, 0), 39);
});

// ── schedule ────────────────────────────────────────────────────────────────
test('schedule: far occasion keeps the plan’s 6-week rhythm, delivered before the day', () => {
  const s = computeSchedule({ plan: 'classic', copies: 1, occasionDate: '2027-06-01' }, '2026-12-01');
  assert.equal(s.interviewEnd, '2027-01-12');
  assert.equal(s.approveBy, '2027-01-17');
  assert.equal(s.deliverBy, '2027-01-27');
  assert.equal(s.rush, false);
  assert.ok(s.sessionsPerWeek >= 2 && s.sessionsPerWeek <= 4);
});
test('schedule: a close occasion plans backwards and flags rush', () => {
  const s = computeSchedule({ plan: 'classic', copies: 1, occasionDate: '2027-01-10' }, '2026-12-01');
  // 2027-01-10 − 3 buffer − 10 print − 5 review = 2026-12-23
  assert.equal(s.interviewEnd, '2026-12-23');
  assert.equal(s.deliverBy, '2027-01-07');
  assert.equal(s.rush, false); // 22-day window
  const tight = computeSchedule({ plan: 'classic', copies: 1, occasionDate: '2026-12-20' }, '2026-12-01');
  assert.equal(tight.rush, true);
  assert.equal(tight.interviewEnd, '2026-12-11'); // stretched to the 10-day minimum
  assert.equal(tight.sessionsPerWeek, 4);
});
test('schedule: digital needs only 2 production days; family plan interviews 8 weeks', () => {
  assert.equal(computeSchedule({ plan: 'digital', copies: 0 }, '2026-12-01').deliverBy, '2027-01-19');
  assert.equal(computeSchedule({ plan: 'family', copies: 3 }, '2026-12-01').interviewEnd, '2027-01-26');
});
test('KST helpers', () => {
  const p = kstParts(new Date('2026-12-01T01:30:00Z'));
  assert.deepEqual(p, { ymd: '2026-12-01', day: 2, hour: 10, minute: 30 });
  assert.equal(kstInstant('2026-12-01', 10), '2026-12-01T01:00:00.000Z');
  assert.equal(weekStart(new Date('2026-12-06T12:00:00Z')), '2026-11-30'); // Sun 21:00 KST → Monday of that week
  assert.equal(sessionDue({ days: [2, 5], hour: 10 }, new Date('2026-12-01T01:00:00Z')), true);
  assert.equal(sessionDue({ days: [2, 5], hour: 10 }, new Date('2026-12-01T00:59:00Z')), false);
  assert.equal(sessionDue({ days: [2, 5], hour: 10 }, new Date('2026-12-02T03:00:00Z')), false);
});

// ── question order ─────────────────────────────────────────────────────────
test('next question: family first (oldest), then the thinnest chapter, skipped last', () => {
  const qs = [
    q({ id: 'p-roots', chapter: 'roots', order: 0 }), q({ id: 'p-youth', chapter: 'youth', order: 100 }),
    q({ id: 'fam2', source: 'family', chapter: 'love', createdAt: '2026-12-02T00:00:00Z', order: 10_001 }),
    q({ id: 'fam1', source: 'photo', chapter: 'moments', createdAt: '2026-12-01T00:00:00Z', order: 10_000 }),
    q({ id: 'skip', chapter: 'work', status: 'skipped', order: 1200 }),
  ];
  assert.equal(nextQuestion(qs, [])?.id, 'fam1');
  const noFam = qs.filter(x => x.source === 'plan');
  assert.equal(nextQuestion(noFam, [])?.id, 'p-roots');
  assert.equal(nextQuestion(noFam, [story({ chapter: 'roots' })])?.id, 'p-youth', 'roots already has a story → youth');
  assert.equal(nextQuestion(noFam.filter(x => x.status === 'skipped'), [])?.id, 'skip');
  assert.equal(nextQuestion([], []), undefined);
});

// ── guards ─────────────────────────────────────────────────────────────────
test('stage guards', () => {
  const p = project({ stage: 'awaiting_payment', payment: { method: 'bank', status: 'pending', orderId: 'x' } });
  assert.match(transitionBlocker('awaiting_payment', 'onboarding', { project: p, stories: [] })!, /결제/);
  assert.match(transitionBlocker('awaiting_payment', 'review', { project: p, stories: [] })!, /바로 갈 수 없어요/);
  assert.match(transitionBlocker('interviewing', 'drafting', { project: project(), stories: [] })!, /이야기가 아직 없어요/);
  assert.equal(transitionBlocker('interviewing', 'drafting', { project: project(), stories: [] }, true), undefined, 'operator can force a soft guard');
  assert.match(transitionBlocker('review', 'production', { project: project({ stage: 'review' }), stories: [] })!, /승인/);
  assert.match(transitionBlocker('review', 'production', { project: project({ stage: 'review', approvedAt: NOW }), stories: [] })!, /배송지/);
  assert.equal(transitionBlocker('production', 'completed', { project: project({ copies: 0 }), stories: [] }), undefined);
  assert.match(transitionBlocker('production', 'completed', { project: project({ copies: 1 }), stories: [] })!, /배송 후/);
  assert.match(transitionBlocker('production', 'shipped', { project: project(), stories: [] })!, /송장/);
});

// ── Korean parsing ─────────────────────────────────────────────────────────
test('years and ages', () => {
  assert.deepEqual(parseYear('1969년 봄이었어'), { year: 1969 });
  assert.deepEqual(parseYear('69년에 시집왔지'), { year: 1969 });
  assert.deepEqual(parseYear('70년대 얘기야'), { decade: 1970 });
  assert.deepEqual(parseYear('스무 살 때', 1947), { year: 1967 });
  assert.deepEqual(parseYear('열여덟 살에 서울 왔어', 1950), { year: 1968 });
  assert.deepEqual(parseYear('3년 전에'), {});
  assert.equal(parseAge('서른다섯 살'), 35);
  assert.equal(parseAge('25살'), 25);
});
test('places use the speaker’s own words; people from relation words', () => {
  assert.equal(parsePlace('명동 예식장에서 했지'), '명동');
  assert.equal(parsePlace('부산에서 살았어'), '부산');
  assert.equal(parsePlace('그냥 집에 있었어'), undefined);
  assert.deepEqual(parsePeople('남편이랑 큰딸하고 갔지'), ['남편', '큰딸']);
  assert.deepEqual(parsePeople('엄마가 해 주던 국수'), ['어머니']);
});
test('tidy spoken text and non-answers', () => {
  assert.equal(tidySpoken('음 그때 그때 우리 집은   초가집이었어'), '그때 우리 집은 초가집이었어.');
  assert.ok(isNonAnswer('몰라'));
  assert.ok(isNonAnswer('기억이 안 나'));
  assert.ok(!isNonAnswer('기억이 안 나는 게 아니라 너무 많아서 무엇부터 말할지 모르겠어'));
});

// ── interviewer ────────────────────────────────────────────────────────────
test('opening credits the family member who asked', () => {
  const asker = { id: 'm', projectId: 'bp_1', role: 'family' as const, name: '김민지', relation: '딸', createdAt: NOW };
  const o = opening({ project: project(), question: q({ source: 'family', text: '아빠를 어떻게 만났어요?' }), session: session([]), asker }, false);
  assert.match(o.reply, /딸 민지가/);
  assert.match(o.reply, /아빠를 어떻게 만났어요\?$/);
  const first = opening({ project: project(), question: q({}), session: session([]) }, true);
  assert.match(first.reply, /저는 타치예요/);
});
test('heuristic follow-up: skip offer, missing slots, cap', () => {
  const p = project();
  const nonAns = heuristicFollowUp({ project: p, question: q({}), session: session(['몰라']) });
  assert.ok(nonAns.quickReplies.includes('다른 질문 주세요') && !nonAns.done);
  const r1 = heuristicFollowUp({ project: p, question: q({ chapter: 'roots' }), session: session(['초가집에서 살았어']) });
  assert.equal(r1.slot, 'when');
  assert.match(r1.reply, /[?？]$/);
  const r2 = heuristicFollowUp({ project: p, question: q({ chapter: 'roots' }), session: session(['스무 살 때 남편이랑 초가집에서 살았어']) });
  assert.notEqual(r2.slot, 'when', 'when already answered');
  assert.notEqual(r2.slot, 'who', 'who already answered');
  const capped = heuristicFollowUp({ project: p, question: q({}), session: session(['가', '나', '다', '라'], { followUps: 3 }) });
  assert.ok(capped.done && !/[?？]/.test(capped.reply));
  const stop = heuristicFollowUp({ project: p, question: q({}), session: session(['오늘은 그만할래']) });
  assert.ok(stop.done);
});
test('family question → story title', () => {
  assert.equal(titleFromQuestion('엄마, 아빠를 처음 만났을 때 어땠어요?'), '아빠를 처음 만났을 때');
  assert.equal(titleFromQuestion('제가 태어나던 날 기억나세요?'), '제가 태어나던 날');
  assert.equal(titleFromQuestion('할머니(엄마의 엄마)는 어떤 분이셨어요? 성격은요?'), undefined);
});
test('offline story keeps her words and invents nothing', () => {
  const s = heuristicStory({ project: project(), question: q({ chapter: 'love' }), session: session(['스물셋에 중매로 만났지. 1969년 봄이었어.', '경주 외갓집 마당에서 처음 봤어.']) });
  assert.match(s.body, /중매로 만났지/);
  assert.equal(s.year, 1969);
  assert.equal(s.place, '경주');
  assert.equal(s.needsCheck, false);
  assert.equal(heuristicStory({ project: project(), question: q({ chapter: 'love', title: '처음 만난 날' }), session: session(['중매로 만났지']) }).title, '처음 만난 날');
  assert.ok(s.pullQuote && '스물셋에 중매로 만났지. 1969년 봄이었어. 경주 외갓집 마당에서 처음 봤어.'.includes(s.pullQuote.replace(/\.$/, '')));
});

// ── fidelity guard for live drafts ─────────────────────────────────────────
test('live draft: invented year/place/name is flagged, quote must be verbatim', () => {
  const input = { project: project(), question: q({ chapter: 'love' }), session: session(['스물셋에 중매로 만났지.', '외갓집 마당에서 처음 봤는데 말수가 적었어. 마음이 참 설렜어.']) };
  const fb = heuristicStory(input);
  const good = validateDraft({ title: '중매로 만난 사람', body: '스물셋에 중매로 그 사람을 만났지. 외갓집 마당에서 처음 봤는데, 말수가 적은 사람이었어. 마음이 참 설렜어. 지금도 그 마당이 눈에 선해.', pullQuote: '마음이 참 설렜어', year: 1970, people: ['그 사람', '외갓집'] }, input, fb)!;
  assert.equal(good.needsCheck, false);
  assert.equal(good.year, 1970, 'birth year 1947 + 23 = 1970 is derivable');
  assert.equal(good.pullQuote, '마음이 참 설렜어');
  const bad = validateDraft({ title: '명동의 봄', body: '1968년 명동성당에서 박영수 씨를 처음 만났다. 그날은 봄비가 내렸고 우리는 오래 걸었다. 마음이 설렜다.', pullQuote: '봄비가 내렸다', year: 1968, place: '명동성당', people: ['박영수'] }, input, fb)!;
  assert.equal(bad.needsCheck, true);
  assert.equal(bad.year, fb.year, 'unstated year is not trusted');
  assert.equal(bad.place, fb.place, 'unstated place is not trusted');
  assert.equal(bad.pullQuote, fb.pullQuote, 'non-verbatim quote replaced');
  assert.deepEqual(bad.people, fb.people);
  assert.equal(validateDraft({ title: 'x', body: '짧아' }, input, fb), undefined);
});

test('AI with a fake LLM: live follow-up, fallback on errors', async () => {
  const input = { project: project(), question: q({}), session: session(['초가집에서 살았어']) };
  const okLlm: LlmJson = async () => ({ json: { reply: '초가집이었군요. 마당에는 뭐가 있었어요?', done: false, quickReplies: ['감나무'] }, model: 'Fake' });
  const r = await createBookAI(okLlm).followUp(input);
  assert.equal(r.source, 'llm');
  assert.equal(r.value.reply, '초가집이었군요. 마당에는 뭐가 있었어요?');
  const noQ: LlmJson = async () => ({ json: { reply: '그렇군요.', done: false }, model: 'Fake' });
  assert.equal((await createBookAI(noQ).followUp(input)).source, 'heuristic', 'a follow-up without a question is rejected');
  const boom: LlmJson = async () => { throw new Error('timeout'); };
  assert.equal((await createBookAI(boom).followUp(input)).source, 'heuristic');
  assert.equal((await createBookAI(boom).writeStory(input)).source, 'heuristic');
  const offline: LlmJson = async () => undefined;
  assert.equal((await createBookAI(offline).writeStory(input)).source, 'heuristic');
  const capped = await createBookAI(okLlm).followUp({ ...input, session: { ...input.session, followUps: 3 } });
  assert.equal(capped.source, 'heuristic', 'the cap is deterministic');
});

// ── links ──────────────────────────────────────────────────────────────────
test('sealed tokens round-trip; tampering fails; bearer parsing', () => {
  const s = createSealer(Buffer.alloc(32, 7));
  const sealed = s.seal('abcdefghijklmnopqrstuvwx');
  assert.equal(s.open(sealed), 'abcdefghijklmnopqrstuvwx');
  assert.equal(createSealer(Buffer.alloc(32, 8)).open(sealed), undefined);
  assert.equal(hashToken('a').length, 64);
  assert.equal(tokenFrom({ headers: { authorization: 'Bearer tok123' } }), 'tok123');
  assert.equal(tokenFrom({ headers: {}, query: { t: 'x'.repeat(24) }, method: 'GET' }), 'x'.repeat(24));
  assert.equal(tokenFrom({ headers: {}, query: { t: 'x'.repeat(24) }, method: 'POST' }), undefined, '?t= only for GET');
});

// ── outbox ─────────────────────────────────────────────────────────────────
test('outbox: dedupe, manual waits, webhook delivers, log marks sent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-outbox-'));
  const db = openBookDb(dir);
  const got: unknown[] = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { got.push(JSON.parse(b)); res.writeHead(200); res.end(); }); });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/hook`;
  const p = project();
  const manual = new Outbox(db, 'manual', () => new Date(NOW));
  assert.ok(manual.enqueue({ project: p, template: 'new_story', to: { name: '김지은' }, text: 'a', dedupeKey: 'k1' }));
  assert.equal(manual.enqueue({ project: p, template: 'new_story', to: { name: '김지은' }, text: 'a', dedupeKey: 'k1' }), undefined);
  assert.equal(await manual.flush(() => 'TB'), 0);
  const hook = new Outbox(db, 'webhook', () => new Date(NOW), url);
  hook.enqueue({ project: p, template: 'shipped', to: { name: '김지은', phone: '010' }, text: 'b', link: 'L', dedupeKey: 'k2' });
  assert.equal(await hook.flush(() => 'TB-TEST'), 1);
  assert.deepEqual((got[0] as { project: string; text: string }).project, 'TB-TEST');
  const later = new Outbox(db, 'log', () => new Date(NOW));
  later.enqueue({ project: p, template: 'approved', to: { name: 'x' }, text: 'c', dedupeKey: 'k3', dueAt: '2027-01-01T00:00:00Z' });
  assert.equal(await later.flush(() => 'TB'), 0, 'not due yet');
  srv.close();
  db.close();
});

// ── manuscript & rendering ─────────────────────────────────────────────────
test('manuscript order: chapters in book order, years inside, hidden left out, overflow counted', () => {
  const ms = composeManuscript([
    story({ id: 'a', chapter: 'legacy', title: 'L' }), story({ id: 'b', chapter: 'roots', year: 1960, title: 'R60' }),
    story({ id: 'c', chapter: 'roots', year: 1955, title: 'R55' }), story({ id: 'd', chapter: 'roots', hidden: true, title: 'H' }),
  ], 2);
  assert.deepEqual(ms.chapters.map(c => c.key), ['roots', 'legacy']);
  assert.deepEqual(ms.chapters[0].stories.map(s => s.title), ['R55', 'R60']);
  assert.equal(ms.storyCount, 3);
  assert.equal(ms.overflow, 1);
  assert.deepEqual(ms.timeline.map(t => t.year), [1955, 1960]);
});
test('book HTML escapes everything people typed', () => {
  const html = renderBookHtml({
    project: project({ title: '<img src=x onerror=alert(1)>', dedication: '<script>alert(1)</script>' }),
    stories: [story({ title: '"><script>x</script>', body: '첫 문단 <b>굵게</b>\n\n둘째 문단', pullQuote: '<i>인용</i>' })],
    photos: [], letters: [], members: [], questions: [], mode: 'print',
  });
  assert.ok(!html.includes('<script>alert') && !html.includes('<script>x') && !html.includes('<img src=x'));
  assert.ok(html.includes('&lt;script&gt;') && html.includes('<p>둘째 문단</p>'));
  assert.ok(html.includes(CHAPTERS[0].title));
});
