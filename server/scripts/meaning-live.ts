// Live check of P3 against Gemini (needs a Gemini key; not part of npm test):
//   GEMINI_API_KEY=… NODE_USE_ENV_PROXY=1 TACHI_LOCALE=ko npx tsx server/scripts/meaning-live.ts
// Real embeddings for the seed, her recall questions over real sockets (meaning when no name matches), the LLM pass on
// a message the rules only half understand, page narratives for her and for the family, with timings.
import '../util/env';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect, type Socket } from 'socket.io-client';
import { SENIOR_ROOM_ID, TACHI_ID } from '../../shared/constants';
import type { BrainPageView } from '../../shared/memoryBrain';
import type { Bootstrap, ClientToServerEvents, Message, RecallCardPayload, ServerToClientEvents } from '../../shared/types';
import { createApp } from '../orchestrator/app';
import { llmPassStats, settleLlmPasses } from '../orchestrator/memoryBrain';

type S = Socket<ServerToClientEvents, ClientToServerEvents>;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const out: Record<string, unknown> = {};

async function main() {
  process.env.TACHI_NARRATE_DEBOUNCE_MS = '200';
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-live3-'));
  const { listen, close, ctx } = await createApp({ port: 0, dataDir, paceMs: 200, quiet: true, locale: 'ko', book: { tickMs: 0 } });
  ctx.brain.setActiveModel('gemini-flash');
  console.log('model', ctx.brain.getModelState().active, 'live', ctx.brain.isLive(), 'embedder', ctx.embedder.model, ctx.embedder.available());
  let t = Date.now();
  await ctx.embeddings.flush();
  out.embedSeed = { ms: Date.now() - t, ...ctx.embeddings.stats, memories: ctx.db.vectors.count('memory'), pages: ctx.db.vectors.count('page') };
  console.log('seed embedded', JSON.stringify(out.embedSeed));

  const url = `http://localhost:${await listen(0)}`;
  const sock = connect(url, { transports: ['websocket'], forceNew: true }) as S;
  const msgs: Message[] = [];
  sock.on('message:new', m => msgs.push(m));
  await new Promise<void>(r => sock.on('connect', () => r()));
  await new Promise<Bootstrap>((res, rej) => sock.emit('hello', { userId: 'mom' }, b => ('error' in b ? rej(new Error(b.error)) : res(b))));
  const say = async (text: string) => {
    const t0 = Date.now(); const seen = msgs.length;
    sock.emit('message:send', { roomId: SENIOR_ROOM_ID, text, clientId: `c_${Math.random().toString(36).slice(2)}` }, () => undefined);
    while (Date.now() - t0 < 30000) {
      const reply = msgs.slice(seen).filter(m => m.roomId === SENIOR_ROOM_ID && m.senderId === TACHI_ID);
      if (reply.length) { await sleep(1500); const all = msgs.slice(seen).filter(m => m.roomId === SENIOR_ROOM_ID && m.senderId === TACHI_ID); return { ms: Date.now() - t0, all }; }
      await sleep(50);
    }
    return { ms: -1, all: [] as Message[] };
  };

  const recalls: unknown[] = [];
  for (const q of ['차가운 바다 기억나?', '하얀 드레스 입었던 날 기억나?', '손주 돌잔치 기억나?']) {
    const direct = await ctx.recall(q);
    const r = await say(q);
    const card = r.all.find(m => m.kind === 'recall_card')?.payload as RecallCardPayload | undefined;
    const row = { q, recall: direct.hits.map(h => `${h.memoryId}(${h.via})`), semanticUsed: direct.semanticUsed, embedMs: direct.ms.embed && Math.round(direct.ms.embed), recallMs: Math.round(direct.ms.total),
      replyMs: r.ms, card: card ? { memoryId: card.memoryId, via: card.via, query: card.query } : null, reply: r.all.map(m => m.text).filter(Boolean).join(' / ').slice(0, 140) };
    recalls.push(row);
    console.log(JSON.stringify(row));
  }
  out.recalls = recalls;

  const message = '우리 큰오빠 김철수는 평생 철도청에 다녔어. 정숙이랑은 남산에서 소풍 갔었지. 혈압약은 아침에 먹었어';
  t = Date.now();
  await say(message);
  await settleLlmPasses();
  out.llmPass = { ms: Date.now() - t, ...llmPassStats };
  console.log('llm pass', JSON.stringify(out.llmPass));
  const view = (slug: string, who = 'mom') => ctx.memory.view(slug, who) as BrainPageView | null;
  const chul = view('people/김철수');
  out.chul = chul ? { relation: chul.page.relation, timeline: chul.timeline.map(e => `${e.method ?? 'rule'}: ${e.summary}${e.quote ? ` "${e.quote}"` : ''}`), narrative: chul.page.narrative?.sentences } : null;
  console.log('김철수', JSON.stringify(out.chul));
  const self = view('self/me');
  out.selfClaims = self?.timeline.filter(e => e.method === 'llm').map(e => `${e.summary} "${e.quote}"`);
  console.log('self (llm)', JSON.stringify(out.selfClaims));
  for (const [slug, who] of [['people/박영수', 'mom'], ['people/박영수', 'jieun'], ['memories/mem-haeundae-1988', 'mom'], ['memories/mem-haeundae-1988', 'jieun'], ['self/me', 'mom']] as const) {
    const v = view(slug, who);
    console.log(`narrative ${slug} as ${who}:`, JSON.stringify(v?.page.narrative?.sentences ?? null));
    (out.narratives ??= [] as unknown[]) as unknown[];
    (out.narratives as unknown[]).push({ slug, who, sentences: v?.page.narrative?.sentences ?? null });
  }
  out.health = !JSON.stringify(ctx.memory.store.allEntries()).includes('혈압약');
  console.log('health never entered:', out.health);
  fs.mkdirSync('docs/memory/live-p3', { recursive: true });
  fs.writeFileSync('docs/memory/live-p3/report.json', JSON.stringify(out, null, 2));
  sock.close();
  await close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
