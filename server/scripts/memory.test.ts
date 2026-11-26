// Memory Brain over real sockets.   TACHI_LOCALE=ko npx tsx server/scripts/memory.test.ts
// Seeded brain, brain-first ingest of her messages (before Tachi answers), a correction that updates the saved memory
// for everyone, the family projection (shared memories only, nothing from her conversation), sharing a memory opens
// its pages to the family, the dream pass (senior/Director only), health never enters, reset rebuilds from the record.
import '../util/env';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect, type Socket } from 'socket.io-client';
import { FAMILY_ROOM_ID, SENIOR_ROOM_ID, TACHI_ID } from '../../shared/constants';
import type { BrainPageRow, BrainPageView, BrainStats, DreamReport } from '../../shared/memoryBrain';
import type { Bootstrap, ClientToServerEvents, Memory, Message, SendAck, ServerToClientEvents } from '../../shared/types';
import { createApp } from '../orchestrator/app';

type S = Socket<ServerToClientEvents, ClientToServerEvents>;
type Client = { id: string; sock: S; msgs: Message[]; mems: Memory[]; updates: { slugs: string[]; why: string; at: number }[] };
let failures = 0;
const check = (ok: unknown, label: string) => { console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}`); if (!ok) failures++; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitFor<T>(label: string, fn: () => T | undefined | false | null, timeoutMs = 15000): Promise<T | undefined> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { const v = fn(); if (v) return v; await sleep(25); }
  check(false, `timeout: ${label}`);
  return undefined;
}

async function client(url: string, id: string): Promise<Client> {
  const sock = connect(url, { transports: ['websocket'], forceNew: true }) as S;
  const c: Client = { id, sock, msgs: [], mems: [], updates: [] };
  sock.on('message:new', m => c.msgs.push(m));
  sock.on('memory:upsert', m => c.mems.push(m));
  sock.on('brain:update', u => c.updates.push({ ...u, at: Date.now() }));
  sock.on('reset', () => { sock.emit('hello', { userId: id }, () => undefined); });
  await new Promise<void>(r => sock.on('connect', () => r()));
  await new Promise<Bootstrap>((res, rej) => sock.emit('hello', { userId: id }, b => ('error' in b ? rej(new Error(b.error)) : res(b))));
  return c;
}
const send = (c: Client, text: string) => new Promise<SendAck>(r => c.sock.emit('message:send', { roomId: SENIOR_ROOM_ID, text, clientId: `c_${Math.random().toString(36).slice(2)}` }, r));
const index = (c: Client) => new Promise<{ rows: BrainPageRow[]; stats: BrainStats } | { error: string }>(r => c.sock.emit('brain:index', {}, r));
const page = (c: Client, slug: string) => new Promise<BrainPageView | { error: string }>(r => c.sock.emit('brain:page', { slug }, r));
const dream = (c: Client) => new Promise<DreamReport | { error: string }>(r => c.sock.emit('brain:dream', {}, r));
const md = async (c: Client, slug: string) => { const v = await page(c, slug); return 'error' in v ? '' : v.markdown; };
/** her message, then Tachi's answer (so the next message never interleaves with this turn) */
async function tell(mom: Client, text: string) {
  const t0 = Date.now();
  const ack = await send(mom, text);
  await waitFor(`Tachi answers "${text}"`, () => mom.msgs.some(m => m.roomId === SENIOR_ROOM_ID && m.senderId === TACHI_ID && Date.parse(m.createdAt) >= t0 - 1000 && m.id !== ack.id));
  await sleep(250);
  return ack;
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-brain-'));
  const { listen, close } = await createApp({ port: 0, dataDir, paceMs: 20, quiet: true, book: { tickMs: 0 } });
  const url = `http://localhost:${await listen(0)}`;
  const mom = await client(url, 'mom');
  const jieun = await client(url, 'jieun');
  const director = await client(url, 'director');

  // ── seeded brain ──
  const full = await index(mom);
  check(!('error' in full) && full.stats.pages.memory === 3 && full.stats.pages.self === 1, 'seed rebuilt the brain: her page + 3 memory pages');
  const fullRows = 'error' in full ? [] : full.rows.map(r => r.slug);
  check(['self/me', 'people/박영수', 'people/김지은', 'places/busan-haeundae', 'memories/mem-wedding-1976', 'eras/1980년대'].every(s => fullRows.includes(s)), 'people, places, eras and memories have pages');
  check(/돌아가신 해: 2019년/.test(await md(mom, 'people/박영수')), 'her profile ("2019년 작고") is evidence on his page');
  const kin = await index(jieun);
  const kinRows = 'error' in kin ? [] : kin.rows.map(r => r.slug);
  check(!('error' in kin) && kinRows.includes('memories/mem-haeundae-1988') && !kinRows.includes('memories/mem-wedding-1976'), 'family index: shared memories only (the private wedding is absent)');
  check('error' in (await page(jieun, 'memories/mem-wedding-1976')), 'family cannot open the private memory page');
  check(/기억 2개에 나와요/.test(await md(jieun, 'people/박영수')) && /기억 3개에 나와요/.test(await md(mom, 'people/박영수')), 'his page counts 3 memories for her, 2 for the family');

  // ── brain-first ingest: her words → his page, before Tachi answers ──
  const t0 = Date.now();
  await send(mom, '우리 영감은 경주 사람이었어');
  const up = await waitFor('brain:update for his page', () => mom.updates.find(u => u.at >= t0 && u.slugs.includes('people/박영수')));
  console.log(`        her message → brain updated in ${up ? up.at - t0 : -1} ms`);
  await waitFor('Tachi answers', () => mom.msgs.some(m => m.roomId === SENIOR_ROOM_ID && m.senderId === TACHI_ID && Date.parse(m.createdAt) >= t0 - 1000));
  await sleep(300);
  const his = await md(mom, 'people/박영수');
  check(/- 고향: 경주/.test(his) && /부르는 이름: 영감/.test(his) && /“우리 영감은 경주 사람이었어”/.test(his), 'compiled truth: hometown, what she calls him, her own words');
  check(!/경주|영감/.test(await md(jieun, 'people/박영수')), 'family view of his page has nothing from her conversation');
  check(!jieun.updates.some(u => u.why === 'chat'), 'her conversation sends the family no brain pushes at all');
  check(!director.updates.length || director.updates.some(u => u.slugs.includes('people/박영수')), 'the Director sees the live update');

  // ── a correction updates the saved memory for everyone ──
  await tell(mom, '해운대 간 게 1987년이었나 그랬지');
  const th = await page(mom, 'memories/mem-haeundae-1988');
  check(!('error' in th) && th.page.threads.some(t => t.kind === 'contradiction' && /1988년인지 1987년인지/.test(t.question)), 'a different year in passing becomes a gentle question, not an overwrite');
  const before = jieun.mems.length;
  await send(mom, '아니 그게 1986년이었어');
  const upd = await waitFor('family receives the corrected memory', () => jieun.mems.slice(before).find(m => m.id === 'mem-haeundae-1988' && m.year === 1986));
  check(!!upd, 'her correction updates the saved memory (year 1986) on every screen');
  await sleep(400);
  const memPage = await md(mom, 'memories/mem-haeundae-1988');
  check(/1986년 여름 \(1980년대\) \(앞서 1988년, 1987년이라고도 하셨어요\)/.test(memPage) && /연도를 1986년으로 바로잡아 주셨어요/.test(memPage), 'compiled truth rewritten; the timeline keeps what she said before');
  const kinMem = await md(jieun, 'memories/mem-haeundae-1988');
  check(/1986년 여름/.test(kinMem) && !/1987/.test(kinMem), 'family see the corrected year, never her offhand 1987');
  check(upd?.title === '1986년 여름, 해운대 가족 피서' && /^1986년 여름, 온 가족이/.test(upd?.story ?? ''), 'the title and story Tachi wrote follow her correction');
  check(jieun.updates.some(u => u.slugs.includes('memories/mem-haeundae-1988')), 'family get a push when the shared memory changes');

  // ── family ask Tachi about someone in her life: answered from the family projection of the brain ──
  const q0 = Date.now();
  await new Promise<SendAck>(r => jieun.sock.emit('message:send', { roomId: FAMILY_ROOM_ID, text: '타치야, 아빠는 어떤 분이었어?', clientId: 'c_fam_dad' }, r));
  const ans = await waitFor('Tachi answers the family question', () => jieun.msgs.find(m => m.roomId === FAMILY_ROOM_ID && m.senderId === TACHI_ID && Date.parse(m.createdAt) >= q0 - 1000 && /박영수/.test(m.text ?? '')));
  check(!!ans && /해운대/.test(ans.text ?? '') && /2019/.test(ans.text ?? ''), `'아빠' from her daughter is her husband: shared memories + family facts (${ans?.text?.slice(0, 80)}…)`);
  check(!!ans && !/경주|영감|명동성당|1987/.test(ans.text ?? ''), 'nothing from her conversation or her private memory');

  // ── sharing a memory opens its pages to the family ──
  const u0 = jieun.updates.length;
  mom.sock.emit('memory:visibility', { memoryId: 'mem-wedding-1976', visibility: 'family' });
  await waitFor('family push after sharing', () => jieun.updates.slice(u0).some(u => u.slugs.includes('memories/mem-wedding-1976')));
  check(/명동성당/.test(await md(jieun, 'memories/mem-wedding-1976')), 'shared → the wedding page opens for the family');
  check(/기억 3개에 나와요/.test(await md(jieun, 'people/박영수')), 'his family view now counts the wedding too');

  // ── health never enters the memory brain ──
  const e0 = (await index(mom) as { stats: BrainStats }).stats.entries;
  await tell(mom, '오늘 혈압 135에 85야. 약은 아침에 먹었어');
  check((await index(mom) as { stats: BrainStats }).stats.entries === e0, 'blood pressure / medication: no evidence added');

  // ── dream pass ──
  const denied = await dream(jieun);
  check('error' in denied, 'family cannot run the maintenance pass');
  const rep = await dream(director);
  check(!('error' in rep) && /^sources\/maintenance-\d{4}-\d{2}-\d{2}$/.test(rep.slug) && rep.recompiled >= 0, `dream pass writes a report page (${'error' in rep ? '' : `${rep.linksAdded} links added, ${rep.threadsOpen} open questions`})`);
  check(!('error' in rep) && /## 정리한 내용/.test(await md(mom, rep.slug)) && 'error' in (await page(jieun, rep.slug)), 'the report is for her and the Director only');
  check(/## 아직 여쭤볼 것\n\n- \[/.test(await md(mom, 'self/me')) && !/아직 여쭤볼 것/.test(await md(jieun, 'self/me')), 'her page lists what Tachi still wants to ask; the family projection does not');

  // ── reset rebuilds the brain from the record ──
  director.sock.emit('demo:reset');
  await sleep(1500);
  const after = await md(mom, 'people/박영수');
  check(!!after && !/경주/.test(after), 'reset: the brain is rebuilt from the seeded record (her chat facts are gone)');
  const afterMem = await md(mom, 'memories/mem-haeundae-1988');
  check(/1988년 여름/.test(afterMem) && !/1986/.test(afterMem), 'reset: the memory is back to its seeded year');

  for (const c of [mom, jieun, director]) c.sock.close();
  await close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (failures) { console.error(`\nMEMORY BRAIN: ${failures} failure(s)`); process.exit(1); }
  console.log('\nMEMORY BRAIN OK');
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
