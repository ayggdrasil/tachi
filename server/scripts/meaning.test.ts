// Meaning search + the LLM passes, end to end in the running app.   TACHI_LOCALE=ko npx tsx server/scripts/meaning.test.ts
// A fake embedder and a scripted LLM (memoryJson only; everything else is the offline brain) stand in for Gemini:
// saved memories get vectors, her recall question with no matching name finds the memory by meaning over real sockets,
// the LLM pass after the reply adds checked evidence, pages get narratives, and the family never sees either.
import '../util/env';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect, type Socket } from 'socket.io-client';
import { SENIOR_ROOM_ID, TACHI_ID } from '../../shared/constants';
import type { BrainPageView } from '../../shared/memoryBrain';
import type { Bootstrap, ClientToServerEvents, Message, RecallCardPayload, SendAck, ServerToClientEvents } from '../../shared/types';
import { createBrain } from '../brain/index';
import type { Brain } from '../brain/contract';
import { fakeEmbedder } from '../memory/embedder';
import { createApp } from '../orchestrator/app';
import { brainHearsSenior, llmPassStats, settleLlmPasses } from '../orchestrator/memoryBrain';

type S = Socket<ServerToClientEvents, ClientToServerEvents>;
let failures = 0;
const check = (ok: unknown, label: string) => { console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}`); if (!ok) failures++; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitFor<T>(label: string, fn: () => T | undefined | false | null, timeoutMs = 15000): Promise<T | undefined> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { const v = fn(); if (v) return v; await sleep(25); }
  check(false, `timeout: ${label}`);
  return undefined;
}

// ── the stand-ins ──
const embedder = fakeEmbedder(256, { '파도 소리': '해운대 피서 튜브 수박 여름 바다' });
const calls: { name: string; user: string }[] = [];
let llmOn = false;
const real = createBrain();
const brain: Brain = {
  ...real,
  async memoryJson(name, prompt) {
    calls.push({ name, user: prompt.user });
    if (!llmOn) return { value: undefined, model: 'demo', fallback: true, source: 'heuristic' };
    if (name === 'memoryExtract') {
      return { value: {
        people: [{ name: '김철수', relation: '오빠', quote: '큰오빠 김철수는' }, { name: '최영호', quote: '최영호랑 놀았지' }],
        claims: [{ about: '김철수', key: 'job', value: '철도청', quote: '철도청에 다녔어' }],
      }, model: 'Scripted LLM', fallback: false, source: 'llm' };
    }
    const ids = [...prompt.user.matchAll(/^\[(\d+)\]/gm)].map(m => Number(m[1]));
    return { value: { sentences: [
      { text: '타치가 들은 이야기를 모아 정리했어요.', cites: ids.slice(0, 1) },
      { text: '1999년에도 그랬다고 하셨어요.', cites: ids.slice(0, 1) }, // a number nobody said: removed
    ] }, model: 'Scripted LLM', fallback: false, source: 'llm' };
  },
};

async function client(url: string, id: string) {
  const sock = connect(url, { transports: ['websocket'], forceNew: true }) as S;
  const c = { id, sock, msgs: [] as Message[], updates: [] as { slugs: string[]; why: string }[] };
  sock.on('message:new', m => c.msgs.push(m));
  sock.on('brain:update', u => c.updates.push(u));
  await new Promise<void>(r => sock.on('connect', () => r()));
  await new Promise<Bootstrap>((res, rej) => sock.emit('hello', { userId: id }, b => ('error' in b ? rej(new Error(b.error)) : res(b))));
  return c;
}
const page = (c: { sock: S }, slug: string) => new Promise<BrainPageView | { error: string }>(r => c.sock.emit('brain:page', { slug }, r));

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-meaning-'));
  process.env.TACHI_NARRATE_DEBOUNCE_MS = '10';
  process.env.TACHI_NARRATE_COOLDOWN_MS = '0';
  const { listen, close, ctx } = await createApp({ port: 0, dataDir, paceMs: 20, quiet: true, book: { tickMs: 0 }, brain, embedder });
  const url = `http://localhost:${await listen(0)}`;

  // ── vectors for the seed ──
  await ctx.embeddings.flush();
  check(ctx.db.vectors.count('memory') === 3 && ctx.db.vectors.count('page') >= 5, `seeded memories and pages have vectors (${ctx.db.vectors.count('memory')} + ${ctx.db.vectors.count('page')})`);
  check(calls.length === 0, 'the offline brain never calls the LLM passes');

  // ── recall by meaning over real sockets ──
  const mom = await client(url, 'mom');
  const jieun = await client(url, 'jieun');
  const t0 = Date.now();
  const ack = await new Promise<SendAck>(r => mom.sock.emit('message:send', { roomId: SENIOR_ROOM_ID, text: '파도 소리 들리던 날 기억나?', clientId: 'c_meaning_1' }, r));
  const card = await waitFor('recall card', () => mom.msgs.find(m => m.roomId === SENIOR_ROOM_ID && m.senderId === TACHI_ID && m.kind === 'recall_card' && Date.parse(m.createdAt) >= t0 - 1000 && m.id !== ack.id));
  const p = card?.payload as RecallCardPayload | undefined;
  check(p?.memoryId === 'mem-haeundae-1988' && p.via === 'semantic', `no name in the question, found by meaning (${p?.memoryId}, via ${p?.via})`);
  check(/^embeddings\[memory:mem-haeundae-1988\] cosine 0\.\d\d \(fake@256\)/.test(p?.query ?? ''), `the card says how (${p?.query})`);
  const r2 = await ctx.recall('해운대 기억나?');
  check(r2.hits[0]?.via === 'graph' && !r2.semanticUsed, 'a name answers by itself: no embedding call');

  // ── a new memory gets its vector after the reply ──
  const mem = { ...ctx.db.memories.get('mem-graduation-1999')!, id: 'mem-new-1', title: '1965년 봄, 남산 소풍', story: '정숙이랑 남산에 소풍을 갔다.', summary: '남산 소풍.', createdAt: new Date().toISOString() };
  ctx.db.memories.put(mem);
  ctx.memory.ingestMemory(mem);
  ctx.embeddings.touchMemory(mem.id);
  await ctx.embeddings.flush();
  check(!!ctx.db.vectors.get('memory', 'mem-new-1'), 'a newly saved memory is embedded');
  ctx.db.memories.delete('mem-new-1');
  ctx.embeddings.touchMemory('mem-new-1');
  await ctx.embeddings.flush();
  check(!ctx.db.vectors.get('memory', 'mem-new-1'), 'a removed memory loses its vector');

  // ── the LLM pass after the reply (live) ──
  ctx.memory.settle();
  await sleep(100);
  llmOn = true;
  const live = ctx.brain.isLive;
  ctx.brain.isLive = () => true;
  const famBefore = jieun.updates.length;
  await brainHearsSenior('mom', '우리 큰오빠 김철수는 철도청에 다녔어. 혈압약은 아침에 먹었어', 'msg-llm-1');
  await settleLlmPasses();
  check(calls.some(c => c.name === 'memoryExtract'), 'her message went through the LLM pass');
  const chul = await page(mom, 'people/김철수');
  check(!('error' in chul) && chul.timeline.some(e => e.method === 'llm' && e.claim?.key === 'job' && e.claim.value === '철도청'), 'checked evidence: 김철수 worked at 철도청 (found by AI)');
  check(!('error' in chul) && chul.page.relation === '오빠', 'his relation came with it');
  check('error' in (await page(mom, 'people/최영호')), "a name she never said (최영호) was dropped");
  check(llmPassStats.extractDropped >= 1, `dropped what her words did not support (${llmPassStats.lastDrops.join(', ')})`);
  check(!(await page(mom, 'self/me') as BrainPageView).timeline.some(e => /혈압/.test(e.quote ?? '')), 'health never enters');
  check(calls.filter(c => c.name === 'memoryNarrative').length > 0, 'pages that changed were narrated');
  const momPage = await page(mom, 'people/김철수') as BrainPageView;
  check(momPage.page.narrative?.sentences.length === 1 && /정리했어요/.test(momPage.page.narrative.sentences[0].text), 'her page tells it in a sentence; the sentence with an unsaid number was removed');
  check(/정리했어요\. \[\d+\]/.test(momPage.markdown), 'the markdown cites the evidence');
  await sleep(200);
  const famGot = jieun.updates.slice(famBefore);
  if (famGot.length) console.log('        family pushes:', JSON.stringify(famGot));
  check(famGot.length === 0, 'the family heard nothing about her conversation: no push, not even a family narrative');
  check('error' in (await page(jieun, 'people/김철수')), 'and cannot open what came from it');
  // a shared memory changing → family tellings are written too, from family-visible evidence only
  const callsBefore = calls.length;
  const hae = ctx.db.memories.get('mem-haeundae-1988')!;
  ctx.memory.ingestMemory({ ...hae, tags: [...hae.tags, '파라솔'] });
  ctx.memory.settle();
  await settleLlmPasses();
  const famCalls = calls.slice(callsBefore).filter(c => c.name === 'memoryNarrative');
  check(famCalls.length > 0 && famCalls.every(c => !/큰오빠|철도청/.test(c.user)), 'no narrative prompt ever carries what she said in conversation to a family telling');
  const famView = await page(jieun, 'memories/mem-haeundae-1988');
  check(!('error' in famView) && !!famView.page.narrative, 'the family get their own telling of the shared memory');
  ctx.brain.isLive = live;

  mom.sock.close(); jieun.sock.close();
  await close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(failures ? `\n${failures} FAILED` : '\nMEANING OK');
  process.exit(failures ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
