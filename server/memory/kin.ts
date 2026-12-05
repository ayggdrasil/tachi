// The family's view of the memory brain (ARCHITECTURE §6), built ONLY from KinRows: what the tachi_family database role
// can read through the family_* views (server/db/schema.ts). Nothing here touches the full brain, so a bug in this code
// cannot show the family her conversation — it is not in its input. For stores without a database (tests) the same rows
// are produced by kinRowsFromStore, the JavaScript twin of the views; a test checks the two agree.
import type { BrainLink, BrainPage, BrainPageRow, BrainPageType, BrainPageView, BrainStats, PageNarrative, TimelineEntry } from '../../shared/memoryBrain';
import type { Locale, Memory } from '../../shared/types';
import type { FamilyPersonFact } from '../brain/contract';
import { compilePage, mergeThreads, type CompileEnv } from './compile';
import { narrativeShown, type NarrativeInput } from './narrative';
import { renderMarkdown } from './render';
import { SELF_SLUG, givenName, knownPeople, relationFromAsker } from './resolve';
import type { BrainStore } from './store';
import { mt, relationOf, type MKey } from './text';

export interface KinRows {
  pages: { slug: string; type: string; title: string; mergedInto?: string; memoryId?: string; narrative?: unknown; createdAt?: string; updatedAt?: string }[];
  evidence: TimelineEntry[];
  links: BrainLink[];
  memories: Memory[];
}

/** The JavaScript twin of the family_* views, for a store without a database. Same rules, same output. */
export function kinRowsFromStore(store: BrainStore, memories: Memory[], shared: (m: Memory) => boolean): KinRows {
  const fam = memories.filter(m => m.status === 'saved' && shared(m));
  const famIds = new Set(fam.map(m => m.id));
  const scopeOk = (scope: string | undefined) => scope === 'household' || (!!scope?.startsWith('memory:') && famIds.has(scope.slice(7)));
  const evidence = store.allEntries().filter(e => scopeOk(e.scope)).sort((a, b) => a.id - b.id);
  const all = store.pages();
  const bySlug = new Map(all.map(p => [p.slug, p]));
  const vis = new Set<string>([...evidence.map(e => e.slug), ...all.filter(p => p.type === 'self' || (p.memoryId && famIds.has(p.memoryId))).map(p => p.slug)]);
  for (let grew = true; grew;) { // merge targets of visible pages (the view's recursive CTE)
    grew = false;
    for (const s of [...vis]) { const t = bySlug.get(s)?.mergedInto; if (t && !vis.has(t)) { vis.add(t); grew = true; } }
  }
  const pages = all.filter(p => vis.has(p.slug)).map(p => ({
    slug: p.slug, type: p.type, title: p.title, ...(p.mergedInto ? { mergedInto: p.mergedInto } : {}), ...(p.memoryId ? { memoryId: p.memoryId } : {}),
    ...(p.narrativeKin ? { narrative: p.narrativeKin } : {}), createdAt: p.createdAt, updatedAt: p.updatedAt,
  }));
  const links = store.allLinks().filter(l => scopeOk(l.scope) && vis.has(l.from) && vis.has(l.to));
  return { pages, evidence, links, memories: fam };
}

type Env = CompileEnv & { visible: (slug: string) => boolean; canon: (slug: string) => BrainPage | undefined };
const NARRATED = new Set(['self', 'person', 'place', 'event', 'memory']);

export class KinBrain {
  private bySlug = new Map<string, BrainPage>();
  private entriesOf = new Map<string, TimelineEntry[]>();
  private mergedFrom = new Map<string, string[]>();
  private memories: Map<string, Memory>;
  private narratives = new Map<string, PageNarrative>();
  private envCache?: Env;

  constructor(private rows: KinRows, private o: { locale: Locale; seniorName: string; seniorAge?: number; now: () => Date }) {
    this.memories = new Map(rows.memories.map(m => [m.id, m]));
    for (const e of rows.evidence) { const l = this.entriesOf.get(e.slug) ?? []; l.push(e); this.entriesOf.set(e.slug, l); }
    for (const r of rows.pages) {
      this.bySlug.set(r.slug, {
        slug: r.slug, type: r.type as BrainPageType, title: r.title, aliases: [], summary: '', compiled: [], threads: [],
        ...(r.mergedInto ? { mergedInto: r.mergedInto } : {}), ...(r.memoryId ? { memoryId: r.memoryId } : {}),
        createdAt: r.createdAt ?? '', updatedAt: r.updatedAt ?? '', compiledAt: '', lastEvidenceAt: '', entryCount: 0,
      });
      if (r.narrative) this.narratives.set(r.slug, r.narrative as PageNarrative);
    }
    for (const p of this.bySlug.values()) if (p.mergedInto) { const c = this.canon(p.slug); if (c && c.slug !== p.slug) this.mergedFrom.set(c.slug, [...(this.mergedFrom.get(c.slug) ?? []), p.slug]); }
    // "updated" means the newest thing the family can see: the page row's own time also moves when her conversation
    // recompiles it, and that must not reach them (a timestamp is a signal too — on screen, in an export, in a sync)
    for (const p of this.bySlug.values()) {
      if (p.mergedInto) continue;
      p.updatedAt = this.entries(p.slug).reduce((t, e) => (e.toldAt > t ? e.toldAt : t), '') || p.createdAt;
    }
    // a family member's relation comes from family facts or the shared memories she is in — never from her conversation
    for (const p of this.bySlug.values()) {
      if (p.type !== 'person' || p.mergedInto) continue;
      const claim = this.entries(p.slug).filter(e => e.claim?.key === 'relation').at(-1)?.claim?.value;
      const inMemory = rows.memories.flatMap(m => m.people).find(x => x.name === p.title && x.relation)?.relation;
      const rel = claim ?? inMemory;
      if (rel) p.relation = relationOf(rel) ?? rel;
      p.lastEvidenceAt = this.entries(p.slug).at(-1)?.toldAt ?? '';
    }
  }

  private canon(slug: string): BrainPage | undefined {
    let p = this.bySlug.get(slug);
    for (let i = 0; p?.mergedInto && i < 8; i++) p = this.bySlug.get(p.mergedInto);
    return p;
  }
  private entries(slug: string): TimelineEntry[] {
    const c = this.canon(slug);
    if (!c) return [];
    return [c.slug, ...(this.mergedFrom.get(c.slug) ?? [])].flatMap(s => this.entriesOf.get(s) ?? []).sort((a, b) => a.id - b.id);
  }

  env(): Env {
    if (this.envCache) return this.envCache;
    const visible = (slug: string) => {
      const p = this.canon(slug);
      if (!p) return false;
      return p.type === 'memory' ? !!(p.memoryId && this.memories.has(p.memoryId)) : p.type === 'self' ? true : p.type === 'source' ? false : this.entries(p.slug).length > 0;
    };
    const out = new Map<string, BrainLink[]>();
    const inn = new Map<string, BrainLink[]>();
    const seen = new Set<string>();
    for (const l of this.rows.links) {
      const a = this.canon(l.from)?.slug;
      const b = this.canon(l.to)?.slug;
      if (!a || !b || (a === b && l.type !== 'supersedes')) continue;
      const k = `${a}|${b}|${l.type}`;
      if (seen.has(k) || !visible(a) || !visible(b)) continue;
      seen.add(k);
      const n = { ...l, from: a, to: l.type === 'supersedes' ? l.to : b };
      out.set(a, [...(out.get(a) ?? []), n]);
      if (l.type !== 'supersedes') inn.set(b, [...(inn.get(b) ?? []), n]);
    }
    const live = [...this.bySlug.values()].filter(p => !p.mergedInto);
    this.envCache = {
      locale: this.o.locale, seniorName: this.o.seniorName, seniorAge: this.o.seniorAge,
      canon: s => this.canon(s), visible,
      page: s => (visible(s) ? this.canon(s) : undefined),
      memory: id => this.memories.get(id),
      entries: s => this.entries(s),
      linksOut: s => out.get(this.canon(s)?.slug ?? s) ?? [],
      linksIn: s => inn.get(this.canon(s)?.slug ?? s) ?? [],
      pages: () => live.filter(p => visible(p.slug)),
      openThreads: () => [],
    };
    return this.envCache;
  }

  private compiled(p: BrainPage): BrainPage {
    const env = this.env();
    const c = compilePage(p, env);
    return { ...p, summary: c.summary, compiled: c.compiled, threads: mergeThreads([], c.threads, this.o.now().toISOString()), entryCount: env.entries(p.slug).length };
  }

  view(slug: string): BrainPageView | null {
    const env = this.env();
    const base = env.page(slug);
    if (!base) return null;
    const timeline = env.entries(base.slug);
    const told = narrativeShown(this.narratives.get(base.slug), timeline);
    const page = { ...this.compiled(base), ...(told ? { narrative: told } : {}) };
    const titled = (l: BrainLink, other: string) => ({ ...l, title: env.canon(other)?.title ?? other });
    const links = { out: env.linksOut(page.slug).map(l => titled(l, l.to)), in: env.linksIn(page.slug).map(l => titled(l, l.from)) };
    return { page, timeline, links, markdown: renderMarkdown(page, timeline, links, { locale: this.o.locale }), projected: true };
  }

  stats(): BrainStats {
    const env = this.env();
    const pages = env.pages();
    const counts = { self: 0, person: 0, place: 0, era: 0, event: 0, memory: 0, topic: 0, source: 0 } as BrainStats['pages'];
    for (const p of pages) counts[p.type]++;
    return { pages: counts, entries: pages.reduce((n, p) => n + env.entries(p.slug).length, 0), links: pages.reduce((n, p) => n + env.linksOut(p.slug).length, 0), openThreads: 0 };
  }

  index(): { rows: BrainPageRow[]; stats: BrainStats } {
    const env = this.env();
    const rows = env.pages().map(p => {
      const c = this.compiled(p);
      return { slug: p.slug, type: p.type, title: p.title, summary: c.summary, entryCount: c.entryCount, threads: 0, updatedAt: p.updatedAt, relation: p.relation };
    });
    return { rows, stats: this.stats() };
  }

  visibleSlugs(slugs: string[]): string[] {
    const env = this.env();
    return [...new Set(slugs.filter(s => env.visible(s)).map(s => env.canon(s)!.slug))];
  }

  /** People a family member's question is about, by names that are family facts (title, given name, a unique relation). */
  peopleFor(text: string, askerRelation?: string): FamilyPersonFact[] {
    const env = this.env();
    const people = env.pages().filter(p => p.type === 'person');
    const known = knownPeople(people, this.o.locale);
    const low = text.toLowerCase();
    const found = new Map<string, BrainPage>();
    for (const p of people) {
      const k = known.find(x => x.name === p.title);
      const names = [p.title, givenName(p.title, this.o.locale), ...(k?.aliases ?? [])].filter((x): x is string => !!x && x.length >= 2);
      if (names.some(n => low.includes(n.toLowerCase()))) found.set(p.slug, p);
    }
    const rel = relationFromAsker(text, askerRelation);
    if (rel) { const same = people.filter(p => p.relation === rel); if (same.length === 1) found.set(same[0].slug, same[0]); }
    const L = this.o.locale;
    return [...found.values()].slice(0, 2).map(p => {
      const c = compilePage(p, env);
      const sec = (h: MKey) => c.compiled.find(s => s.heading === mt(L, h))?.lines.map(l => l.text) ?? [];
      return { name: p.title, relation: p.relation, summary: c.summary, memories: sec('h.memories').slice(0, 4), facts: sec('h.facts').slice(0, 4) };
    });
  }

  narrativeInput(slug: string): NarrativeInput | undefined {
    const env = this.env();
    const page = env.page(slug);
    if (!page || !NARRATED.has(page.type)) return undefined;
    const entries = env.entries(page.slug);
    if (entries.length < 2) return undefined;
    return { page: { slug: page.slug, type: page.type, title: page.title, relation: page.relation }, entries, level: 'kin', seniorName: this.o.seniorName };
  }

  narrativeDue(slugs: string[]): string[] {
    const out = new Set<string>();
    for (const s of slugs) {
      const i = this.narrativeInput(s);
      if (!i) continue;
      const have = this.narratives.get(i.page.slug);
      if (!have || have.basedOn < i.entries.at(-1)!.id) out.add(i.page.slug);
    }
    return [...out];
  }
}

export const SELF = SELF_SLUG;
