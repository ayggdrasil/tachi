// Privacy by structure, end to end over real sockets.   TACHI_LOCALE=ko npx tsx server/scripts/forget.test.ts
// The family projection the database gives (family_* views, tachi_family role) equals its JavaScript twin; "그 얘기는
// 잊어줘" forgets what her message taught and removes her words; "해운대 기억 지워줘" asks once, then deletes the memory
// everywhere (record, brain, cards, family screens) and the database holds nothing of it; the audit log has ids, never words.
import '../util/env';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect, type Socket } from 'socket.io-client';
import { FAMILY_ROOM_ID, SENIOR_ROOM_ID, TACHI_ID } from '../../shared/constants';
import type { BrainPageRow } from '../../shared/memoryBrain';
import type { Bootstrap, ClientToServerEvents, GraphDelta, Message, SendAck, ServerToClientEvents } from '../../shared/types';
import { kinRowsFromStore } from '../memory/kin';
import { createApp } from '../orchestrator/app';
import { memoryVisibleToFamily } from '../orchestrator/core';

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
interface Client { id: string; sock: S; msgs: Message[]; updates: Message[]; removed: string[]; graphs: GraphDelta[] }
async function client(url: string, id: string): Promise<Client> {
  const sock = connect(url, { transports: ['websocket'], forceNew: true }) as S;
  const c: Client = { id, sock, msgs: [], updates: [], removed: [], graphs: [] };
  sock.on('message:new', m => c.msgs.push(m));
  sock.on('message:update', m => c.updates.push(m));
  sock.on('memory:remove', p => c.removed.push(p.memoryId));
  sock.on('graph:replace', d => c.graphs.push(d));
  await new Promise<void>(r => sock.on('connect', () => r()));
  await new Promise<Bootstrap>((res, rej) => sock.emit('hello', { userId: id }, b => ('error' in b ? rej(new Error(b.error)) : res(b))));
  return c;
}
const send = (c: Client, text: string) => new Promise<SendAck>(r => c.sock.emit('message:send', { roomId: SENIOR_ROOM_ID, text, clientId: `c_${Math.random().toString(36).slice(2)}` }, r));
async function tell(c: Client, text: string): Promise<{ ack: SendAck; replies: Message[] }> {
  const t0 = Date.now();
  const seen = c.msgs.length;
  const ack = await send(c, text);
  await waitFor(`Tachi answers "${text}"`, () => c.msgs.slice(seen).some(m => m.roomId === SENIOR_ROOM_ID && m.senderId === TACHI_ID && Date.parse(m.createdAt) >= t0 - 1000));
  await sleep(300);
  return { ack, replies: c.msgs.slice(seen).filter(m => m.roomId === SENIOR_ROOM_ID && m.senderId === TACHI_ID) };
}
const press = (c: Client, m: Message, actionId: string) => new Promise<{ ok: boolean; error?: string }>(r => c.sock.emit('action', { roomId: m.roomId, messageId: m.id, actionId }, r));

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-forget-'));
  const { listen, close, ctx } = await createApp({ port: 0, dataDir, paceMs: 20, quiet: true, book: { tickMs: 0 } });
  const url = `http://localhost:${await listen(0)}`;
  const mom = await client(url, 'mom');
  const jieun = await client(url, 'jieun');
  const director = await client(url, 'director');
  check(ctx.db.guard.rls && ctx.db.guard.roles, `the database enforces it (RLS ${ctx.db.guard.rls}, family role ${ctx.db.guard.roles})`);

  // ── the database's family projection == its JavaScript twin (before and after sharing) ──
  const same = async (label: string) => {
    const db = await ctx.db.kinRows();
    const js = kinRowsFromStore(ctx.memory.store, ctx.db.memories.all(), memoryVisibleToFamily);
    const key = (r: typeof db) => JSON.stringify({
      e: r.evidence.map(e => e.id).sort((a, b) => a - b), p: r.pages.map(p => p.slug).sort(),
      l: r.links.map(l => `${l.from}|${l.to}|${l.type}`).sort(), m: r.memories.map(m => m.id).sort(),
    });
    check(key(db) === key(js) && db.evidence.length > 0, `${label}: the views and the twin agree (${db.evidence.length} evidence, ${db.pages.length} pages, ${db.links.length} links)`);
    return db;
  };
  const k0 = await same('seeded');
  check(!k0.memories.some(m => m.id === 'mem-wedding-1976') && !k0.evidence.some(e => e.scope === 'senior_only'), 'the private wedding and anything she said in conversation are not in the family rows');
  mom.sock.emit('memory:visibility', { memoryId: 'mem-wedding-1976', visibility: 'family' });
  await sleep(300);
  const k1 = await same('wedding shared');
  check(k1.memories.some(m => m.id === 'mem-wedding-1976'), 'sharing it puts it in the family rows');
  mom.sock.emit('memory:visibility', { memoryId: 'mem-wedding-1976', visibility: 'private' });
  await sleep(300);
  await same('private again');

  // ── "그 얘기는 잊어줘" ──
  const told = await tell(mom, '순덕이는 고향 친구야. 순덕이가 그때 김밥을 싸 왔어');
  const msgId = told.ack.id!;
  await sleep(200);
  check(ctx.memory.store.allEntries().some(e => e.source.ref === msgId) && !!ctx.memory.store.page('people/순덕'), 'her message taught the brain (순덕, a hometown friend)');
  const fg = await tell(mom, '그 얘기는 잊어줘');
  check(fg.replies.some(m => /잊었어요/.test(m.text ?? '')), `Tachi says it has forgotten (“${fg.replies[0]?.text}”)`);
  check(!ctx.memory.store.allEntries().some(e => e.source.ref === msgId) && !ctx.memory.store.page('people/순덕'), 'what it taught is gone (evidence, and 순덕, known only from it)');
  check(mom.updates.some(m => m.id === msgId && m.deleted && !m.text), 'her words are removed from her chat');
  check(ctx.db.messages.get(msgId)?.deleted === true && !ctx.db.messages.get(msgId)?.text, 'and from the record (a rebuild can never bring them back)');
  check(!ctx.memory.store.allEntries().some(e => e.source.ref === fg.ack.id), 'the command itself never became evidence');
  await ctx.db.flush();
  const left = await ctx.db.sql.query<{ n: number }>("select count(*)::int as n from brain_evidence where source_id = $1", [msgId]);
  check(left[0].n === 0, 'Postgres holds none of it');
  ctx.memory.rebuild();
  check(!ctx.memory.store.page('people/순덕'), 'a rebuild from the record does not bring 순덕 back');

  // ── "해운대 기억 지워줘": asked once, kept, then deleted ──
  const q1 = await tell(mom, '해운대 기억 지워줘');
  const ask1 = q1.replies.find(m => m.actions?.some(a => a.id === 'delete_memory'));
  check(ask1 && /해운대/.test(ask1.text ?? ''), `Tachi asks before deleting (“${ask1?.text?.slice(0, 40)}…”)`);
  await press(mom, ask1!, 'keep_memory');
  await sleep(300);
  check(!!ctx.db.memories.get('mem-haeundae-1988'), '“그대로 둘게요” keeps it');
  check((await press(jieun, ask1!, 'delete_memory')).ok === false, 'the family cannot press her delete button');
  const q2 = await tell(mom, '해운대 추억 지워줘');
  const ask2 = q2.replies.find(m => m.actions?.some(a => a.id === 'delete_memory'))!;
  // the family asked about it, and Tachi answered from it: that answer is about the memory too
  const famSeen = jieun.msgs.length;
  await new Promise<SendAck>(res => jieun.sock.emit('message:send', { roomId: FAMILY_ROOM_ID, text: '타치, 엄마 해운대 갔던 추억 얘기 좀 해줘', clientId: 'c_fam_hae' }, res));
  await waitFor('Tachi answers the family', () => jieun.msgs.slice(famSeen).some(m => m.roomId === FAMILY_ROOM_ID && m.senderId === TACHI_ID));
  await sleep(300);
  const familyCards = ctx.db.messages.byRoom(FAMILY_ROOM_ID, 5000).filter(m => (m.payload as { memoryId?: string } | undefined)?.memoryId === 'mem-haeundae-1988'
    || m.meta?.memoryId === 'mem-haeundae-1988' || m.meta?.memoryIdsUsed?.includes('mem-haeundae-1988'));
  const r = await press(mom, ask2, 'delete_memory');
  check(r.ok, 'she confirms');
  await waitFor('memory:remove on her screen', () => mom.removed.includes('mem-haeundae-1988'));
  check(!ctx.db.memories.get('mem-haeundae-1988'), 'the record is gone');
  await sleep(200);
  check(jieun.removed.includes('mem-haeundae-1988') && director.removed.includes('mem-haeundae-1988'), 'every screen that could see it drops it (it was shared)');
  check(mom.graphs.length > 0 && !JSON.stringify(mom.graphs.at(-1)).includes('mem-haeundae-1988'), 'her graph is redrawn without it');
  check(jieun.graphs.length > 0 && !JSON.stringify(jieun.graphs.at(-1)).includes('mem-haeundae-1988'), 'and the family’s');
  check(!ctx.memory.store.allEntries().some(e => e.memoryId === 'mem-haeundae-1988' || e.scope === 'memory:mem-haeundae-1988'), 'no evidence of it in the brain');
  check(!ctx.memory.store.page('memories/mem-haeundae-1988') && !ctx.memory.store.page('places/busan-haeundae'), 'its page and the place only it knew are gone');
  check(familyCards.length > 0 && familyCards.every(m => ctx.db.messages.get(m.id)?.text === '(지운 기억이에요.)' && !ctx.db.messages.get(m.id)?.payload), `the ${familyCards.length} family-room message(s) Tachi wrote from it became a plain note`);
  check(familyCards.every(m => jieun.updates.some(u => u.id === m.id && u.text === '(지운 기억이에요.)')), 'on the family’s screen too');
  check(ctx.db.messages.get(ask2.id)?.text === '(지운 기억이에요.)', 'even the question that named it');
  const report = ctx.db.messages.byRoom(FAMILY_ROOM_ID, 5000).find(m => m.kind === 'report');
  check(report && !JSON.stringify(report).includes('해운대') && JSON.stringify(report).includes('아침 안부'), 'yesterday’s report lost its 해운대 row and highlight, kept the rest');
  check(jieun.updates.some(u => u.id === report?.id && !JSON.stringify(u).includes('해운대')), 'and the family’s screen got the corrected report');
  check(/^그날 /.test(report?.text ?? '') && !/오늘/.test(report?.text ?? ''), `an earlier report is not rewritten as “today” (“${report?.text}”)`);
  check(!ctx.db.sessions.all().some(x => x.memoryId === 'mem-haeundae-1988' || /해운대/.test(x.title + x.summary)), 'its session logs are gone (family answers read those)');
  await ctx.db.flush();
  const db = await ctx.db.sql.query<{ n: number }>(`select
      (select count(*) from brain_evidence where scope = 'memory:mem-haeundae-1988' or memory_id = 'mem-haeundae-1988')
    + (select count(*) from brain_links where scope = 'memory:mem-haeundae-1988' or source = 'mem-haeundae-1988')
    + (select count(*) from brain_pages where slug = 'memories/mem-haeundae-1988')
    + (select count(*) from embeddings where owner_id = 'mem-haeundae-1988')
    + (select count(*) from memories where id = 'mem-haeundae-1988') as n`);
  check(Number(db[0].n) === 0, 'Postgres holds nothing of it (evidence, links, page, vector, record)');
  const famIdx = await new Promise<{ rows: BrainPageRow[] } | { error: string }>(res => jieun.sock.emit('brain:index', {}, res));
  check(!('error' in famIdx) && !famIdx.rows.some(x => x.slug === 'memories/mem-haeundae-1988'), 'the family’s brain no longer has it');
  check(!(await ctx.db.kinRows()).memories.some(m => m.id === 'mem-haeundae-1988'), 'nor do the family views');
  check(!!ctx.memory.store.page('people/박영수') && !!ctx.memory.store.page('people/김지은'), 'people other memories and family facts know stay');

  // ── the album button: hers yes, the family no ──
  const no = await new Promise<{ ok: true } | { error: string }>(res => jieun.sock.emit('memory:delete', { memoryId: 'mem-graduation-1999' }, res));
  check('error' in no && !!ctx.db.memories.get('mem-graduation-1999'), 'a family member cannot delete her memory');
  const yes = await new Promise<{ ok: true } | { error: string }>(res => mom.sock.emit('memory:delete', { memoryId: 'mem-wedding-1976' }, res));
  check('ok' in yes && !ctx.db.memories.get('mem-wedding-1976'), 'she can, from her album');
  check(!jieun.removed.includes('mem-wedding-1976'), 'a private memory’s deletion sends the family nothing (they never knew it)');

  // ── the audit log: who, what id, when, how much — never her words ──
  const audit = await ctx.db.audit.list();
  check(audit.some(a => a.action === 'chat.forget' && a.target === msgId && a.actor === 'mom'), 'forgetting is logged');
  check(audit.filter(a => a.action === 'memory.delete').length === 2 && audit.some(a => a.target === 'mem-haeundae-1988' && a.counts.entries > 0), 'both deletions are logged with counts');
  check(!JSON.stringify(audit).match(/순덕|김밥|해운대 가족|웨딩/), 'no content in the log');
  const api = await (await fetch(`${url}/api/audit?key=wrong`)).status;
  check(api === 403, 'the audit endpoint is the Director’s');

  for (const c of [mom, jieun, director]) c.sock.close();
  await close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(failures ? `\n${failures} FAILED` : '\nFORGET OK');
  process.exit(failures ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
