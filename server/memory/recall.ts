// Hybrid recall (ARCHITECTURE §5): which of her saved memories is she asking about?
//   keyword   names in the memory graph (her words for people too: '영감' → 박영수), titles, stories
//   links     the brain pages her sentence resolves to ('아빠' asked by her daughter → 남편) → the memories they touch
//   time      '1988년', '80년대', '젊었을 때' → memories from then
//   meaning   embeddings of the question vs her memories (and brain pages → their memories), ONLY when the above are not
//             confident: the embedding call (~200 ms) is skipped when a name already answers
// fused with reciprocal-rank fusion (k = 60). Privacy: every list is limited to the memories this viewer may see; family
// ('kin') never uses her private aliases or brain-page vectors (those carry what she said in conversation).
import type { GraphNode, Locale, Memory } from '../../shared/types';
import type { GraphSearchHit, MemoryGraph, Mirror } from '../graph/contract';
import type { VectorRepo } from '../db/vectors';
import type { Embedder } from './embedder';
import type { MemoryBrain } from './index';
import { inRange, timeHint, type TimeRange } from './timeHint';

export interface RecallDeps {
  graph: MemoryGraph;
  brain(): MemoryBrain | undefined;
  vectors(): VectorRepo | undefined;
  embedder: Embedder;
  memories(): Memory[];
  locale(): Locale;
  now(): Date;
  mirror?(): Mirror | undefined;
  /** meaning-hit acceptance (defaults: SEMANTIC, calibrated on Gemini); tests with a fake embedder pass their own */
  meaning?: Partial<typeof SEMANTIC>;
}

export interface RecallOptions {
  /** words the intent step already picked out (optional) */
  keywords?: string[];
  visibleMemoryIds?: string[];
  level?: 'all' | 'kin';
  limit?: number;
  /** 'auto' (default): meaning only when names are not enough; 'always' / 'never' for tests and tools */
  semantic?: 'auto' | 'always' | 'never';
}

export interface RecallResult {
  hits: GraphSearchHit[];
  /** memory ids per list, in rank order (diagnostics, tests) */
  lists: { keyword: string[]; links: string[]; time: string[]; semantic: string[] };
  time?: TimeRange;
  semanticUsed: boolean;
  /** why meaning search was skipped or failed */
  semanticNote?: string;
  ms: { total: number; embed?: number };
}

const RRF_K = 60;
const WEIGHT = { keyword: 1, links: 0.8, time: 0.5, semantic: 1 } as const;
/**
 * Meaning-hit acceptance, calibrated on gemini-embedding-001@768 with her seeded memories (docs/memory/ARCHITECTURE.md
 * §10.3): real matches score 0.67–0.74 and lead the runner-up by 0.07–0.16; questions about nothing she told ('오늘 점심
 * 뭐 먹지' 0.54, '손주 돌잔치' 0.636) lead by under 0.02. So: a floor, then either a clear lead or a strong score.
 */
export const SEMANTIC = {
  floor: Number(process.env.TACHI_SEMANTIC_MIN) || 0.62,
  strong: 0.7,
  lead: 0.04,
  /** others kept beside the best: within this of it */
  band: 0.05,
};
export function acceptMeaning(hits: { ownerId: string; score: number }[], o: { strongOnly?: boolean; t?: typeof SEMANTIC } = {}): { ownerId: string; score: number }[] {
  const t = o.t ?? SEMANTIC;
  const [a, b] = hits;
  if (!a || a.score < t.floor) return [];
  const ok = a.score >= t.strong || (!o.strongOnly && (!b || a.score - b.score >= t.lead));
  return ok ? hits.filter(h => h.score >= Math.max(t.floor, a.score - t.band) && (!o.strongOnly || h.score >= t.strong)) : [];
}
/** names answer the question only when they single out one memory (박영수 is in all of them: not an answer) */
function namesDecide(kw: GraphSearchHit[]): boolean {
  return (kw[0]?.score ?? 0) >= 3 && (kw.length === 1 || kw[0].score - kw[1].score >= 2);
}

/** Does this sound like remembering (so a meaning search may be worth ~200 ms)? Chit-chat never pays for it. */
export function looksLikeRemembering(text: string): boolean {
  return /기억|생각나|생각이\s*나|그때|그\s*때|옛날|예전|젊었|어렸|어릴|처녀\s*때|갔던|했던|먹던|살던|다니던|었지|았지|였지|던\s*거|\bremember|\brecall|back then|used to|\bwhen (?:i|we) (?:was|were)\b|\bold days\b|\bthat time\b/i.test(text);
}

export function createRecall(d: RecallDeps) {
  const t = { ...SEMANTIC, ...d.embedder.calibration, ...d.meaning };
  return async function recall(text: string, o: RecallOptions = {}): Promise<RecallResult> {
    const t0 = performance.now();
    const level = o.level ?? 'all';
    const limit = o.limit ?? 5;
    const saved = d.memories().filter(m => m.status === 'saved' && (!o.visibleMemoryIds || o.visibleMemoryIds.includes(m.id)));
    const byId = new Map(saved.map(m => [m.id, m]));
    const visible = saved.map(m => m.id);
    const brain = d.brain();
    const result: RecallResult = { hits: [], lists: { keyword: [], links: [], time: [], semantic: [] }, semanticUsed: false, ms: { total: 0 } };
    if (!saved.length || !text.trim()) { result.ms.total = performance.now() - t0; return result; }

    // 1 · keyword (brain-first: her words for people become their names)
    let terms: string[] = [];
    try { terms = level === 'all' ? brain?.recallTerms(text) ?? [] : []; } catch { /* keywords alone */ }
    const kws = [...new Set([...terms, ...(o.keywords ?? []), ...text.split(/[\s,.!?]+/).filter(w => w.length > 1)])];
    const kwHits = await d.graph.search(kws.length ? kws : [text], { visibleMemoryIds: visible, level, limit: 10 });
    result.lists.keyword = kwHits.map(h => h.memoryId);

    // 2 · links: the pages the sentence resolves to → their memories (aliases and relations only for her / the Director)
    const linkHits = new Map<string, { via: GraphNode; edge: GraphSearchHit['path']['edges'][number]; count: number }>();
    if (level === 'all' && brain) {
      try {
        const slugs = brain.pagesFor(text).filter(p => p.type !== 'memory' && p.type !== 'self').map(p => p.slug);
        for (const x of d.graph.memoriesFor(slugs, { visibleMemoryIds: visible })) if (!linkHits.has(x.memoryId)) linkHits.set(x.memoryId, { via: x.via, edge: x.edge, count: x.count });
      } catch { /* links are optional */ }
    }
    result.lists.links = [...linkHits.keys()];

    // 3 · time
    const range = timeHint(text, { birthYear: brain?.birthYear(), nowYear: d.now().getFullYear() });
    if (range) {
      result.time = range;
      result.lists.time = saved.filter(m => inRange(m.year, range)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(m => m.id);
    }

    // 4 · meaning, only when names were not enough
    const confident = namesDecide(kwHits) || linkHits.size === 1;
    const mode = o.semantic ?? 'auto';
    const want = mode === 'always' || (mode === 'auto' && !confident);
    const vectors = d.vectors();
    const semScore = new Map<string, number>();
    if (want && vectors && d.embedder.available()) {
      const te = performance.now();
      try {
        const [q] = await d.embedder.embed([text]);
        result.ms.embed = performance.now() - te;
        result.semanticUsed = true;
        const ids = new Set(visible);
        for (const h of acceptMeaning(vectors.search('memory', q, { model: d.embedder.model, ids, limit: 10 }), { t })) semScore.set(h.ownerId, h.score);
        if (level === 'all') { // brain pages by meaning ('하얀 드레스' → the 결혼식 page) → their memories; pages only when strong
          const pages = acceptMeaning(vectors.search('page', q, { model: d.embedder.model, limit: 3 }), { strongOnly: true, t });
          for (const x of d.graph.memoriesFor(pages.map(p => p.ownerId), { visibleMemoryIds: visible })) {
            if (!linkHits.has(x.memoryId)) { linkHits.set(x.memoryId, { via: x.via, edge: x.edge, count: x.count }); result.lists.links.push(x.memoryId); }
          }
        }
      } catch (e) { result.semanticNote = `meaning search failed: ${e instanceof Error ? e.message : e}`; }
    } else if (want) result.semanticNote = vectors ? 'no embedding provider' : 'no vectors';
    else result.semanticNote = 'names were enough';
    result.lists.semantic = [...semScore.keys()];

    // fuse: reciprocal ranks, ties share a rank (a list that cannot tell memories apart adds nothing to the order)
    const fused = new Map<string, number>();
    const add = (scored: { id: string; s: number }[], w: number) => {
      for (const x of scored) {
        const rank = 1 + scored.filter(y => y.s > x.s).length;
        fused.set(x.id, (fused.get(x.id) ?? 0) + w / (RRF_K + rank));
      }
    };
    add(kwHits.map(h => ({ id: h.memoryId, s: h.score })), WEIGHT.keyword);
    add([...linkHits].map(([id, l]) => ({ id, s: l.count })), WEIGHT.links);
    add([...semScore].map(([id, s]) => ({ id, s })), WEIGHT.semantic);
    // time narrows, it never finds on its own: it ranks what the other lists found, and a said year demotes the rest
    if (range) for (const id of fused.keys()) {
      const m = byId.get(id);
      if (inRange(m?.year, range)) fused.set(id, fused.get(id)! + WEIGHT.time / RRF_K);
      else if (range.explicit) fused.set(id, fused.get(id)! * 0.5);
    }
    const order = [...fused.entries()].sort((a, b) => b[1] - a[1] || (byId.get(b[0])?.createdAt ?? '').localeCompare(byId.get(a[0])?.createdAt ?? ''));

    const kwById = new Map(kwHits.map(h => [h.memoryId, h]));
    for (const [id, score] of order.slice(0, limit)) {
      const m = byId.get(id);
      if (!m) continue;
      const k = kwById.get(id);
      const node = d.graph.memoryNode(m);
      if (k) { result.hits.push({ ...k, score }); continue; }
      const l = linkHits.get(id);
      if (l) {
        result.hits.push({ memoryId: id, score, matched: [l.via.name], path: { nodes: [l.via, node], edges: [l.edge] }, via: semScore.has(id) ? 'semantic' : 'graph',
          query: `brain_pages[${l.via.id}] resolved from ${JSON.stringify(text.slice(0, 40))} ─${String(l.edge.props?.link ?? l.edge.type.toLowerCase())}→ ${node.id}` });
        continue;
      }
      const s = semScore.get(id);
      if (s !== undefined) {
        result.hits.push({ memoryId: id, score, matched: [], path: { nodes: [node], edges: [] }, via: 'semantic',
          query: `embeddings[memory:${id}] cosine ${s.toFixed(2)} (${d.embedder.model}) for ${JSON.stringify(text.slice(0, 40))}` });
      }
    }

    // nothing at all: the optional GBrain mirror (P5 removes it)
    if (!result.hits.length) {
      try { result.hits = (await d.mirror?.()?.deepRecall(text, { visibleMemoryIds: visible, limit })) ?? []; } catch { /* [] */ }
    }
    result.ms.total = performance.now() - t0;
    return result;
  };
}

export type Recall = ReturnType<typeof createRecall>;
