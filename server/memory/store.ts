// Memory brain persistence on Tachi's Postgres store (tables brain_pages / brain_evidence / brain_links).
// The household's brain is held in memory for synchronous compile and lookup; every change is queued, in order, to
// Postgres (server/db/queue.ts). Reads are cheap: stored objects are frozen, a page comes back as a shallow copy (set
// its fields, then putPage it), timeline entries and links come back as the frozen originals. An in-place edit of
// anything nested throws instead of drifting from the database. The timeline is append-only by API: no update or delete for entries (a correction is
// a NEW entry; the compiler decides what is current). Ids restart at 1 after a wipe, so a rebuild is identical.
import type { BrainLink, BrainPage, TimelineEntry } from '../../shared/memoryBrain';
import type { WriteQueue } from '../db/queue';
import { int, json, str, ts } from '../db/cols';

export interface BrainRows { pages: BrainPage[]; entries: TimelineEntry[]; links: (BrainLink & { id: number })[] }

const clone = <T>(x: T): T => structuredClone(x);
function frozen<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const v of Object.values(x)) frozen(v); }
  return x;
}
/** a page the caller may change and put back: top level and aliases are its own, the rest is shared and frozen */
const editable = (p: BrainPage): BrainPage => ({ ...p, aliases: [...p.aliases] });

/** bind values for one brain_evidence row ($1..$12), shared with the legacy import */
export function evidenceParams(household: string, e: TimelineEntry): unknown[] {
  return [household, e.id, e.slug, ts(e.toldAt) ?? '1970-01-01T00:00:00.000Z', str(e.source?.kind) ?? 'unknown', str(e.source?.ref) ?? '',
    str(e.claim?.key), str(e.claim?.value), int(e.when?.year), str(e.memoryId), !!e.corrects, json(e)];
}

export class BrainStore {
  private pageMap = new Map<string, BrainPage>();
  private entries: TimelineEntry[] = [];
  private bySlug = new Map<string, TimelineEntry[]>();
  private links: (BrainLink & { id: number })[] = [];
  private linkKeys = new Set<string>();
  private nextEntry = 1;
  private nextLink = 1;
  private changes = 0;
  /** per-version caches (pages in slug order; canonical slug → slugs merged into it) */
  private cached?: { v: number; sorted: BrainPage[]; merged: Map<string, string[]> };

  /** bumps on every change (views derived from the brain cache on it) */
  get version(): number { return this.changes; }

  constructor(private q: WriteQueue, private household: string, rows: BrainRows = { pages: [], entries: [], links: [] }) {
    for (const p of rows.pages) this.pageMap.set(p.slug, frozen(p));
    for (const e of [...rows.entries].sort((a, b) => a.id - b.id)) this.index(frozen(e));
    for (const l of [...rows.links].sort((a, b) => a.id - b.id)) { this.links.push(frozen(l)); this.linkKeys.add(`${l.from}|${l.to}|${l.type}`); }
    this.nextEntry = (this.entries.at(-1)?.id ?? 0) + 1;
    this.nextLink = (this.links.at(-1)?.id ?? 0) + 1;
  }

  private index(e: TimelineEntry): void {
    this.entries.push(e);
    const list = this.bySlug.get(e.slug);
    if (list) list.push(e); else this.bySlug.set(e.slug, [e]);
  }

  // ── pages ──
  page(slug: string): BrainPage | undefined { const p = this.pageMap.get(slug); return p ? editable(p) : undefined; }
  pages(): BrainPage[] { return this.cache().sorted.map(editable); }
  /** slugs that were merged (directly or through a chain) into this canonical page */
  mergedFrom(slug: string): string[] { return this.cache().merged.get(slug) ?? []; }
  private cache(): { sorted: BrainPage[]; merged: Map<string, string[]> } {
    if (this.cached?.v === this.changes) return this.cached;
    const sorted = [...this.pageMap.values()].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    const merged = new Map<string, string[]>();
    for (const p of sorted) {
      if (!p.mergedInto) continue;
      let c: BrainPage | undefined = p;
      for (let i = 0; c?.mergedInto && i < 8; i++) c = this.pageMap.get(c.mergedInto);
      if (c && c.slug !== p.slug) merged.set(c.slug, [...(merged.get(c.slug) ?? []), p.slug]);
    }
    this.cached = { v: this.changes, sorted, merged };
    return this.cached;
  }
  putPage(p: BrainPage): BrainPage {
    this.changes++;
    this.pageMap.set(p.slug, frozen(clone(p)));
    this.q.push(
      `insert into brain_pages (household_id, slug, type, title, merged_into, data) values ($1, $2, $3, $4, $5, $6::jsonb)
       on conflict (household_id, slug) do update set type = excluded.type, title = excluded.title, merged_into = excluded.merged_into, data = excluded.data`,
      [this.household, p.slug, str(p.type) ?? 'topic', str(p.title) ?? p.slug, str(p.mergedInto), json(p)],
    );
    return p;
  }

  // ── timeline (append-only) ──
  append(e: Omit<TimelineEntry, 'id'>): TimelineEntry {
    this.changes++;
    const entry = frozen({ ...clone(e), id: this.nextEntry++ } as TimelineEntry);
    this.index(entry);
    this.q.push(
      `insert into brain_evidence (household_id, id, page_slug, told_at, source_type, source_id, claim_key, claim_value, life_year, memory_id, corrects, data)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
      evidenceParams(this.household, entry),
    );
    return entry;
  }
  timeline(slugs: string | string[]): TimelineEntry[] {
    const list = Array.isArray(slugs) ? slugs : [slugs];
    const out: TimelineEntry[] = [];
    for (const s of list) for (const e of this.bySlug.get(s) ?? []) out.push(e);
    return out.sort((a, b) => a.id - b.id);
  }
  allEntries(): TimelineEntry[] { return [...this.entries]; }
  /** idempotency: has this source already produced an entry on this page? */
  hasEvidence(slug: string, sourceRef: string, summary: string): boolean {
    return (this.bySlug.get(slug) ?? []).some(e => e.source.ref === sourceRef && e.summary === summary);
  }

  // ── links ──
  link(l: BrainLink): boolean {
    const key = `${l.from}|${l.to}|${l.type}`;
    if (this.linkKeys.has(key)) return false;
    this.changes++;
    const row = frozen({ ...clone(l), id: this.nextLink++ });
    this.links.push(row);
    this.linkKeys.add(key);
    this.q.push(
      `insert into brain_links (household_id, id, from_slug, to_slug, type, source, data) values ($1, $2, $3, $4, $5, $6, $7::jsonb)
       on conflict (household_id, from_slug, to_slug, type) do nothing`,
      [this.household, row.id, l.from, l.to, l.type, str(l.source), json(l)],
    );
    return true;
  }
  private strip = ({ id: _, ...l }: BrainLink & { id: number }): BrainLink => l;
  linksFrom(slug: string): BrainLink[] { return this.links.filter(l => l.from === slug).map(this.strip); }
  linksTo(slug: string): BrainLink[] { return this.links.filter(l => l.to === slug).map(this.strip); }
  allLinks(): BrainLink[] { return this.links.map(this.strip); }

  /** Empty the brain (rebuild); ids restart at 1 so a rebuild from the same record is identical, citations included. */
  wipe(): void {
    this.changes++;
    this.pageMap.clear(); this.entries = []; this.bySlug.clear(); this.links = []; this.linkKeys.clear();
    this.nextEntry = 1; this.nextLink = 1;
    for (const t of ['brain_evidence', 'brain_links', 'brain_pages']) this.q.push(`delete from ${t} where household_id = $1`, [this.household]);
  }

  counts(): { pages: number; entries: number; links: number } {
    return { pages: this.pageMap.size, entries: this.entries.length, links: this.links.length };
  }
}
