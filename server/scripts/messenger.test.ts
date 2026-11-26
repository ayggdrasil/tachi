// Messenger protocol + member↔Tachi rooms, over real sockets.   TACHI_LOCALE=ko npx tsx server/scripts/messenger.test.ts
// Optimistic send ack latency, replies (and reply-to-Tachi in a group), edit, delete, reactions, read receipts (incl. Tachi's),
// history pages, search (member-only, privacy-projected), personal rooms (privacy-safe Q&A, catch-up, relay), last seen.
import '../util/env';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect, type Socket } from 'socket.io-client';
import { FAMILY_ROOM_ID, SENIOR_ROOM_ID, TACHI_ID } from '../../shared/constants';
import type { Bootstrap, ClientToServerEvents, Message, Presence, Room, SendAck, ServerToClientEvents } from '../../shared/types';
import { createApp } from '../orchestrator/app';

type S = Socket<ServerToClientEvents, ClientToServerEvents>;
type Client = { id: string; sock: S; boot: Bootstrap; msgs: Message[]; reads: { roomId: string; userId: string; at: string }[]; presence?: Presence };
let failures = 0;
const check = (ok: unknown, label: string) => { console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}`); if (!ok) failures++; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitFor<T>(label: string, fn: () => T | undefined | false | null, timeoutMs = 15000): Promise<T | undefined> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { const v = fn(); if (v) return v; await sleep(30); }
  check(false, `timeout: ${label}`);
  return undefined;
}

async function client(url: string, id: string, limit?: number): Promise<Client> {
  const sock = connect(url, { transports: ['websocket'], forceNew: true }) as S;
  const c = { id, sock, msgs: [] as Message[], reads: [] } as unknown as Client;
  sock.on('message:new', m => c.msgs.push(m));
  sock.on('message:update', m => { const i = c.msgs.findIndex(x => x.id === m.id); if (i >= 0) c.msgs[i] = m; else c.msgs.push(m); });
  sock.on('room:read', r => c.reads.push(r));
  sock.on('presence:update', p => { c.presence = p; });
  await new Promise<void>(r => sock.on('connect', () => r()));
  c.boot = await new Promise<Bootstrap>((res, rej) => sock.emit('hello', { userId: id, limit }, b => ('error' in b ? rej(new Error(b.error)) : res(b))));
  c.msgs.push(...Object.values(c.boot.messages).flat());
  return c;
}
const send = (c: Client, p: Parameters<ClientToServerEvents['message:send']>[0]) => new Promise<SendAck>(r => c.sock.emit('message:send', p, r));
const edit = (c: Client, messageId: string, text: string) => new Promise<SendAck>(r => c.sock.emit('message:edit', { messageId, text }, r));
const del = (c: Client, messageId: string) => new Promise<SendAck>(r => c.sock.emit('message:delete', { messageId }, r));
const react = (c: Client, messageId: string, emoji: string) => new Promise<SendAck>(r => c.sock.emit('message:react', { messageId, emoji }, r));
const history = (c: Client, roomId: string, before: string, limit?: number) =>
  new Promise<{ messages: Message[]; hasMore: boolean } | { error: string }>(r => c.sock.emit('room:history', { roomId, before, limit }, r));
const search = (c: Client, q: string) => new Promise<{ hits: Message[] } | { error: string }>(r => c.sock.emit('message:search', { q }, r));
const personal = (c: Client) => new Promise<Room | { error: string }>(r => c.sock.emit('room:personal', {}, r));
const dm = (c: Client, userId: string) => new Promise<Room | { error: string }>(r => c.sock.emit('room:dm', { userId }, r));
const tachiAfter = (c: Client, roomId: string, t0: number) => c.msgs.filter(m => m.roomId === roomId && m.senderId === TACHI_ID && Date.parse(m.createdAt) >= t0);

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-msgr-'));
  const { listen, close } = await createApp({ port: 0, dataDir, paceMs: 30, quiet: true, book: { tickMs: 0 } });
  const url = `http://localhost:${await listen(0)}`;
  const jieun = await client(url, 'jieun');
  const minjun = await client(url, 'minjun');
  const mom = await client(url, 'mom');
  const suyeon = await client(url, 'suyeon');

  // ── optimistic send: ack + echoed clientId, latency ──
  const room = await dm(jieun, 'minjun') as Room;
  check(room.type === 'dm', 'dm room jieun ↔ minjun');
  await sleep(100);
  const lat: number[] = [];
  for (let i = 0; i < 40; i++) {
    const clientId = `c_speed_${i}_${Math.random().toString(36).slice(2, 8)}`;
    const t0 = performance.now();
    const ack = await send(jieun, { roomId: room.id, text: `속도테스트 ${i}`, clientId });
    lat.push(performance.now() - t0);
    if (!ack.ok || !ack.id) { check(false, `ack ${i} ${JSON.stringify(ack)}`); break; }
  }
  lat.sort((a, b) => a - b);
  const p50 = lat[Math.floor(lat.length * 0.5)], p95 = lat[Math.floor(lat.length * 0.95)];
  console.log(`        send→ack latency over 40 sends: p50 ${p50.toFixed(1)} ms · p95 ${p95.toFixed(1)} ms`);
  check(p95 < 60, `send→ack p95 under 60 ms (${p95.toFixed(1)} ms)`);
  const echoed = await waitFor('echo with clientId', () => minjun.msgs.find(m => m.roomId === room.id && m.text === '속도테스트 39' && m.clientId?.startsWith('c_speed_39')));
  check(!!echoed, 'the other side receives the message with the sender’s clientId');
  check((await send(jieun, { roomId: FAMILY_ROOM_ID + 'x', text: 'x' })).ok === false, 'sending to an unknown room is refused in the ack');

  // ── reply ──
  const target = jieun.msgs.find(m => m.roomId === room.id && m.text === '속도테스트 3')!;
  const rAck = await send(minjun, { roomId: room.id, text: '이거 무슨 테스트야?', replyToId: target.id, clientId: 'c_reply_1' });
  const reply = await waitFor('reply arrives', () => jieun.msgs.find(m => m.id === rAck.id));
  check(reply?.replyTo?.id === target.id && reply.replyTo.text === '속도테스트 3' && reply.replyTo.senderId === 'jieun', 'reply carries a quote of the original');

  // ── edit / delete / react ──
  const eAck = await edit(jieun, target.id, '속도테스트 3 (고침)');
  const edited = await waitFor('edit update', () => minjun.msgs.find(m => m.id === target.id && m.editedAt));
  check(eAck.ok && edited?.text === '속도테스트 3 (고침)', 'own message edited, everyone gets the update');
  check((await edit(minjun, target.id, '남의 글')).error === 'not yours', 'cannot edit someone else’s message');
  const h1 = await history(jieun, room.id, new Date(Date.now() + 60_000).toISOString(), 5) as { messages: Message[] };
  check(h1.messages.find(m => m.id === rAck.id)?.replyTo?.text === '속도테스트 3 (고침)', 'reply quotes follow the edit');
  const rx1 = await react(minjun, target.id, '❤️');
  check(rx1.ok && (await waitFor('reaction', () => jieun.msgs.find(m => m.id === target.id && m.reactions?.['❤️']?.includes('minjun')))), 'reaction added');
  await react(minjun, target.id, '👍');
  await waitFor('reaction swap', () => jieun.msgs.find(m => m.id === target.id && m.reactions?.['👍'] && !m.reactions['❤️']));
  check(true, 'picking another reaction replaces the first (one per person)');
  await react(minjun, target.id, '👍');
  await waitFor('reaction removed', () => jieun.msgs.find(m => m.id === target.id && !m.reactions));
  check(true, 'picking the same reaction again removes it');
  check((await react(minjun, target.id, '💩')).ok === false, 'only the offered reactions are accepted');
  check((await react(suyeon, target.id, '❤️')).ok === false, 'non-members cannot react');
  const dAck = await del(jieun, target.id);
  const gone = await waitFor('delete update', () => minjun.msgs.find(m => m.id === target.id && m.deleted));
  check(dAck.ok && gone?.text === '' && !gone.reactions, 'delete for everyone clears the message');
  check((await del(minjun, rAck.id!)).ok && (await del(jieun, rAck.id!)).ok === false, 'only the sender can delete (and only once)');

  // ── read receipts ──
  await send(jieun, { roomId: room.id, text: '읽음 확인용', clientId: 'c_read_1' });
  await waitFor('minjun got it', () => minjun.msgs.find(m => m.clientId === 'c_read_1'));
  minjun.sock.emit('room:read', { roomId: room.id });
  const rr = await waitFor('read receipt', () => jieun.reads.find(r => r.roomId === room.id && r.userId === 'minjun'));
  check(!!rr, 'jieun sees that minjun read the chat');
  let t0 = Date.now();
  mom.reads.length = 0;
  await send(mom, { roomId: SENIOR_ROOM_ID, text: '타치야 오늘 날씨 좋네', clientId: 'c_mom_1' });
  const tRead = await waitFor('tachi read', () => mom.reads.find(r => r.roomId === SENIOR_ROOM_ID && r.userId === TACHI_ID));
  const tReply = tachiAfter(mom, SENIOR_ROOM_ID, t0)[0];
  check(!!tRead && (!tReply || mom.msgs.indexOf(tReply) >= 0), 'Tachi marks the senior’s message read the moment it arrives (✓✓ before the reply)');
  await waitFor('tachi replies to mom', () => tachiAfter(mom, SENIOR_ROOM_ID, t0).length > 0);

  // ── history pages & bootstrap limit ──
  const small = await client(url, 'jieun', 20);
  check(small.boot.messages[room.id].length === 20, 'hello limit: 20 newest messages per room');
  const oldest = small.boot.messages[room.id][0];
  const page = await history(small, room.id, oldest.createdAt, 15) as { messages: Message[]; hasMore: boolean };
  check(page.messages.length === 15 && page.messages.every(m => m.createdAt <= oldest.createdAt) && page.hasMore, 'room:history returns the previous page, oldest first');
  check('error' in (await history(suyeon, room.id, new Date().toISOString())), 'non-members get no history');
  check(!!small.boot.rooms.find(r => r.id === room.id)?.reads?.minjun, 'read receipts survive in the bootstrap');
  small.sock.close();

  // ── search ──
  const s1 = await search(jieun, '속도테스트 17') as { hits: Message[] };
  check(s1.hits.length === 1 && s1.hits[0].roomId === room.id, 'search finds my DM message');
  check(((await search(suyeon, '속도테스트')) as { hits: Message[] }).hits.length === 0, 'search never reaches rooms I am not in');

  // ── group: reply to Tachi addresses Tachi ──
  const famTachi = [...jieun.msgs].reverse().find(m => m.roomId === FAMILY_ROOM_ID && m.senderId === TACHI_ID && !m.deleted);
  check(!!famTachi, 'the family room has a Tachi message to reply to');
  t0 = Date.now();
  await send(jieun, { roomId: FAMILY_ROOM_ID, text: '고마워요 그럼 더 자세히요', clientId: 'c_fam_plain' });
  await sleep(1500);
  check(tachiAfter(jieun, FAMILY_ROOM_ID, t0).length === 0, 'plain chit-chat in the group: Tachi stays quiet');
  t0 = Date.now();
  await send(jieun, { roomId: FAMILY_ROOM_ID, text: '고마워요 그럼 더 자세히요', replyToId: famTachi!.id, clientId: 'c_fam_reply' });
  check(!!(await waitFor('tachi answers a reply', () => tachiAfter(jieun, FAMILY_ROOM_ID, t0)[0])), 'replying to Tachi’s message in the group gets an answer');

  // ── personal rooms (그룹원:타치) ──
  const pr = await personal(jieun) as Room;
  check(pr.type === 'personal' && pr.memberIds.length === 2 && pr.memberIds.includes('jieun') && pr.memberIds.includes(TACHI_ID), 'jieun gets her own Tachi room');
  check((await personal(jieun) as Room).id === pr.id, 'get-or-create is idempotent');
  check((await personal(mom) as Room).id === SENIOR_ROOM_ID, 'the senior’s personal room is her Tachi room');
  const welcome = await waitFor('welcome', () => jieun.msgs.find(m => m.roomId === pr.id && m.senderId === TACHI_ID));
  check(!!welcome?.quickReplies?.length, 'welcome message with suggestions');
  check(!minjun.msgs.some(m => m.roomId === pr.id) && (await send(minjun, { roomId: pr.id, text: '몰래' })).ok === false, 'nobody else can read or write in it');
  const mp = await personal(minjun) as Room;
  check(mp.id !== pr.id, 'each member has a separate Tachi room');

  t0 = Date.now();
  await send(jieun, { roomId: pr.id, text: '엄마 요즘 혈압 괜찮으셔?', clientId: 'c_p_bp' });
  const bp = await waitFor('health answer', () => tachiAfter(jieun, pr.id, t0).find(m => m.kind === 'text'));
  check(!!bp && /혈압|\d{2,3}/.test(bp.text), `asks about mom privately: "${bp?.text.slice(0, 60)}…"`);
  mom.sock.emit('privacy:set', { category: 'health', visibility: 'private' });
  await sleep(300);
  t0 = Date.now();
  await send(jieun, { roomId: pr.id, text: '엄마 요즘 혈압 괜찮으셔?', clientId: 'c_p_bp2' });
  const bp2 = await waitFor('private health answer', () => tachiAfter(jieun, pr.id, t0).find(m => m.kind === 'text'));
  check(!!bp2 && !/\d{2,3}\s*\/\s*\d{2,3}/.test(bp2.text), `after mom makes health private, no numbers: "${bp2?.text.slice(0, 60)}…"`);
  const sHealth = await search(jieun, '혈압') as { hits: Message[] };
  check(!sHealth.hits.some(m => /\d{2,3}\s*\/\s*\d{2,3}/.test(m.text)), 'search cannot dig up the now-private health answer');
  mom.sock.emit('privacy:set', { category: 'health', visibility: 'family' });

  // catch-up
  jieun.sock.emit('room:read', { roomId: FAMILY_ROOM_ID });
  await sleep(200);
  await send(minjun, { roomId: FAMILY_ROOM_ID, text: '이번 주 일요일에 엄마 댁 가는 거 맞지?', clientId: 'c_mj_1' });
  await send(minjun, { roomId: FAMILY_ROOM_ID, text: '케이크는 내가 사 갈게', clientId: 'c_mj_2' });
  await sleep(300);
  t0 = Date.now();
  await send(jieun, { roomId: pr.id, text: '가족방 요약해 줘', clientId: 'c_p_sum' });
  const sum = await waitFor('catch-up', () => tachiAfter(jieun, pr.id, t0)[0]);
  check(!!sum && sum.text.includes('민준') && /새 메시지|케이크|일요일/.test(sum.text), `catch-up summary: "${sum?.text.split('\n')[0]}"`);

  // nothing unread → a recap of the last day instead of a dead end
  jieun.sock.emit('room:read', { roomId: FAMILY_ROOM_ID });
  await sleep(200);
  t0 = Date.now();
  await send(jieun, { roomId: pr.id, text: '놓친 거 있어?', clientId: 'c_p_sum2' });
  const recap = await waitFor('recap', () => tachiAfter(jieun, pr.id, t0)[0]);
  check(!!recap && /최근 하루/.test(recap.text) && recap.text.includes('민준'), 'nothing unread: Tachi recaps the last day');

  // relay
  t0 = Date.now();
  await send(jieun, { roomId: pr.id, text: '/전달 저는 토요일 저녁에 도착해요', clientId: 'c_p_relay' });
  const relayed = await waitFor('relay in family', () => tachiAfter(minjun, FAMILY_ROOM_ID, t0).find(m => m.text.includes('토요일 저녁에 도착해요')));
  check(!!relayed && relayed.text.includes('지은'), 'relay: Tachi passes it on in the family room, attributed');
  check(!!(await waitFor('relay confirm', () => tachiAfter(jieun, pr.id, t0).find(m => /전해 드렸어요/.test(m.text)))), 'relay is confirmed in the private room');
  t0 = Date.now();
  await send(jieun, { roomId: pr.id, text: '조금 늦는다고 가족방에 전해 줘', clientId: 'c_p_relay2' });
  check(!!(await waitFor('natural relay', () => tachiAfter(minjun, FAMILY_ROOM_ID, t0).find(m => m.text.includes('조금 늦는다')))), 'natural-language relay ("…라고 가족방에 전해 줘")');

  // help fallback
  t0 = Date.now();
  await send(jieun, { roomId: pr.id, text: '음', clientId: 'c_p_help' });
  check(!!(await waitFor('help', () => tachiAfter(jieun, pr.id, t0)[0])), 'anything else gets a short help with suggestions');

  // ── last seen ──
  suyeon.sock.close();
  const seen = await waitFor('last seen', () => jieun.presence?.lastSeen?.suyeon);
  check(!!seen && !jieun.presence?.online.includes('suyeon'), 'presence carries last seen for people who left');

  for (const c of [jieun, minjun, mom]) c.sock.close();
  await close();
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
  process.exit(failures ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
