// Glue between the Memory Brain (server/memory) and the running app: the host adapter, live explorer pushes,
// the GBrain mirror, corrections she makes in conversation, and the nightly maintenance pass.
import { SENIOR_ID, SENIOR_ROOM_ID } from '../../shared/constants';
import type { ID, Memory } from '../../shared/types';
import { MemoryBrain, type MemoryPatch } from '../memory/index';
import { BrainGraph } from '../memory/graph';
import { ctx } from './ctx';
import { emitGraphDelta, emitMemory, forViewers, isStale, memoryVisibleToFamily, now, seesAll, senior, viewerIsKin } from './core';
import { getLocale } from './locale';
import { uid, warn } from '../util/misc';

/** The memory graph the screens and recall use: drawn from the brain (ctx.memory) and the record, never stored. */
export function createMemoryGraph(): BrainGraph {
  return new BrainGraph(() => ctx.memory?.store, { locale: getLocale, senior, memories: () => ctx.db.memories.all() });
}

export function createMemoryBrain(): MemoryBrain {
  return new MemoryBrain(ctx.db.brain, {
    locale: getLocale,
    now,
    senior,
    users: () => ctx.db.users.all(),
    contacts: () => ctx.db.contacts.all().map(c => ({ name: c.name, relation: c.relation })),
    memories: () => ctx.db.memories.all(),
    memory: id => ctx.db.memories.get(id),
    viewerLevel: v => (seesAll(v) ? 'all' : viewerIsKin(v) ? 'kin' : 'none'),
    sharedWithFamily: memoryVisibleToFamily,
    seniorMessages: () => ctx.db.messages.byRoom(SENIOR_ROOM_ID, 5000)
      .filter(m => m.senderId === SENIOR_ID && !m.deleted && typeof m.text === 'string' && m.text.trim())
      .map(m => ({ id: m.id, text: m.text!, createdAt: m.createdAt })),
    onChange: (slugs, why) => { pushUpdate(slugs, why); mirror(slugs); },
  });
}

/** Tell each connected viewer which pages changed, but only pages that viewer may see. */
function pushUpdate(slugs: string[], why: string): void {
  if (!ctx.io || isStale() || ctx.resetting) return;
  const brain = ctx.memory;
  let kin: string[] | null = null;
  forViewers((s, v) => {
    if (seesAll(v)) { s.emit('brain:update', { slugs, why }); return; }
    // her conversation never changes what the family can see (chat evidence is not in their projection): no push, no timing signal
    if (!viewerIsKin(v) || why === 'chat') return;
    const mine = kin ?? (kin = brain.visibleSlugs('kin', slugs));
    if (mine.length) s.emit('brain:update', { slugs: mine, why });
  });
}

/** Brain pages replace the GBrain mirror's plain pages (same slugs), rendered in GBrain format. No-op without GBrain. */
function mirror(slugs: string[]): void {
  if (!ctx.mirror?.status()) return;
  const pages = slugs.map(s => ctx.memory.mirrorPage(s, ctx.mirror.prefix())).filter((p): p is NonNullable<typeof p> => !!p);
  if (pages.length) ctx.mirror.putPages(pages);
}

/**
 * Every message she sends in her Tachi room goes through the brain BEFORE Tachi answers (deterministic, a few ms),
 * so the reply already knows. A correction ("아니, 그게 1986년이었어") or an answer to Tachi's question updates the memory.
 */
export async function brainHearsSenior(userId: ID, text: string | undefined, msgId: ID | undefined, newStory = false): Promise<void> {
  if (userId !== SENIOR_ID || !text?.trim() || !ctx.memory) return;
  try {
    const r = ctx.memory.ingestMessage({ text, msgId: msgId ?? uid('msg'), userId, newStory });
    if (r.patch) await applyMemoryPatch(r.patch);
  } catch (e) { warn('memory brain ingest failed (conversation unaffected):', e); }
}

/** Apply what she corrected to the saved memory (record, graph, everyone's screens, the brain). */
export async function applyMemoryPatch(p: MemoryPatch): Promise<Memory | undefined> {
  const m = ctx.db.memories.get(p.memoryId);
  if (!m || m.status !== 'saved') return undefined;
  const next: Memory = { ...m, ...p.patch };
  if (p.patch.place && p.patch.place !== m.place) delete next.placeId;
  // the year she corrected also appears in the title and story Tachi wrote from her words ('1988년 여름, …'): keep them true
  if (p.patch.year && m.year && p.patch.year !== m.year) {
    const fix = (s: string) => s.replace(new RegExp(`(?<!\\d)${m.year}(?!\\d)`, 'g'), String(p.patch.year));
    next.title = fix(m.title); next.summary = fix(m.summary); next.story = fix(m.story);
  }
  if (p.patch.place && m.place && p.patch.place !== m.place) next.title = m.title.split(m.place).join(p.patch.place);
  if (JSON.stringify(next) === JSON.stringify(m)) return m;
  ctx.db.memories.put(next);
  ctx.memory.ingestMemory(next); // first: the graph below is drawn from the brain
  emitMemory(next);
  try { emitGraphDelta(ctx.graph.memoryDelta(next), next); } catch (e) { warn('graph update after correction failed:', e); }
  ctx.mirror.upsertMemory(next);
  return next;
}

/** The nightly maintenance pass on the demo clock (once a day after 03:00). */
export function maybeDream(t: Date): void {
  if (!ctx.memory || t.getHours() < 3) return;
  const day = `${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`;
  if (ctx.db.kv.get<string>('brain-dream-on') === day) return;
  ctx.db.kv.set('brain-dream-on', day);
  try { ctx.memory.dream(); } catch (e) { warn('memory brain dream failed:', e); }
}
