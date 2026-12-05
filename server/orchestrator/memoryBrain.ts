// Glue between the Memory Brain (server/memory) and the running app: the host adapter, live explorer pushes,
// the family's GBrain sync, corrections she makes in conversation, and the nightly maintenance pass.
import { SENIOR_ID, SENIOR_ROOM_ID } from '../../shared/constants';
import type { ID, Memory } from '../../shared/types';
import { MemoryBrain, type MemoryPatch } from '../memory/index';
import { BrainGraph } from '../memory/graph';
import { geminiEmbedder, type Embedder } from '../memory/embedder';
import { EmbeddingWorker } from '../memory/embedIndex';
import { createRecall } from '../memory/recall';
import { extractionPrompt, verifyExtraction } from '../memory/extract';
import { narrativePrompt, verifyNarrative } from '../memory/narrative';
import { HEALTH_RE } from '../memory/signals';
import { GbrainSync, type SyncMemo, type SyncOptions } from '../gbrain/sync';
import { gbrainOptionsFromEnv, type GbrainOptions } from '../gbrain/client';
import { ctx } from './ctx';
import { emitGraphDelta, emitMemory, forViewers, isStale, memoryVisibleToFamily, now, seesAll, senior, viewerIsKin } from './core';
import { getLocale } from './locale';
import { uid, warn } from '../util/misc';

/** Meaning search: the embedding provider, the worker that keeps vectors current, and hybrid recall over all of it. */
export function createMeaning(embedder: Embedder = geminiEmbedder()): Pick<typeof ctx, 'embedder' | 'embeddings' | 'recall'> {
  const embeddings = new EmbeddingWorker(embedder, ctx.db.vectors, {
    memories: () => ctx.db.memories.all(), page: s => ctx.memory?.store.page(s), pages: () => ctx.memory?.livePages() ?? [], gen: () => ctx.gen,
  });
  const recall = createRecall({
    graph: ctx.graph, brain: () => ctx.memory, vectors: () => ctx.db.vectors, embedder, memories: () => ctx.db.memories.all(), locale: getLocale, now,
  });
  return { embedder, embeddings, recall };
}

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
    kinRows: () => ctx.db.kinRows(),
    seniorMessages: () => ctx.db.messages.byRoom(SENIOR_ROOM_ID, 5000)
      .filter(m => m.senderId === SENIOR_ID && !m.deleted && typeof m.text === 'string' && m.text.trim())
      .map(m => ({ id: m.id, text: m.text!, createdAt: m.createdAt })),
    onChange: (slugs, why) => { pushUpdate(slugs, why); syncFamily(slugs, why); ctx.embeddings?.touchPages(slugs); if (!why.startsWith('narrative')) scheduleNarratives(slugs, why); },
  });
}

/** Tell each connected viewer which pages changed, but only pages that viewer may see. */
function pushUpdate(slugs: string[], why: string): void {
  if (!ctx.io || isStale() || ctx.resetting) return;
  const brain = ctx.memory;
  let kin: Promise<string[]> | null = null;
  const gen = ctx.gen;
  forViewers((s, v) => {
    if (seesAll(v)) { s.emit('brain:update', { slugs, why }); return; }
    // her conversation never changes what the family can see (chat evidence is not in their projection): no push, no timing signal
    if (!viewerIsKin(v) || why === 'chat' || why === 'narrative-own') return;
    // which of these the family can see is decided by their projection (the family_* views), not by this process
    kin ??= brain.visibleSlugsAs('kin', slugs);
    void kin.then(mine => { if (mine.length && ctx.gen === gen) s.emit('brain:update', { slugs: mine, why }); }).catch(e => warn('family push failed:', e));
  });
}

/**
 * The family's own GBrain follows their projection. Her conversation never changes what the family can see (chat
 * evidence is not in the projection), so it is not even looked at; anything else is compared and written if it differs.
 */
function syncFamily(slugs: string[], why: string): void {
  if (!ctx.sync || isStale() || ctx.resetting || why === 'chat' || why === 'narrative-own') return;
  ctx.sync.changed(slugs);
}

/**
 * The family's own GBrain, if configured (TACHI_GBRAIN_URL + TACHI_GBRAIN_TOKEN): fed from the family projection
 * (family_* views), rendered for GBrain with links under its prefix. What was written is remembered in kv.
 */
export function createFamilySync(gb: (GbrainOptions & SyncOptions) | undefined = gbrainOptionsFromEnv()): GbrainSync | undefined {
  if (!gb) return undefined;
  return new GbrainSync(gb, {
    all: prefix => ctx.memory.gbrainPagesAs('kin', prefix),
    some: (slugs, prefix) => ctx.memory.gbrainPagesFor('kin', slugs, prefix),
  }, { get: () => ctx.db.kv.get<SyncMemo>('gbrain-sync'), set: v => ctx.db.kv.set('gbrain-sync', v) }, gb);
}

/**
 * Every message she sends in her Tachi room goes through the brain BEFORE Tachi answers (deterministic, a few ms),
 * so the reply already knows. A correction ("아니, 그게 1986년이었어") or an answer to Tachi's question updates the memory.
 */
export async function brainHearsSenior(userId: ID, text: string | undefined, msgId: ID | undefined, newStory = false): Promise<void> {
  if (userId !== SENIOR_ID || !text?.trim() || !ctx.memory) return;
  try {
    const id = msgId ?? uid('msg');
    const r = ctx.memory.ingestMessage({ text, msgId: id, userId, newStory });
    if (r.patch) await applyMemoryPatch(r.patch);
    // after the reply: what the rules missed, by the LLM, checked against her words (live model only; in order)
    const gen = ctx.gen;
    extractChain = extractChain.then(() => extractAfterReply(text, id, r.found ?? [], gen)).catch(e => warn('memory extraction failed (conversation unaffected):', e));
  } catch (e) { warn('memory brain ingest failed (conversation unaffected):', e); }
}

// ── the LLM passes (after the reply; ARCHITECTURE §4) ──────────────────────

let extractChain: Promise<void> = Promise.resolve();
/** counters for the Director / logs: what the LLM proposed and what her words supported */
export const llmPassStats = { extracted: 0, extractDropped: 0, narrated: 0, narrativeDropped: 0, lastDrops: [] as string[] };

async function extractAfterReply(text: string, msgId: ID, found: string[], gen: number): Promise<void> {
  const brain = ctx.brain;
  // health never goes to the LLM: those sentences are removed first (and quotes are checked against what is left)
  const t = text.split(/(?<=[.!?。])\s+|\n+/).filter(s => !HEALTH_RE.test(s)).join(' ').trim();
  if (!brain.memoryJson || !brain.isLive() || !ctx.memory || t.length < 6 || ctx.gen !== gen) return;
  const known = ctx.memory.knownList();
  const res = await brain.memoryJson('memoryExtract', extractionPrompt(t, { locale: getLocale(), known, already: found }), { maxTokens: 700, timeoutMs: 15_000 });
  if (res.source !== 'llm' || !res.value || ctx.gen !== gen || ctx.resetting) return;
  const check = verifyExtraction(res.value, t, { already: found, nowYear: now().getFullYear(), known: known.map(k => k.name) });
  llmPassStats.extracted += check.kept.length;
  llmPassStats.extractDropped += check.dropped.length;
  if (check.dropped.length) llmPassStats.lastDrops = check.dropped.slice(0, 5).map(d => d.why);
  if (check.kept.length) ctx.memory.addExtracted({ msgId, userId: SENIOR_ID, items: check.kept });
}

const NARRATE_DEBOUNCE_MS = Number(process.env.TACHI_NARRATE_DEBOUNCE_MS ?? 2500);
const NARRATE_COOLDOWN_MS = Number(process.env.TACHI_NARRATE_COOLDOWN_MS ?? 60_000);
const NARRATE_BATCH = 3;
/** slug → which tellings to (re)write: a change from her conversation only ever touches hers (no family signal) */
const narrateDirty = new Map<string, Set<'all' | 'kin'>>();
const lastNarrated = new Map<string, number>();
let narrateTimer: ReturnType<typeof setTimeout> | undefined;
let narrating: Promise<void> | null = null;

/** Pages whose evidence changed get a (new) telling a moment later, a few at a time, at most once a minute each. */
function scheduleNarratives(slugs: string[], why = 'memory', delay = NARRATE_DEBOUNCE_MS): void {
  if (!ctx.brain?.memoryJson || !ctx.brain.isLive()) return;
  const levels: ('all' | 'kin')[] = why === 'chat' ? ['all'] : ['all', 'kin'];
  for (const s of slugs) { const set = narrateDirty.get(s) ?? new Set(); for (const l of levels) set.add(l); narrateDirty.set(s, set); }
  if (narrateTimer || narrating || !narrateDirty.size) return;
  narrateTimer = setTimeout(() => { narrateTimer = undefined; void runNarratives(); }, delay);
  narrateTimer.unref?.();
}

/** Write the due narratives (a few per pass, each page at most once per cooldown); `drain` (tests) writes all now. */
export async function runNarratives(o: { drain?: boolean } = {}): Promise<void> {
  if (narrating) return narrating;
  const gen = ctx.gen;
  const work = new Map(narrateDirty);
  narrateDirty.clear();
  narrating = (async () => {
    if (!ctx.memory || !ctx.brain.memoryJson) return;
    const t = Date.now();
    const want = (l: 'all' | 'kin') => [...work].filter(([, v]) => v.has(l)).map(([s]) => s);
    const due = ctx.memory.narrativeDue(want('all'));
    const kinDue = new Set(await ctx.memory.narrativeDueAs(want('kin'), 'kin'));
    const ready = [...new Set([...due, ...kinDue])].filter(s => o.drain || t - (lastNarrated.get(s) ?? 0) >= NARRATE_COOLDOWN_MS);
    const now = o.drain ? ready : ready.slice(0, NARRATE_BATCH);
    for (const [s, levels] of work) if (!now.includes(s) && (due.includes(s) || kinDue.has(s))) narrateDirty.set(s, levels); // later
    for (const slug of now) {
      lastNarrated.set(slug, Date.now());
      for (const level of ['all', 'kin'] as const) {
        if (level === 'all' ? !due.includes(slug) : !kinDue.has(slug)) continue;
        const input = await ctx.memory.narrativeInputAs(slug, level);
        if (!input) continue;
        const res = await ctx.brain.memoryJson('memoryNarrative', narrativePrompt(input, getLocale()), { maxTokens: 500, timeoutMs: 15_000 });
        if (res.source !== 'llm' || ctx.gen !== gen || ctx.resetting) return;
        const v = verifyNarrative(res.value, input.entries);
        llmPassStats.narrativeDropped += v?.dropped.length ?? 0;
        if (!v) continue;
        llmPassStats.narrated++;
        ctx.memory.setNarrative(slug, level, { sentences: v.sentences, basedOn: input.entries.at(-1)!.id, at: new Date().toISOString(), model: res.model });
      }
    }
  })().catch(e => warn('page narrative failed (pages keep their compiled truth):', e)).finally(() => {
    narrating = null;
    if (narrateDirty.size && !narrateTimer) { narrateTimer = setTimeout(() => { narrateTimer = undefined; void runNarratives(); }, NARRATE_COOLDOWN_MS); narrateTimer.unref?.(); }
  });
  return narrating;
}

/** For tests: wait for the LLM passes queued so far. */
export async function settleLlmPasses(): Promise<void> {
  await extractChain;
  ctx.memory?.settle(); // the evidence it added is compiled (and its pages queued for a telling)
  if (narrateTimer) { clearTimeout(narrateTimer); narrateTimer = undefined; }
  await narrating;
  await runNarratives({ drain: true });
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
  ctx.embeddings?.touchMemory(next.id);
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
