// The optional GBrain mirror, on its own (it used to ride inside the graph store). Off unless TACHI_GBRAIN_URL and
// TACHI_GBRAIN_TOKEN are set; then every saved memory and family link is copied to GBrain in the background, brain pages
// replace its plain memory pages, and deep recall asks GBrain when the memory graph finds nothing by name.
// Every method is a no-op when it is off, and nothing here may block or fail a Tachi flow.
import type { GraphNode, Memory } from '../../shared/types';
import type { GraphSearchHit, Mirror, MirrorPage, MirrorStatus } from './contract';
import { memoryToDelta } from './delta';
import { GbrainMirror, gbrainOptionsFromEnv, type GbrainOptions } from './gbrain';
import { keywordVariants } from '../memory/graph';

export interface MirrorHost {
  /** the record (hits are resolved against it, never trusted as ids) */
  memories(): Memory[];
  /** the graph node for a memory (deep-recall hits carry it as their path) */
  memoryNode(m: Memory): GraphNode;
}

/** `gbrain`: mirror options, `false` to force it off; omitted → read TACHI_GBRAIN_URL / TACHI_GBRAIN_TOKEN. */
export function createMirror(host: MirrorHost, opts: { gbrain?: GbrainOptions | false } = {}): Mirror {
  const g = opts.gbrain === false ? undefined : (opts.gbrain ?? gbrainOptionsFromEnv());
  return new GbrainMirrorFacade(host, g ? new GbrainMirror(g) : undefined);
}

class GbrainMirrorFacade implements Mirror {
  private started = false;
  constructor(private host: MirrorHost, private gb?: GbrainMirror) {}

  start(): void {
    if (!this.gb || this.started) return;
    this.started = true;
    console.log(`[mirror] GBrain mirror on: ${this.gb.status().url} (pages under ${this.gb.prefix}/)`);
    void this.gb.start();
  }

  upsertMemory(m: Memory): void { if (this.gb && m.status === 'saved') void this.gb.upsertMemory(m, memoryToDelta(m)); }
  linkFamily(personName: string, relation: string, seniorName: string): void { if (this.gb) void this.gb.linkFamily(personName, relation, seniorName); }
  clear(): void { if (this.gb) void this.gb.clear(); }
  deleteMemory(memoryId: string): void { if (this.gb) void this.gb.deletePage(this.gb.memorySlug(memoryId)); }

  async deepRecall(query: string, opts: { visibleMemoryIds?: string[]; limit?: number } = {}): Promise<GraphSearchHit[]> {
    const gb = this.gb;
    const q = query.trim();
    if (!gb || !q) return [];
    const limit = opts.limit ?? 3;
    const rows = await gb.query(q, Math.max(limit * 2, 5));
    if (!rows.length) return [];
    // GBrain lowercases slugs: resolve hits through the record's own memories
    const bySlug = new Map<string, Memory>();
    for (const m of this.host.memories()) if (m.status === 'saved') bySlug.set(gb.memorySlug(m.id), m);
    const visible = opts.visibleMemoryIds ? new Set(opts.visibleMemoryIds) : undefined;
    const ws = keywordVariants(q);
    const hits: GraphSearchHit[] = [];
    for (const r of rows) {
      const m = bySlug.get(r.slug);
      if (!m || (visible && !visible.has(m.id)) || hits.some(h => h.memoryId === m.id)) continue;
      const text = [m.title, m.summary, m.story].filter(Boolean).join(' ');
      hits.push({
        memoryId: m.id, score: r.score, via: 'gbrain',
        matched: ws.filter(w => text.includes(w)),   // empty for a purely semantic hit
        path: { nodes: [this.host.memoryNode(m)], edges: [] },
        query: `gbrain query ${JSON.stringify(q)} where tachi_kind = memory → ${r.slug}${r.evidence ? ` (${r.evidence})` : ''}`,
      });
      if (hits.length >= limit) break;
    }
    return hits;
  }

  async backfill(memories: Memory[], seniorName: string): Promise<void> {
    const gb = this.gb;
    if (!gb || !memories.length) return;
    try { if (!(await gb.isEmpty())) return; } catch (e) { console.warn(`[mirror] GBrain backfill skipped: ${e instanceof Error ? e.message : e}`); return; }
    console.log(`[mirror] GBrain mirror is empty: copying ${memories.length} memories`);
    for (const m of memories) {
      this.upsertMemory(m);
      for (const p of m.people) if (p.relation) this.linkFamily(p.name, p.relation, seniorName);
    }
  }

  flush(): Promise<void> { return this.gb?.flush() ?? Promise.resolve(); }
  status(): MirrorStatus | null { return this.gb?.status() ?? null; }
  prefix(): string | undefined { return this.gb?.prefix; }
  putPages(pages: MirrorPage[]): void { if (this.gb && pages.length) void this.gb.putPages(pages); }
  setPageSource(fn: (slug: string) => string | undefined): void { this.gb?.setPageSource(fn); }
}
