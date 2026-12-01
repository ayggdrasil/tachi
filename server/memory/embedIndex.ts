// Background embedding of the household's memories and brain pages (ARCHITECTURE §4: after the reply, never before).
// A memory or page is (re)embedded only when its text changed (content hash), in batches, a moment after the change;
// a demo reset in between drops the results. Failures are retried later; recall simply runs on keywords meanwhile.
import { createHash } from 'node:crypto';
import type { BrainPage } from '../../shared/memoryBrain';
import type { Memory } from '../../shared/types';
import type { VectorKind, VectorRepo } from '../db/vectors';
import type { Embedder } from './embedder';

export interface EmbedSources {
  memories(): Memory[];
  page(slug: string): BrainPage | undefined;
  pages(): BrainPage[];
  /** bumps on a demo reset: results computed for the old household are dropped */
  gen(): number;
}

/** What a memory means: its story and every fact about it (one document). */
export function memoryText(m: Memory): string {
  const facts = [m.place, m.year ? String(m.year) : m.era, m.season, m.event, ...m.people.map(p => (p.relation ? `${p.name}(${p.relation})` : p.name)), ...m.tags, ...m.emotions]
    .filter(Boolean).join(', ');
  return clip([m.title, m.summary, m.story, facts].filter(Boolean).join('\n'), 2000);
}

/** Pages worth finding by meaning: people, places, events, topics (eras are too generic: '80년대' is a time hint instead). */
const PAGE_TYPES = new Set(['person', 'place', 'event', 'topic']);
export function pageText(p: BrainPage): string | undefined {
  if (p.mergedInto || !PAGE_TYPES.has(p.type)) return undefined;
  const lines = p.compiled.slice(0, 4).flatMap(s => s.lines.slice(0, 4).map(l => l.text));
  return clip([p.relation ? `${p.title} (${p.relation})` : p.title, p.summary, ...lines].filter(Boolean).join('\n'), 1500);
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const hashOf = (model: string, text: string) => createHash('sha1').update(model).update('\u0000').update(text).digest('hex');

export class EmbeddingWorker {
  private dirty: Record<VectorKind, Set<string>> = { memory: new Set(), page: new Set() };
  private timer?: ReturnType<typeof setTimeout>;
  private running: Promise<void> | null = null;
  private retryMs = 2_000;
  readonly stats = { embedded: 0, unchanged: 0, removed: 0, failed: 0, lastError: undefined as string | undefined, lastMs: 0 };

  constructor(private embedder: Embedder, private vectors: VectorRepo, private src: EmbedSources, private o: { debounceMs?: number } = {}) {}

  get enabled(): boolean { return this.embedder.available(); }
  get model(): string { return this.embedder.model; }

  touchMemory(id: string): void { this.dirty.memory.add(id); this.schedule(); }
  touchPages(slugs: string[]): void { for (const s of slugs) this.dirty.page.add(s); this.schedule(); }
  get pending(): number { return this.dirty.memory.size + this.dirty.page.size; }

  /** Everything that should have a vector (boot, a model change): only missing or changed ones are sent. */
  backfill(): void {
    for (const m of this.src.memories()) if (m.status === 'saved') this.dirty.memory.add(m.id);
    for (const id of this.vectors.ids('memory')) this.dirty.memory.add(id);
    for (const p of this.src.pages()) if (pageText(p)) this.dirty.page.add(p.slug);
    for (const id of this.vectors.ids('page')) this.dirty.page.add(id);
    this.schedule(0);
  }

  /** Resolves when everything marked so far has been embedded (or failed). */
  async flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    while (this.running || this.dirty.memory.size || this.dirty.page.size) {
      if (this.running) { await this.running; continue; }
      if (!this.enabled) return;
      const before = this.stats.failed;
      await this.start();
      if (this.stats.failed > before) return; // do not spin on a failing provider
    }
  }

  private schedule(ms = this.o.debounceMs ?? 400): void {
    if (this.timer || this.running || !this.enabled) return; // without a provider the marks wait for backfill()
    this.timer = setTimeout(() => { this.timer = undefined; void this.start(); }, ms);
    this.timer.unref?.();
  }

  private start(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.run().finally(() => {
      this.running = null;
      if (this.dirty.memory.size || this.dirty.page.size) this.schedule(this.stats.lastError ? this.retryMs : undefined);
    });
    return this.running;
  }

  private async run(): Promise<void> {
    if (!this.enabled) return;
    const gen = this.src.gen();
    const model = this.embedder.model;
    const take = (kind: VectorKind) => { const ids = [...this.dirty[kind]]; this.dirty[kind].clear(); return ids; };
    const memories = new Map(this.src.memories().filter(m => m.status === 'saved').map(m => [m.id, m]));
    const jobs: { kind: VectorKind; id: string; text: string; hash: string }[] = [];
    for (const [kind, ids] of [['memory', take('memory')], ['page', take('page')]] as const) {
      for (const id of ids) {
        const text = kind === 'memory' ? (memories.has(id) ? memoryText(memories.get(id)!) : undefined) : (() => { const p = this.src.page(id); return p ? pageText(p) : undefined; })();
        if (!text) { if (this.vectors.get(kind, id)) { this.vectors.delete(kind, id); this.stats.removed++; } continue; }
        const hash = hashOf(model, text);
        if (this.vectors.get(kind, id)?.hash === hash) { this.stats.unchanged++; continue; }
        jobs.push({ kind, id, text, hash });
      }
    }
    if (!jobs.length) return;
    const t0 = Date.now();
    try {
      const vecs = await this.embedder.embed(jobs.map(j => j.text));
      if (this.src.gen() !== gen) return; // the household was reset meanwhile
      jobs.forEach((j, i) => this.vectors.put(j.kind, j.id, { model, hash: j.hash, vec: vecs[i] }));
      this.stats.embedded += jobs.length;
      this.stats.lastError = undefined;
      this.retryMs = 2_000;
      this.stats.lastMs = Date.now() - t0;
    } catch (e) {
      this.stats.failed++;
      this.stats.lastError = e instanceof Error ? e.message : String(e);
      for (const j of jobs) this.dirty[j.kind].add(j.id); // try again later
      this.retryMs = Math.min(this.retryMs * 2, 120_000);
    }
  }
}
