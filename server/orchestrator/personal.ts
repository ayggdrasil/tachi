// 그룹원:타치 — every family member's own private room with Tachi ('personal').
// Everything said here is addressed to Tachi (no @mention needed). Tachi can:
//   · answer about the senior from what she made PUBLIC (same privacy path as the family room, kin only)
//   · catch the member up on their group rooms (only what they can see there, projected for them)
//   · relay a message to the family room on their behalf
//   · reminders / routes / places (tool loop), gathering and scheduling kicked off in the family room
import { FAMILY_ROOM_ID, SENIOR_ID, SYSTEM_ID, TACHI_ID } from '../../shared/constants';
import type { ID, Message, ModelOption, Room, User } from '../../shared/types';
import { ctx } from './ctx';
import { emitRoomTo, getUser, joinRoomSockets, messageFor, post, seniorRoom, tachiSay, withTyping } from './core';
import { answer, kinMayAsk } from './family';
import { tryToolLoop } from './agentic';
import { tryTaskReply } from './tasks';
import { createGathering } from './artifacts';
import { startScheduling } from './scheduling';
import { circuitOpen, completeJson, str } from '../brain/llm';
import { st } from '../i18n';
import { nowIso, warn } from '../util/misc';

export const personalRoomId = (userId: ID): string => `room-me-${userId}`;

/** Get-or-create my private room with Tachi. The senior's is her existing Tachi room. */
export function getOrCreatePersonal(userId: ID): Room | { error: string } {
  const u = getUser(userId);
  if (!u || u.role === 'ai') return { error: st('personal.unavailable') };
  if (u.id === SENIOR_ID) { const r = seniorRoom(); return r ?? { error: st('personal.unavailable') }; }
  const existing = ctx.db.rooms.get(personalRoomId(u.id));
  if (existing) return existing;
  const room: Room = { id: personalRoomId(u.id), type: 'personal', title: st('tachi.name'), memberIds: [u.id, TACHI_ID], createdBy: u.id, createdAt: nowIso() };
  ctx.db.rooms.put(room);
  joinRoomSockets(room);
  emitRoomTo(room);
  post(room.id, {
    senderId: TACHI_ID, text: st('personal.welcome', { name: u.shortName }),
    quickReplies: [st('personal.qr.mom'), st('personal.qr.catchup'), st('personal.qr.remind')], meta: { source: 'rule' },
  });
  return ctx.db.rooms.get(room.id) ?? room;
}

const CATCHUP_RE = /요약|놓친|밀린|무슨\s*(얘기|이야기|말)|뭐라고\s*했|정리해\s*줘|catch\s*(me\s*)?up|summar|what did i miss|what'?s new/i;
/** '/전달 …' or '… (이)라고 가족방에 전해 줘' */
const RELAY_CMD_RE = /^\/(?:전달|relay|share)\s+([\s\S]{1,500})$/i;
/** '… 늦는다고 / 간다라고 / 내일이라고 / 가자고 / 오냐고 가족방에 전해 줘' (Korean indirect quotation) */
const RELAY_KO_RE = /^["“']?([\s\S]{1,500}?)["”']?\s*(이라고|라고|다고|냐고|자고|하고)\s*(?:가족\s*(?:방|들)?|단톡방?|다들|모두|가족들)\s*(?:에게|한테|에)?\s*(?:좀\s*)?(?:전해|전달해|알려|말해)\s*(?:줘|주세요|줄래|줄래요|주라)?[.!]?$/;
function relayText(text: string): string | undefined {
  const cmd = RELAY_CMD_RE.exec(text)?.[1] ?? RELAY_EN_RE.exec(text)?.[1];
  if (cmd) return cmd;
  const m = RELAY_KO_RE.exec(text.trim());
  if (!m) return undefined;
  const [, body, q] = m;
  if (q === '다고') return `${body}다`;
  if (q === '냐고') return `${body}냐`;
  if (q === '자고') return `${body}자`;
  // '도착했어요라고' quotes a whole sentence; '하지 말라고' keeps its 라
  if (q === '라고') return /[요다까죠네어아지]$/.test(body) ? body : `${body}라`;
  return body;
}
const RELAY_EN_RE = /^(?:tell|let)\s+(?:the\s+)?(?:family|everyone)(?:\s+know)?(?:\s+that)?[:,]?\s+([\s\S]{1,500})$/i;
const QUESTION_RE = /[?？]\s*$|어때|어떠|어떻게|괜찮|알려\s*줘|궁금|있어\??$|했어\??$|\b(how|what|when|where|did|is|are|does|can)\b/i;
const ABOUT_SENIOR_RE = /엄마|어머|할머니|어머님|\b(mom|mother|grandma|grandmother)\b/i;

function familyRoomFor(userId: ID): Room | undefined {
  const main = ctx.db.rooms.get(FAMILY_ROOM_ID);
  if (main && main.memberIds.includes(userId)) return main;
  return ctx.db.rooms.all().find(r => r.type === 'family' && r.memberIds.includes(userId));
}

export async function handlePersonalInput(room: Room, userId: ID, text: string | undefined, photoUrl: string | undefined): Promise<void> {
  const asker = getUser(userId);
  if (!asker) return;
  if (!text) { if (photoUrl) await tachiSay(room.id, { text: st('personal.photo'), meta: { source: 'rule' } }); return; }
  if (await tryTaskReply(room, userId, text)) return;

  const relay = relayText(text);
  if (relay?.trim()) return relayToFamily(room, asker, relay.trim());
  if (CATCHUP_RE.test(text)) return catchUp(room, asker);

  const viaTools = await tryToolLoop(room, 'family', asker, text);
  if (viaTools) return;

  const intent = (await ctx.brain.classifyFamilyIntent(text, asker)).value;
  const fam = familyRoomFor(userId);
  if (intent.type === 'gathering' && fam) {
    const art = await createGathering(fam.id, asker, text);
    await tachiSay(room.id, { text: st('personal.gatheringMade', { title: art.title }), meta: { source: 'rule' } });
    return;
  }
  if (intent.type === 'schedule' && fam) {
    await startScheduling(fam.id, asker);
    await tachiSay(room.id, { text: st('personal.scheduleStarted'), meta: { source: 'rule' } });
    return;
  }
  if (intent.type === 'ask_tachi' || ABOUT_SENIOR_RE.test(text) || QUESTION_RE.test(text)) {
    if (!kinMayAsk(room, asker) && ABOUT_SENIOR_RE.test(text)) { await tachiSay(room.id, { text: st('family.kinOnly'), meta: { source: 'rule' } }); return; }
    await answer(room, asker, text); // privacy-checked: only what the senior made public
    return;
  }
  await tachiSay(room.id, {
    text: st('personal.help'), meta: { source: 'rule' },
    quickReplies: [st('personal.qr.mom'), st('personal.qr.catchup'), st('personal.qr.relay')],
  });
}

async function relayToFamily(room: Room, asker: User, text: string): Promise<void> {
  const fam = familyRoomFor(asker.id);
  if (!fam) { await tachiSay(room.id, { text: st('personal.noFamilyRoom'), meta: { source: 'rule' } }); return; }
  await tachiSay(fam.id, { text: st('personal.relay.post', { name: asker.shortName, text }), meta: { source: 'rule' } });
  await tachiSay(room.id, { text: st('personal.relay.done', { room: fam.title }), meta: { source: 'rule' } });
}

// ── catch-up ───────────────────────────────────────────────────────────────
interface Line { who: string; text: string; kind: Message['kind'] }

/** What happened in my group rooms since I last read them (at most 40 per room), as I am allowed to see it. */
export function unreadDigest(userId: ID, sinceOverride?: string): { room: Room; lines: Line[] }[] {
  const out: { room: Room; lines: Line[] }[] = [];
  for (const r of ctx.db.rooms.all().filter(x => x.type === 'family' && x.memberIds.includes(userId))) {
    const since = sinceOverride ?? r.reads?.[userId] ?? new Date(Date.now() - 24 * 3600_000).toISOString();
    const lines = ctx.db.messages.byRoom(r.id, 80)
      .filter(m => m.createdAt > since && m.senderId !== userId && m.senderId !== SYSTEM_ID && !m.deleted)
      .slice(-40)
      .map(m => messageFor(userId, m))
      .map(m => ({ who: m.senderId === TACHI_ID ? st('tachi.name') : getUser(m.senderId)?.shortName ?? m.senderId, text: m.text, kind: m.kind }));
    if (lines.length) out.push({ room: r, lines });
  }
  return out;
}

function heuristicDigest(rooms: { room: Room; lines: Line[] }[], recap = false): string {
  return rooms.map(({ room, lines }) => {
    const counts = new Map<string, number>();
    for (const l of lines) counts.set(l.who, (counts.get(l.who) ?? 0) + 1);
    const who = [...counts].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', ');
    const cards = lines.filter(l => l.kind !== 'text' && l.kind !== 'photo').slice(-3).map(l => `· ${clip(l.text, 60)}`);
    const talk = lines.filter(l => l.kind === 'text').slice(-3).map(l => `· ${l.who}: ${clip(l.text, 50)}`);
    return [st(recap ? 'personal.digest.headRecap' : 'personal.digest.head', { room: room.title, n: lines.length, who }), ...cards, ...talk].join('\n');
  }).join('\n\n');
}
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

function liveOption(): ModelOption | undefined {
  const st0 = ctx.brain.getModelState();
  const o = st0.options.find(x => x.key === st0.active);
  return o && o.provider !== 'mock' && o.available && !circuitOpen(o.provider) ? o : undefined;
}

async function catchUp(room: Room, asker: User): Promise<void> {
  let rooms = unreadDigest(asker.id);
  let lead = '';
  if (!rooms.length) {
    // nothing unread: recap the last day instead of a dead end
    rooms = unreadDigest(asker.id, new Date(Date.now() - 24 * 3600_000).toISOString());
    if (!rooms.length) { await tachiSay(room.id, { text: st('personal.digest.none'), meta: { source: 'rule' } }); return; }
    lead = `${st('personal.digest.recap')}\n`;
  }
  const opt = liveOption();
  if (opt) {
    try {
      const transcript = rooms.map(r => `[${r.room.title}]\n${r.lines.map(l => `${l.who}: ${clip(l.text, 200)}`).join('\n')}`).join('\n\n');
      const j = await withTyping(room.id, () => completeJson<Record<string, unknown>>(opt, {
        system: st('personal.digest.system'),
        turns: [{ role: 'user', text: transcript }], maxTokens: 500, timeoutMs: 9000,
      }));
      const text = str(j.summary, 700);
      if (text) { await tachiSay(room.id, { text: lead + text }, { model: opt.label, fallback: false, source: 'llm' }); return; }
    } catch (e) { warn('catch-up summary fell back:', e instanceof Error ? e.message : e); }
  }
  await tachiSay(room.id, { text: lead + heuristicDigest(rooms, !!lead) }, { model: '', fallback: !!opt, source: 'heuristic' });
}
