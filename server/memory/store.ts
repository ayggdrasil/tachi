// Memory brain persistence (tables mb_* in tachi.db, created by server/db). The timeline is append-only by API:
// there is no update or delete for entries (a correction is a NEW entry; the compiler decides what is current).
import type Database from 'better-sqlite3';
import type { BrainLink, BrainPage, TimelineEntry } from '../../shared/memoryBrain';

export class BrainStore {
  private cache = new Map<string, Database.Statement>();
  constructor(private db: Database.Database) {}
  private q(sql: string): Database.Statement {
    let s = this.cache.get(sql);
    if (!s) { s = this.db.prepare(sql); this.cache.set(sql, s); }
    return s;
  }

  // ── pages ──
  page(slug: string): BrainPage | undefined {
    const r = this.q('SELECT data FROM mb_pages WHERE slug = ?').get(slug) as { data: string } | undefined;
    return r ? (JSON.parse(r.data) as BrainPage) : undefined;
  }
  pages(): BrainPage[] {
    return (this.q('SELECT data FROM mb_pages ORDER BY slug').all() as { data: string }[]).map(r => JSON.parse(r.data) as BrainPage);
  }
  putPage(p: BrainPage): BrainPage {
    this.q('INSERT INTO mb_pages(slug, type, data) VALUES(?, ?, ?) ON CONFLICT(slug) DO UPDATE SET type = excluded.type, data = excluded.data')
      .run(p.slug, p.type, JSON.stringify(p));
    return p;
  }

  // ── timeline (append-only) ──
  append(e: Omit<TimelineEntry, 'id'>): TimelineEntry {
    const r = this.q('INSERT INTO mb_timeline(slug, told_at, data) VALUES(?, ?, ?)').run(e.slug, e.toldAt, JSON.stringify(e));
    return { ...e, id: Number(r.lastInsertRowid) };
  }
  timeline(slugs: string | string[]): TimelineEntry[] {
    const list = Array.isArray(slugs) ? slugs : [slugs];
    if (!list.length) return [];
    const rows = this.q(`SELECT id, data FROM mb_timeline WHERE slug IN (${list.map(() => '?').join(',')}) ORDER BY id`).all(...list) as { id: number; data: string }[];
    return rows.map(r => ({ ...(JSON.parse(r.data) as Omit<TimelineEntry, 'id'>), id: r.id }));
  }
  allEntries(): TimelineEntry[] {
    return (this.q('SELECT id, data FROM mb_timeline ORDER BY id').all() as { id: number; data: string }[]).map(r => ({ ...(JSON.parse(r.data) as Omit<TimelineEntry, 'id'>), id: r.id }));
  }
  /** idempotency: has this source already produced an entry on this page? */
  hasEvidence(slug: string, sourceRef: string, summary: string): boolean {
    return this.timeline(slug).some(e => e.source.ref === sourceRef && e.summary === summary);
  }

  // ── links ──
  link(l: BrainLink): boolean {
    const r = this.q('INSERT OR IGNORE INTO mb_links(from_slug, to_slug, type, data) VALUES(?, ?, ?, ?)').run(l.from, l.to, l.type, JSON.stringify(l));
    return r.changes > 0;
  }
  linksFrom(slug: string): BrainLink[] {
    return (this.q('SELECT data FROM mb_links WHERE from_slug = ? ORDER BY id').all(slug) as { data: string }[]).map(r => JSON.parse(r.data) as BrainLink);
  }
  linksTo(slug: string): BrainLink[] {
    return (this.q('SELECT data FROM mb_links WHERE to_slug = ? ORDER BY id').all(slug) as { data: string }[]).map(r => JSON.parse(r.data) as BrainLink);
  }
  allLinks(): BrainLink[] {
    return (this.q('SELECT data FROM mb_links ORDER BY id').all() as { data: string }[]).map(r => JSON.parse(r.data) as BrainLink);
  }

  /** Empty the brain; entry ids restart at 1 so a rebuild from the same record is identical, citations included. */
  wipe(): void {
    this.db.exec(`DELETE FROM mb_pages; DELETE FROM mb_timeline; DELETE FROM mb_links; DELETE FROM sqlite_sequence WHERE name IN ('mb_timeline', 'mb_links');`);
  }

  counts(): { pages: number; entries: number; links: number } {
    const c = (t: string) => (this.q(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
    return { pages: c('mb_pages'), entries: c('mb_timeline'), links: c('mb_links') };
  }
}
