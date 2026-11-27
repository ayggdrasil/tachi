// Tachi Memory Brain: the senior's life, structured the GBrain way, and the agent loop that keeps it.
//
//   every message she sends ─► signal detector ─► brain-first resolution ─► timeline entries (append-only)
//   every memory she saves ─┘                                            └► compiled truth rewritten, threads updated
//   the agent asks first ─► context(): her page + the pages this message touches + one gentle open question
//   nightly ─► dream(): merge duplicates, add missing cross-references, recurring topics, recompile, report page
//
// Privacy: the full brain is for her and the Director. Family get a PROJECTION: pages compiled only from evidence they
// may see (memories she shared, family facts). Conversation evidence never reaches family. Health never enters at all.
import type Database from 'better-sqlite3';
import type {
  BrainLink, BrainLinkType, BrainPage, BrainPageRow, BrainPageType, BrainPageView, BrainStats, DreamReport, EvidenceSource,
  LifeTime, OpenThread, TimelineEntry,
} from '../../shared/memoryBrain';
import type { ID, Locale, Memory, User } from '../../shared/types';
import { BrainStore } from './store';
import { detectSignals, type EntityMention, type Signal } from './signals';
import {
  SELF_SLUG, givenName, isRelationWord, knownPeople, memorySlug, placeKey, relationFromAsker, relationWordIn, resolvePerson, slugOf, worthAPage,
} from './resolve';
import type { FamilyPersonFact } from '../brain/contract';
import { compilePage, mergeThreads, shownValue, type CompileEnv } from './compile';
import { renderMarkdown } from './render';
import { mt, relationOf, type MKey } from './text';

export type ViewerLevel = 'all' | 'kin' | 'none';

/** What the brain needs from the app (the orchestrator implements it; tests pass a fake). */
export interface BrainHost {
  locale(): Locale;
  now(): Date;
  senior(): User;
  users(): User[];
  memories(): Memory[];
  memory(id: string): Memory | undefined;
  viewerLevel(viewerId: ID): ViewerLevel;
  /** kin viewers: is this saved memory shared with the family right now? */
  sharedWithFamily(m: Memory): boolean;
  /** her address book: names the detector should recognise before anyone has a page */
  contacts?(): { name: string; relation?: string }[];
  /** her past messages in the Tachi room, oldest first (replayed on rebuild) */
  seniorMessages(): { id: string; text: string; createdAt: string }[];
  /** pages whose content changed (mirror + live explorer) */
  onChange?(slugs: string[], why: string): void;
}

export interface MemoryPatch { memoryId: string; patch: Partial<Pick<Memory, 'year' | 'era' | 'season' | 'place'>>; kind: 'correction' | 'answer' }
export interface IngestResult { signal: Signal['kind']; touched: string[]; patch?: MemoryPatch; resolved?: string }
export interface BrainContext { lines: string[]; terms: string[]; thread?: OpenThread }

const FOCUS_MS = 20 * 60_000;
const THREAD_GAP_MS = 6 * 3600_000;    // at most one gentle question every 6 hours
const REASK_MS = 3 * 86400_000;        // the same question not again within 3 days
const STALE_THREAD_MS = 30 * 86400_000;
/** which gap is most worth one gentle question: a contradiction first, an untold story last */
const THREAD_PRIORITY: OpenThread['kind'][] = ['contradiction', 'missing_when', 'missing_where', 'missing_relation', 'missing_who', 'untold'];
const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const eraLabel = (y: number, l: Locale) => (l === 'ko' ? `${Math.floor(y / 10) * 10}년대` : `${Math.floor(y / 10) * 10}s`);

type Env = CompileEnv & { visible: (slug: string) => boolean; canon: (slug: string) => BrainPage | undefined };

export class MemoryBrain {
  readonly store: BrainStore;
  private focus?: { slug: string; at: number; threadId?: string };
  private lastThreadAt = 0;

  constructor(db: Database.Database, private host: BrainHost) { this.store = new BrainStore(db); }

  private get L(): Locale { return this.host.locale(); }
  private nowIso(): string { return this.host.now().toISOString(); }
  private nowMs(): number { return this.host.now().getTime(); }

  // ── page plumbing ─────────────────────────────────────────────────────────

  /** Pages that have not been merged away. */
  livePages(): BrainPage[] { return this.store.pages().filter(p => !p.mergedInto); }

  /** Follow merge redirects to the page that holds the truth now. */
  canonical(slug: string): BrainPage | undefined {
    let p = this.store.page(slug);
    for (let i = 0; p?.mergedInto && i < 8; i++) p = this.store.page(p.mergedInto);
    return p;
  }

  private ensure(type: BrainPageType, key: string, title: string, at: string, extra: Partial<BrainPage> = {}): BrainPage {
    const slug = type === 'self' ? SELF_SLUG : slugOf(type, key);
    const have = this.canonical(slug);
    if (have) {
      // a fuller name for the same place/event ('해운대' → '부산 해운대') replaces the short one she said in passing
      if (type !== 'person' && title !== have.title && title.includes(have.title)) { have.title = title; this.store.putPage(have); }
      return have;
    }
    return this.store.putPage({
      slug, type, title, aliases: [], summary: '', compiled: [], threads: [], createdAt: at, updatedAt: at, compiledAt: '',
      lastEvidenceAt: at, entryCount: 0, ...extra,
    });
  }

  private ensureSelf(at: string): BrainPage {
    const s = this.host.senior();
    const p = this.ensure('self', 'me', s.name, at);
    if (p.title !== s.name) { p.title = s.name; this.store.putPage(p); }
    return p;
  }

  /** Append evidence (idempotent per source + summary, so replays and re-saves add nothing). */
  private entry(slug: string, e: Omit<TimelineEntry, 'id' | 'slug'>): TimelineEntry | undefined {
    const page = this.canonical(slug);
    if (!page) return undefined;
    if (this.store.timeline([page.slug, ...this.mergedFrom(page.slug)]).some(x => x.source.ref === e.source.ref && x.summary === e.summary)) return undefined;
    const added = this.store.append({ ...e, slug: page.slug });
    if (e.toldAt > page.lastEvidenceAt) { page.lastEvidenceAt = e.toldAt; this.store.putPage(page); }
    return added;
  }

  private link(from: string, to: string, type: BrainLinkType, context: string, source: string, at: string): boolean {
    const a = this.canonical(from)?.slug ?? from;
    const b = this.canonical(to)?.slug ?? to;
    if (a === b) return false;
    return this.store.link({ from: a, to: b, type, context, source, at });
  }

  private mergedFrom(slug: string): string[] {
    return this.store.pages().filter(p => p.mergedInto && this.canonical(p.slug)?.slug === slug).map(p => p.slug);
  }

  /** Fold one page into another (GBrain: the old slug redirects, a supersedes link records it, the timeline keeps both). */
  private mergeInto(fromSlug: string, intoSlug: string, reason: string, at: string): boolean {
    const from = this.store.page(fromSlug);
    const into = this.canonical(intoSlug);
    if (!from || !into || from.slug === into.slug || from.mergedInto) return false;
    from.mergedInto = into.slug;
    from.updatedAt = at;
    this.store.putPage(from);
    const aliases = new Set([...into.aliases, ...from.aliases, from.title]);
    aliases.delete(into.title);
    into.aliases = [...aliases];
    into.relation ??= from.relation;
    this.store.putPage(into);
    this.store.link({ from: into.slug, to: from.slug, type: 'supersedes', context: reason, source: 'maintenance', at });
    this.entry(into.slug, { toldAt: at, source: { kind: 'maintenance', ref: `merge:${from.slug}`, by: 'tachi' }, summary: mt(this.L, 'tl.merged', { from: from.title, reason }) });
    return true;
  }

  private personPage(name: string, relation: string | undefined, at: string): BrainPage | undefined {
    if (!name.trim()) return undefined;
    const L = this.L;
    const rel = relation ? relationOf(relation) ?? relation : undefined;
    const res = resolvePerson({ name, relation: rel, surface: name }, this.livePages(), L);
    let pg = res.page;
    if (!pg) {
      pg = this.ensure('person', name, name, at, { relation: rel });
      if (res.upgrade) this.mergeInto(res.upgrade.slug, pg.slug, mt(L, 'merge.relation', { rel: rel ?? res.upgrade.relation ?? '' }), at);
      pg = this.canonical(pg.slug)!;
    }
    if (rel && !pg.relation) { pg.relation = rel; this.store.putPage(pg); }
    if (pg.relation) this.link(pg.slug, SELF_SLUG, 'family_of', pg.relation, 'relation', at);
    return pg;
  }

  /** Brain pages first, then her contacts (with given names), as the detector's known people. */
  private known() {
    const live = this.livePages();
    const k = knownPeople(live, this.L);
    for (const c of this.host.contacts?.() ?? []) {
      if (!c.name || k.some(x => x.name === c.name || x.aliases.includes(c.name))) continue;
      const g = givenName(c.name, this.L);
      k.push({ name: c.name, relation: c.relation, aliases: g ? [g] : [] });
    }
    return k;
  }

  private seniorAge(): number | undefined {
    const persona = this.host.senior().persona ?? '';
    const m = /(\d{2,3})\s*세/.exec(persona) ?? /^(\d{2,3})\b/.exec(persona.trim()) ?? /(\d{2,3}) years old/.exec(persona);
    return m ? Number(m[1]) : undefined;
  }
  private birthYear(): number | undefined { const a = this.seniorAge(); return a ? this.host.now().getFullYear() - a : undefined; }

  // ── ingest ────────────────────────────────────────────────────────────────

  /** A saved memory: its page, and every person, place, era and event page it touches (with links both ways). */
  ingestMemory(m: Memory, o: { at?: string; replay?: boolean } = {}): string[] {
    if (m.status !== 'saved') return [];
    const L = this.L;
    const at = o.at ?? this.nowIso();
    const src: EvidenceSource = { kind: 'memory', ref: m.id, by: m.ownerId };
    const self = this.ensureSelf(at);
    const mp = this.ensure('memory', m.id, m.title, at, { memoryId: m.id });
    if (mp.title !== m.title) { mp.title = m.title; this.store.putPage(mp); }
    const when: LifeTime = { year: m.year, era: m.era, season: m.season };
    const touched = new Set([mp.slug, self.slug]);
    const base = { toldAt: at, source: src, memoryId: m.id, when };
    this.entry(mp.slug, { ...base, summary: mt(L, 'tl.memory', { summary: m.summary || m.title }), quote: m.story ? clip(m.story, 160) : undefined });
    if (m.year) this.entry(mp.slug, { ...base, summary: mt(L, 'tl.claim', { key: mt(L, 'k.year'), value: shownValue(L, 'year', String(m.year)) }), claim: { key: 'year', value: String(m.year) } });
    if (m.place) this.entry(mp.slug, { ...base, summary: mt(L, 'tl.claim', { key: mt(L, 'k.place'), value: m.place }), claim: { key: 'place', value: m.place } });
    this.entry(self.slug, { ...base, summary: mt(L, 'tl.memory', { summary: m.title }) });
    for (const person of m.people) {
      const pg = this.personPage(person.name, person.relation, at);
      if (!pg) continue;
      this.entry(pg.slug, { ...base, summary: mt(L, 'tl.appears', { title: m.title }) });
      this.link(pg.slug, mp.slug, 'appears_in', person.relation ?? '', m.id, at);
      touched.add(pg.slug);
    }
    if (m.place) {
      const pl = this.ensure('place', placeKey(m.place, m.placeId), m.place, at);
      this.entry(pl.slug, { ...base, summary: mt(L, 'tl.place', { title: m.title }) });
      this.link(mp.slug, pl.slug, 'took_place_at', m.place, m.id, at);
      touched.add(pl.slug);
    }
    const era = m.era ?? (m.year ? eraLabel(m.year, L) : undefined);
    if (era) {
      const ep = this.ensure('era', era, era, at);
      this.entry(ep.slug, { ...base, summary: mt(L, 'tl.era', { title: m.title }) });
      this.link(mp.slug, ep.slug, 'in_era', String(m.year ?? era), m.id, at);
      touched.add(ep.slug);
    }
    if (m.event) {
      const ev = this.ensure('event', m.event, m.event, at);
      this.entry(ev.slug, { ...base, summary: mt(L, 'tl.event', { title: m.title }) });
      this.link(mp.slug, ev.slug, 'about', m.event, m.id, at);
      touched.add(ev.slug);
    }
    for (const t of m.tags) { // tags that already have a topic page (the dream cycle made it) pick up the new memory
      const tp = this.canonical(slugOf('topic', t));
      if (!tp) continue;
      this.entry(tp.slug, { ...base, summary: mt(L, 'tl.topic', { title: m.title }) });
      this.link(mp.slug, tp.slug, 'mentions', t, m.id, at);
      touched.add(tp.slug);
    }
    this.focus = { slug: mp.slug, at: this.nowMs() };
    if (!o.replay) this.commit([...touched], 'memory');
    return [...touched];
  }

  /**
   * One message from her. Deterministic and fast (runs before Tachi replies, so the reply already knows).
   * Returns a patch when she corrected the memory in focus or answered Tachi's question about it; the caller applies it.
   */
  ingestMessage(i: { text: string; msgId: string; userId: ID; at?: string; replay?: boolean; /** she is telling a NEW story (interview / draft open): nothing here is about a saved memory */ newStory?: boolean }): IngestResult {
    const none: IngestResult = { signal: 'none', touched: [] };
    if (i.userId !== this.host.senior().id || !i.text?.trim()) return none;
    const L = this.L;
    const at = i.at ?? this.nowIso();
    const sig = detectSignals(i.text, { locale: L, known: this.known(), birthYear: this.birthYear(), nowYear: this.host.now().getFullYear() });
    if (sig.kind === 'none') return none;
    this.ensureSelf(at);
    const src: EvidenceSource = { kind: 'chat', ref: i.msgId, by: i.userId };
    const chatRef = `chat:${i.msgId}`; // links learned in conversation are marked, so a family projection can leave them out
    const quote = clip(sig.quote || i.text, 140);
    const touched = new Set<string>();
    let patch: MemoryPatch | undefined;
    let resolved: string | undefined;

    // 1) her correction, or her answer to the question Tachi asked → the page in focus
    const focus = !i.newStory && this.focus && this.nowMs() - this.focus.at < FOCUS_MS ? this.focus : undefined;
    const target = focus ? this.canonical(focus.slug) : undefined;
    const asked = focus?.threadId ? target?.threads.find(t => t.id === focus.threadId) : undefined;
    if (target?.type === 'memory' && target.memoryId) {
      const answersWhen = asked && (asked.kind === 'missing_when' || asked.id.endsWith(':year'));
      const year = sig.correction?.value ? Number(sig.correction.value) : answersWhen ? sig.when?.year : undefined;
      const place = asked && (asked.kind === 'missing_where' || asked.id.endsWith(':place')) ? sig.mentions.find(x => x.type === 'place')?.name : undefined;
      const kind: MemoryPatch['kind'] = sig.kind === 'correction' ? 'correction' : 'answer';
      if (year) {
        this.entry(target.slug, {
          toldAt: at, source: src, quote, corrects: true, claim: { key: 'year', value: String(year) }, when: { year, era: eraLabel(year, L), season: sig.when?.season },
          summary: kind === 'correction' ? mt(L, 'tl.correction', { key: mt(L, 'k.year'), value: shownValue(L, 'year', String(year)) }) : mt(L, 'tl.answer', { value: shownValue(L, 'year', String(year)) }),
        });
        patch = { memoryId: target.memoryId, kind, patch: { year, era: eraLabel(year, L), ...(sig.when?.season ? { season: sig.when.season } : {}) } };
      } else if (place) {
        this.entry(target.slug, { toldAt: at, source: src, quote, corrects: true, claim: { key: 'place', value: place }, summary: mt(L, 'tl.answer', { value: place }) });
        patch = { memoryId: target.memoryId, kind, patch: { place } };
      }
      if (patch) { touched.add(target.slug); resolved = asked?.id; }
    } else if (target?.type === 'person' && asked?.kind === 'missing_relation') {
      const rel = relationWordIn(i.text);
      if (rel) {
        target.relation = rel;
        this.store.putPage(target);
        this.entry(target.slug, { toldAt: at, source: src, quote, corrects: true, claim: { key: 'relation', value: rel }, summary: mt(L, 'tl.answer', { value: rel }) });
        this.link(target.slug, SELF_SLUG, 'family_of', rel, chatRef, at);
        touched.add(target.slug);
        resolved = asked.id;
      }
    }
    if (resolved && this.focus) this.focus.threadId = undefined;

    // 2) brain-first: every person, place, era, event she mentioned → its page (created only when worth one)
    const hits: { m: EntityMention; slug: string }[] = [];
    for (const m of sig.mentions) {
      let pg: BrainPage | undefined;
      if (m.type === 'person') {
        const res = resolvePerson(m, this.livePages(), L);
        pg = res.page;
        if (!pg && worthAPage(m)) {
          const rel = m.relation ? relationOf(m.relation) ?? m.relation : undefined;
          pg = this.ensure('person', m.name, m.name, at, { relation: rel });
          if (rel) this.link(pg.slug, SELF_SLUG, 'family_of', rel, chatRef, at);
          if (res.upgrade) this.mergeInto(res.upgrade.slug, pg.slug, mt(L, 'merge.relation', { rel: res.upgrade.relation ?? '' }), at);
          pg = this.canonical(pg.slug);
        }
        // remember what she calls them ('영감', '그이') — the explorer shows it and the resolver uses it
        if (pg && m.surface !== pg.title && !pg.aliases.includes(m.surface) && m.surface.length >= 2 && !/^[a-z]+$/.test(m.surface)) { pg.aliases.push(m.surface); this.store.putPage(pg); }
      } else if (m.type === 'place') pg = this.ensure('place', placeKey(m.name), m.name, at);
      else if (m.type === 'era') pg = this.ensure('era', m.name, m.name, at);
      else if (m.type === 'event') pg = this.ensure('event', m.name, m.name, at);
      if (pg) hits.push({ m, slug: pg.slug });
    }

    // co-mentions become links (GBrain: every mention is a back-link): who was there, what happened when
    for (const h of hits) {
      if (h.m.type === 'person') for (const o of hits) if (o.m.type === 'place' || o.m.type === 'event') this.link(h.slug, o.slug, 'mentions', mt(L, 'src.chat'), chatRef, at);
      if (h.m.type === 'place' || h.m.type === 'event') for (const o of hits) if (o.m.type === 'era') this.link(h.slug, o.slug, 'in_era', o.m.name, chatRef, at);
    }

    // 3) is she retelling a saved memory? (the one place/event page points at, or the one in focus)
    const mem = i.newStory ? undefined : this.matchMemory(hits, sig, focus?.slug);

    // 4) evidence
    const chat = { toldAt: at, source: src, quote, when: sig.when };
    for (const h of hits) { this.entry(h.slug, { ...chat, summary: mt(L, 'tl.chat', { quote: clip(quote, 60) }) }); touched.add(h.slug); }
    if (mem) {
      this.entry(mem.slug, { ...chat, summary: mt(L, 'tl.chat', { quote: clip(quote, 60) }) });
      touched.add(mem.slug);
      const m = mem.memoryId ? this.host.memory(mem.memoryId) : undefined;
      const y = sig.when?.year;
      if (!patch && m && y && m.year && y !== m.year) // a different year in passing: recorded, and asked about later (contradiction thread)
        this.entry(mem.slug, { ...chat, claim: { key: 'year', value: String(y) }, summary: mt(L, 'tl.claim', { key: mt(L, 'k.year'), value: shownValue(L, 'year', String(y)) }) });
    }
    for (const c of sig.claims) {
      const slug = c.subject === 'self' ? SELF_SLUG : hits.find(h => h.m === c.subject)?.slug;
      if (!slug) continue;
      this.entry(slug, { toldAt: at, source: src, quote, claim: { key: c.key, value: c.value }, summary: mt(L, 'tl.claim', { key: mt(L, `k.${c.key}` as MKey), value: shownValue(L, c.key, c.value) }) });
      touched.add(slug);
      const valuePlace = c.key === 'hometown' || c.key === 'lives' ? hits.find(h => h.m.type === 'place' && c.value.includes(h.m.name)) : undefined;
      if (valuePlace) this.link(slug, valuePlace.slug, 'mentions', mt(L, `k.${c.key}` as MKey), chatRef, at);
      if (c.key === 'likes') {
        const tp = this.ensure('topic', c.value, c.value, at);
        this.entry(tp.slug, { ...chat, summary: mt(L, 'tl.chat', { quote: clip(quote, 60) }) });
        this.link(slug, tp.slug, 'mentions', mt(L, 'k.likes'), chatRef, at);
        touched.add(tp.slug);
      }
    }
    if (sig.kind === 'episode') { this.entry(SELF_SLUG, { ...chat, summary: mt(L, 'tl.chat', { quote: clip(quote, 60) }) }); touched.add(SELF_SLUG); }
    if (mem) this.focus = { slug: mem.slug, at: this.nowMs() };
    if (!i.replay && touched.size) this.commit([...touched], 'chat');
    return { signal: sig.kind, touched: [...touched], patch, resolved };
  }

  /**
   * Is she retelling a saved memory? A place she names decides it (and a place no memory has means a different story);
   * a shared event alone ('가족여행') counts only with the same year; with neither, the memory in focus.
   */
  private matchMemory(hits: { m: EntityMention; slug: string }[], sig: Signal, focusSlug?: string): BrainPage | undefined {
    const links = this.store.allLinks();
    const memoriesAt = (type: BrainLinkType, anchors: string[]) => [...new Set(links
      .filter(l => l.type === type && anchors.includes(this.canonical(l.to)?.slug ?? l.to)).map(l => l.from))]
      .map(s => this.canonical(s)).filter((p): p is BrainPage => !!p && p.type === 'memory');
    const yearOf = (p: BrainPage) => (p.memoryId ? this.host.memory(p.memoryId)?.year : undefined);
    const year = sig.when?.year;
    const places = hits.filter(h => h.m.type === 'place').map(h => h.slug);
    const events = hits.filter(h => h.m.type === 'event').map(h => h.slug);
    if (places.length) {
      const c = memoriesAt('took_place_at', places);
      if (c.length === 1) return c[0]; // same place, maybe another year: recorded and asked about (contradiction)
      const same = year ? c.filter(p => yearOf(p) === year) : [];
      return same.length === 1 ? same[0] : undefined;
    }
    if (events.length) {
      const same = year ? memoriesAt('about', events).filter(p => yearOf(p) === year) : [];
      return same.length === 1 ? same[0] : undefined;
    }
    if (sig.kind === 'episode' && focusSlug) {
      const f = this.canonical(focusSlug);
      if (f?.type === 'memory') return f;
    }
    return undefined;
  }

  /** A new story is starting (a photo, a new interview): "그게…" no longer points at the last memory. */
  clearFocus(): void { this.focus = undefined; }

  /** The agent just brought this memory up (recall, photo talk): her next "그게…" is about it. */
  setFocus(memoryId: string): void { const p = this.canonical(memorySlug(memoryId)); if (p) this.focus = { slug: p.slug, at: this.nowMs() }; }

  // ── compile ───────────────────────────────────────────────────────────────

  private env(level: 'all' | 'kin'): Env {
    const all = this.store.pages();
    const bySlug = new Map(all.map(p => [p.slug, p]));
    const canon = (slug: string): BrainPage | undefined => {
      let p = bySlug.get(slug);
      for (let i = 0; p?.mergedInto && i < 8; i++) p = bySlug.get(p.mergedInto);
      return p;
    };
    const mergedFrom = new Map<string, string[]>();
    for (const p of all) if (p.mergedInto) { const c = canon(p.slug); if (c) mergedFrom.set(c.slug, [...(mergedFrom.get(c.slug) ?? []), p.slug]); }
    const memOk = (id: string) => {
      const m = this.host.memory(id);
      if (!m || m.status !== 'saved') return undefined;
      return level === 'kin' && !this.host.sharedWithFamily(m) ? undefined : m;
    };
    const entryOk = (e: TimelineEntry) => (e.memoryId ? !!memOk(e.memoryId) : level === 'all' || e.source.kind === 'seed' || e.source.kind === 'family');
    const entryCache = new Map<string, TimelineEntry[]>();
    const entries = (slug: string) => {
      let es = entryCache.get(slug);
      if (!es) { es = this.store.timeline([slug, ...(mergedFrom.get(slug) ?? [])]).filter(entryOk).sort((a, b) => a.id - b.id); entryCache.set(slug, es); }
      return es;
    };
    const visCache = new Map<string, boolean>();
    const visible = (slug: string) => {
      const p = canon(slug);
      if (!p) return false;
      let v = visCache.get(p.slug);
      if (v === undefined) {
        v = p.type === 'memory' ? !!(p.memoryId && memOk(p.memoryId))
          : p.type === 'self' ? true
          : p.type === 'source' ? level === 'all'
          : level === 'all' || entries(p.slug).length > 0;
        visCache.set(p.slug, v);
      }
      return v;
    };
    const out = new Map<string, BrainLink[]>();
    const inn = new Map<string, BrainLink[]>();
    const seen = new Set<string>();
    for (const l of this.store.allLinks()) {
      if (level === 'kin' && (l.source.startsWith('chat:') || (this.host.memory(l.source) && !memOk(l.source)))) continue;
      const a = canon(l.from)?.slug;
      const b = canon(l.to)?.slug;
      if (!a || !b || (a === b && l.type !== 'supersedes')) continue;
      const k = `${a}|${b}|${l.type}`;
      if (seen.has(k) || !visible(a) || !visible(b)) continue;
      seen.add(k);
      const n = { ...l, from: a, to: l.type === 'supersedes' ? l.to : b };
      out.set(a, [...(out.get(a) ?? []), n]);
      if (l.type !== 'supersedes') inn.set(b, [...(inn.get(b) ?? []), n]);
    }
    const live = all.filter(p => !p.mergedInto);
    return {
      locale: this.L, seniorName: this.host.senior().name, seniorAge: this.seniorAge(),
      canon, visible,
      page: slug => (visible(slug) ? canon(slug) : undefined),
      memory: memOk,
      entries,
      linksOut: slug => out.get(canon(slug)?.slug ?? slug) ?? [],
      linksIn: slug => inn.get(canon(slug)?.slug ?? slug) ?? [],
      pages: () => live.filter(p => visible(p.slug)),
      openThreads: () => (level === 'all' ? live.flatMap(p => p.threads) : []),
    };
  }

  /** Rewrite compiled truth for these pages (and her own page, which summarises them all). */
  private recompile(slugs: string[]): string[] {
    const at = this.nowIso();
    const changed: string[] = [];
    const run = (list: BrainPage[]) => {
      const env = this.env('all');
      for (const p of list) {
        const c = compilePage(p, env);
        const threads = mergeThreads(p.threads, c.threads, at);
        const count = env.entries(p.slug).length;
        const before = JSON.stringify([p.summary, p.compiled, p.threads.map(t => t.id), p.entryCount]);
        p.summary = c.summary; p.compiled = c.compiled; p.threads = threads; p.entryCount = count; p.compiledAt = at;
        if (JSON.stringify([p.summary, p.compiled, p.threads.map(t => t.id), p.entryCount]) !== before) { p.updatedAt = at; changed.push(p.slug); }
        this.store.putPage(p);
      }
    };
    const pages = [...new Set(slugs.map(s => this.canonical(s)).filter((p): p is BrainPage => !!p && p.type !== 'self' && p.type !== 'source').map(p => p.slug))]
      .map(s => this.store.page(s)!);
    run(pages);
    const self = this.store.page(SELF_SLUG);
    if (self) run([self]);
    return changed;
  }

  private commit(slugs: string[], why: string): string[] {
    const changed = this.recompile(slugs);
    const all = [...new Set([...changed, ...slugs.map(s => this.canonical(s)?.slug ?? s)])];
    try { this.host.onChange?.(all, why); } catch { /* listeners never break ingest */ }
    return all;
  }

  /** Rebuild the whole brain from the record (saved memories, family, her persona, her messages). Deterministic. */
  rebuild(): BrainStats {
    this.store.wipe();
    this.focus = undefined;
    const L = this.L;
    const memories = this.host.memories().filter(m => m.status === 'saved').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const t0 = [memories[0]?.createdAt, this.nowIso()].filter(Boolean).sort()[0]!;
    const self = this.ensureSelf(t0);
    const senior = this.host.senior();
    // family facts: everyone in the family is a person page with a relation (kin may see these)
    for (const u of this.host.users()) {
      if (u.id === senior.id || u.role !== 'family' || !u.relation) continue;
      const pg = this.personPage(u.name, u.relation, t0);
      if (!pg) continue;
      this.entry(pg.slug, { toldAt: t0, source: { kind: 'seed', ref: `user:${u.id}`, by: 'tachi' }, summary: mt(L, 'tl.family', { rel: u.relation }), claim: { key: 'relation', value: u.relation } });
    }
    // replay the record in the order it happened
    type Ev = { at: string; run: () => void };
    const events: Ev[] = [
      ...memories.map(m => ({ at: m.createdAt, run: () => { this.ingestMemory(m, { at: m.createdAt, replay: true }); } })),
      ...this.host.seniorMessages().map(msg => ({ at: msg.createdAt, run: () => { this.ingestMessage({ text: msg.text, msgId: msg.id, userId: senior.id, at: msg.createdAt, replay: true }); } })),
    ].sort((a, b) => a.at.localeCompare(b.at));
    for (const e of events) e.run();
    // her profile (age, where she lives, who passed away when) as seed evidence, once the people in it have pages
    const persona = senior.persona ?? '';
    for (const sentence of persona.split(/(?<=[.。])\s+/)) {
      const sig = detectSignals(sentence, { locale: L, known: knownPeople(this.livePages(), L), nowYear: this.host.now().getFullYear() });
      for (const c of sig.claims) {
        const subj = c.subject;
        const slug = subj === 'self' ? self.slug
          : (resolvePerson(subj, this.livePages(), L).page ?? (worthAPage(subj) ? this.personPage(subj.name, subj.relation, t0) : undefined))?.slug;
        if (slug) this.entry(slug, { toldAt: t0, source: { kind: 'seed', ref: 'persona', by: 'tachi' }, claim: { key: c.key, value: c.value }, quote: c.quote, summary: mt(L, 'tl.claim', { key: mt(L, `k.${c.key}` as MKey), value: c.value }) });
      }
    }
    const lives = L === 'ko' ? /([가-힣 ]{2,12}?)\s*거주/.exec(persona)?.[1] : /lives in ([A-Z][\w ,]+?)(?:\.|$)/.exec(persona)?.[1];
    if (lives) this.entry(self.slug, { toldAt: t0, source: { kind: 'seed', ref: 'persona', by: 'tachi' }, claim: { key: 'lives', value: lives.trim() }, summary: mt(L, 'tl.claim', { key: mt(L, 'k.lives'), value: lives.trim() }) });
    this.focus = undefined;
    const slugs = this.store.pages().map(p => p.slug);
    this.commit(slugs, 'rebuild');
    return this.stats();
  }

  // ── retrieval (brain-first) ───────────────────────────────────────────────

  /** Pages this text is about: resolved people (aliases, relations, given names) plus places/events/topics named in it. */
  pagesFor(text: string): BrainPage[] {
    const L = this.L;
    const live = this.livePages();
    const out = new Map<string, BrainPage>();
    const sig = detectSignals(text, { locale: L, known: this.known(), birthYear: this.birthYear() });
    for (const m of sig.mentions) {
      const p = m.type === 'person' ? resolvePerson(m, live, L).page
        : m.type === 'place' ? this.canonical(slugOf('place', placeKey(m.name)))
        : this.canonical(slugOf(m.type === 'era' ? 'era' : m.type === 'event' ? 'event' : 'topic', m.name));
      if (p) out.set(p.slug, p);
    }
    const low = text.toLowerCase();
    for (const p of live) {
      if (p.type === 'self' || p.type === 'source' || p.type === 'memory' || out.has(p.slug)) continue;
      const names = [p.title, ...p.aliases, givenName(p.title, L)].filter((x): x is string => !!x && x.length >= 2);
      if (names.some(n => low.includes(n.toLowerCase()))) out.set(p.slug, p);
    }
    return [...out.values()];
  }

  /**
   * People a family member's question is about, as that family member may see them (kin projection): '아빠' from her
   * daughter is her husband. Summary, shared memories and family facts only — never her conversation.
   */
  peopleFor(text: string, o: { askerRelation?: string; level?: 'kin' | 'all' } = {}): FamilyPersonFact[] {
    const env = this.env(o.level ?? 'kin');
    const found = new Map<string, BrainPage>();
    for (const p of this.pagesFor(text)) if (p.type === 'person') found.set(p.slug, p);
    const rel = relationFromAsker(text, o.askerRelation);
    if (rel) {
      const same = this.livePages().filter(p => p.type === 'person' && p.relation === rel);
      if (same.length === 1) found.set(same[0].slug, same[0]);
    }
    const sec = (c: ReturnType<typeof compilePage>, h: MKey) => c.compiled.find(s => s.heading === mt(this.L, h))?.lines.map(l => l.text) ?? [];
    return [...found.values()].filter(p => env.visible(p.slug)).slice(0, 2).map(p => {
      const c = compilePage({ ...p, aliases: [] }, env);
      return { name: p.title, relation: p.relation, summary: c.summary, memories: sec(c, 'h.memories').slice(0, 4), facts: sec(c, 'h.facts').slice(0, 4) };
    });
  }

  /** Real names behind what she said ('영감' → '박영수'), for graph recall. */
  recallTerms(text: string): string[] {
    return [...new Set(this.pagesFor(text).flatMap(p => (p.type === 'person' ? [p.title, ...p.aliases] : [p.title])))];
  }

  /**
   * What the agent should know before answering (GBrain: brain-first lookup): her own page, the pages this message
   * touches, and at most one gentle open question (never the same one twice within 3 days, at most one every 6 hours).
   */
  context(text: string, o: { offerThread?: boolean; max?: number } = {}): BrainContext {
    const L = this.L;
    const self = this.store.page(SELF_SLUG);
    const lines: string[] = [];
    if (self?.summary) lines.push(`[${mt(L, 'ty.self')}] ${self.summary}`);
    const pages = this.pagesFor(text).slice(0, o.max ?? 4);
    for (const p of pages) {
      lines.push(`[${mt(L, `ty.${p.type}` as MKey)}] ${p.summary || p.title}`);
      const facts = p.compiled.filter(s => s.heading !== mt(L, 'h.quotes')).flatMap(s => s.lines.map(l => l.text)).slice(0, 5);
      for (const f of facts) lines.push(`  · ${clip(f, 120)}`);
      const q = p.compiled.find(s => s.heading === mt(L, 'h.quotes'))?.lines[0];
      if (q) lines.push(`  · ${clip(q.text, 120)}`);
    }
    let thread: OpenThread | undefined;
    const nowMs = this.nowMs();
    if (o.offerThread && nowMs - this.lastThreadAt > THREAD_GAP_MS) {
      const fresh = (t: OpenThread) => !t.resolvedAt && (!t.askedAt || nowMs - Date.parse(t.askedAt) > REASK_MS);
      const rank = (t: OpenThread) => THREAD_PRIORITY.indexOf(t.kind);
      const order = (a: OpenThread, b: OpenThread) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt);
      // while she is talking about a memory, only a question about THAT memory (her next "그게…" must still land on it)
      const focused = this.focus && nowMs - this.focus.at < FOCUS_MS ? this.canonical(this.focus.slug) : undefined;
      const near = (focused ? [focused] : pages).flatMap(p => p.threads).filter(fresh).sort(order);
      const any = focused ? [] : this.livePages().flatMap(p => p.threads).filter(fresh).sort(order);
      thread = near[0] ?? any[0];
      if (thread) {
        const pg = this.store.page(thread.slug);
        if (pg) {
          pg.threads = pg.threads.map(t => (t.id === thread!.id ? { ...t, askedAt: this.nowIso() } : t));
          this.store.putPage(pg);
          this.focus = { slug: pg.slug, at: nowMs, threadId: thread.id };
          this.lastThreadAt = nowMs;
          lines.push(mt(L, 'ctx.thread', { q: thread.question }));
        }
      }
    }
    return { lines, terms: [...new Set(pages.flatMap(p => [p.title, ...p.aliases]))], thread };
  }

  // ── views (privacy projection) ────────────────────────────────────────────

  stats(level: 'all' | 'kin' = 'all'): BrainStats {
    const env = this.env(level);
    const pages = env.pages();
    const counts = { self: 0, person: 0, place: 0, era: 0, event: 0, memory: 0, topic: 0, source: 0 } as BrainStats['pages'];
    for (const p of pages) counts[p.type]++;
    const reports = pages.filter(p => p.type === 'source').map(p => p.createdAt).sort();
    const c = this.store.counts();
    return {
      pages: counts,
      entries: level === 'all' ? c.entries : pages.reduce((n, p) => n + env.entries(p.slug).length, 0),
      links: level === 'all' ? c.links : pages.reduce((n, p) => n + env.linksOut(p.slug).length, 0),
      openThreads: level === 'all' ? pages.reduce((n, p) => n + p.threads.length, 0) : 0,
      lastDreamAt: reports.at(-1),
    };
  }

  index(viewerId: ID): { rows: BrainPageRow[]; stats: BrainStats } | null {
    const level = this.host.viewerLevel(viewerId);
    if (level === 'none') return null;
    const env = this.env(level);
    const rows = env.pages().map(p => {
      const c = level === 'all' ? p : { ...p, ...compilePage({ ...p, aliases: [] }, env) };
      return { slug: p.slug, type: p.type, title: p.title, summary: c.summary, entryCount: env.entries(p.slug).length, threads: level === 'all' ? p.threads.length : 0, updatedAt: p.updatedAt, relation: p.relation };
    });
    return { rows, stats: this.stats(level) };
  }

  /** One page as this viewer may see it. Family views are compiled on the fly from family-visible evidence only. */
  view(slug: string, viewerId: ID): BrainPageView | null {
    const level = this.host.viewerLevel(viewerId);
    if (level === 'none') return null;
    const env = this.env(level);
    const base = env.page(slug);
    if (!base) return null;
    let page: BrainPage = base;
    if (level === 'kin') {
      const c = compilePage({ ...base, aliases: [] }, env);
      // what she calls people in private conversation stays private: no aliases in a family view
      page = { ...base, aliases: [], summary: c.summary, compiled: c.compiled, threads: mergeThreads(base.threads, c.threads, this.nowIso()), entryCount: env.entries(base.slug).length };
    }
    const timeline = env.entries(page.slug);
    const titled = (l: BrainLink, other: string) => ({ ...l, title: env.canon(other)?.title ?? other });
    const links = {
      out: env.linksOut(page.slug).map(l => titled(l, l.to)),
      in: env.linksIn(page.slug).map(l => titled(l, l.from)),
    };
    return { page, timeline, links, markdown: renderMarkdown(page, timeline, links, { locale: this.L }), projected: level === 'kin' };
  }

  /** Canonical slugs among these that this audience may see (for live pushes). */
  visibleSlugs(level: 'all' | 'kin', slugs: string[]): string[] {
    const env = this.env(level);
    return [...new Set(slugs.filter(s => env.visible(s)).map(s => env.canon(s)!.slug))];
  }

  /** A page and its neighbours changed for some audience (e.g. a memory was shared): push them, no recompile needed. */
  notifyAround(slug: string, why: string): void {
    const p = this.canonical(slug);
    if (!p) return;
    const near = [p.slug, ...this.store.linksFrom(p.slug).map(l => l.to), ...this.store.linksTo(p.slug).map(l => l.from), SELF_SLUG];
    try { this.host.onChange?.([...new Set(near.map(s => this.canonical(s)?.slug ?? s))], why); } catch { /* ignore */ }
  }

  /**
   * A page for the GBrain mirror: GBrain markdown with links under `linkPrefix`, and its typed outgoing links.
   * A merged page becomes a redirect. The mirror is server-side (only Tachi holds the token); Tachi stays the gatekeeper.
   */
  mirrorPage(slug: string, linkPrefix?: string): { slug: string; content: string; links: { to: string; type: string; context: string }[] } | null {
    const raw = this.store.page(slug);
    if (!raw) return null;
    if (raw.mergedInto) {
      const into = this.canonical(raw.slug);
      if (!into) return null;
      const pre = linkPrefix ? `${linkPrefix.replace(/\/$/, '')}/` : '';
      return {
        slug: raw.slug,
        content: `---\ntitle: ${JSON.stringify(raw.title)}\ntype: "note"\ntachi_kind: "redirect"\n---\n# ${raw.title}\n\n→ [${into.title}](${pre}${into.slug})\n`,
        links: [{ to: into.slug, type: 'redirects_to', context: 'merged' }],
      };
    }
    const env = this.env('all');
    if (!env.visible(raw.slug)) return null;
    const timeline = env.entries(raw.slug);
    const links = { out: env.linksOut(raw.slug), in: env.linksIn(raw.slug) };
    return {
      slug: raw.slug,
      content: renderMarkdown(raw, timeline, links, { locale: this.L, linkPrefix }),
      links: links.out.map(l => ({ to: l.to, type: l.type, context: l.context })),
    };
  }

  // ── dream cycle (maintenance) ─────────────────────────────────────────────

  /**
   * GBrain's nightly maintenance for one life: merge duplicate pages, add cross-references the day missed (a person
   * named in a story but not tagged), turn recurring tags into topic pages, recompile everything, flag orphans and
   * stale questions, and write a report page (sources/maintenance-YYYY-MM-DD).
   */
  dream(o: { at?: string } = {}): DreamReport {
    const L = this.L;
    const at = o.at ?? this.nowIso();
    const nowMs = Date.parse(at);
    const merged: DreamReport['merged'] = [];
    const touched = new Set<string>();
    const tryMerge = (from: BrainPage, into: BrainPage, reason: string) => {
      if (this.mergeInto(from.slug, into.slug, reason, at)) { merged.push({ from: from.slug, into: into.slug, reason }); touched.add(into.slug); }
    };
    // 1) duplicate people: a relation-only page ('남편') and the named page with that relation; a given name and the full name
    for (const p of this.livePages().filter(x => x.type === 'person')) {
      const people = this.livePages().filter(x => x.type === 'person' && x.slug !== p.slug);
      if (isRelationWord(p.title)) {
        const rel = relationOf(p.title) ?? p.relation;
        const named = people.filter(x => !isRelationWord(x.title) && x.relation === rel);
        if (rel && named.length === 1) tryMerge(p, named[0], mt(L, 'merge.relation', { rel }));
        continue;
      }
      const full = people.filter(x => givenName(x.title, L) === p.title || x.aliases.includes(p.title));
      if (full.length === 1) tryMerge(p, full[0], givenName(full[0].title, L) === p.title ? mt(L, 'merge.given') : mt(L, 'merge.alias'));
    }
    // 2) the same place written two ways
    const places = new Map<string, BrainPage>();
    for (const p of this.livePages().filter(x => x.type === 'place')) {
      const key = placeKey(p.title);
      const have = places.get(key);
      if (have && have.slug !== p.slug) tryMerge(p.title.length > have.title.length ? have : p, p.title.length > have.title.length ? p : have, mt(L, 'merge.place'));
      else places.set(key, p);
    }
    // 3) cross-references: someone named in a story but not tagged in it
    let linksAdded = 0;
    const memPages = this.livePages().filter(x => x.type === 'memory' && x.memoryId);
    const people = this.livePages().filter(x => x.type === 'person');
    for (const mp of memPages) {
      const m = this.host.memory(mp.memoryId!);
      if (!m || m.status !== 'saved') continue;
      const tagged = new Set(m.people.map(x => x.name));
      for (const p of people) {
        if (tagged.has(p.title)) continue;
        const names = [p.title, givenName(p.title, L), ...p.aliases].filter((x): x is string => !!x && x.length >= 2 && !isRelationWord(x));
        if (!names.some(n => m.story.includes(n))) continue;
        if (this.link(mp.slug, p.slug, 'mentions', p.title, m.id, at)) {
          linksAdded++;
          this.entry(p.slug, { toldAt: at, source: { kind: 'maintenance', ref: `xref:${m.id}`, by: 'tachi' }, memoryId: m.id, summary: mt(L, 'tl.crossref', { title: m.title }) });
          touched.add(p.slug); touched.add(mp.slug);
        }
      }
    }
    // 4) recurring tags become topic pages
    const tagCount = new Map<string, Memory[]>();
    for (const mp of memPages) {
      const m = this.host.memory(mp.memoryId!);
      if (m?.status === 'saved') for (const t of m.tags) tagCount.set(t, [...(tagCount.get(t) ?? []), m]);
    }
    for (const [tag, ms] of tagCount) {
      if (ms.length < 2 && !this.canonical(slugOf('topic', tag))) continue;
      const tp = this.ensure('topic', tag, tag, at);
      for (const m of ms) {
        if (this.link(memorySlug(m.id), tp.slug, 'mentions', tag, m.id, at)) linksAdded++;
        this.entry(tp.slug, { toldAt: at, source: { kind: 'memory', ref: m.id, by: m.ownerId }, memoryId: m.id, summary: mt(L, 'tl.topic', { title: m.title }) });
      }
      touched.add(tp.slug);
    }
    // 5) recompile everything (stale or not: the dream is when the whole brain is re-read)
    const changed = this.recompile(this.store.pages().map(p => p.slug));
    // 6) orphans, contradictions, stale questions
    const env = this.env('all');
    const live = this.livePages();
    const orphans = live.filter(p => p.type !== 'self' && p.type !== 'source' && !env.linksOut(p.slug).length && !env.linksIn(p.slug).length).map(p => p.slug);
    let staleThreads = 0;
    for (const p of live) {
      let dirty = false;
      p.threads = p.threads.map(t => {
        if (nowMs - Date.parse(t.createdAt) > STALE_THREAD_MS) staleThreads++;
        if (t.askedAt && nowMs - Date.parse(t.askedAt) > STALE_THREAD_MS) { dirty = true; const { askedAt: _, ...rest } = t; return rest; } // may be asked again
        return t;
      });
      if (dirty) this.store.putPage(p);
    }
    const threadsOpen = live.reduce((n, p) => n + p.threads.length, 0);
    const contradictions = live.reduce((n, p) => n + p.threads.filter(t => t.kind === 'contradiction').length, 0);
    // 7) the report page
    const date = at.slice(0, 10);
    const slug = `sources/maintenance-${date}`;
    const title = (s: string) => this.store.page(s)?.title ?? s;
    const report: DreamReport = { at, merged, recompiled: changed.length, linksAdded, orphans, contradictions, staleThreads, threadsOpen, slug };
    const rp = this.ensure('source', `maintenance-${date}`, mt(L, 'report.title', { date }), at);
    rp.summary = mt(L, 'report.sum', { m: merged.length, r: changed.length, l: linksAdded, t: threadsOpen });
    const lines = [
      ...merged.map(x => ({ text: mt(L, 'report.merged', { from: title(x.from), into: title(x.into), reason: x.reason }), cites: [], ref: x.into })),
      ...(orphans.length ? [{ text: mt(L, 'report.orphans', { list: orphans.map(title).join(', ') }), cites: [] }] : []),
    ];
    rp.compiled = [{ heading: mt(L, 'h.report'), lines: lines.length ? lines : [{ text: mt(L, 'report.none'), cites: [] }] }];
    rp.updatedAt = at; rp.compiledAt = at;
    this.store.putPage(rp);
    this.entry(rp.slug, { toldAt: at, source: { kind: 'maintenance', ref: `dream:${at}`, by: 'tachi' }, summary: mt(L, 'tl.dream', { m: merged.length, r: changed.length, l: linksAdded, t: threadsOpen }) });
    for (const x of merged) this.link(rp.slug, x.into, 'mentions', x.reason, 'maintenance', at);
    const all = [...new Set([...changed, ...touched, ...merged.map(x => x.from), rp.slug])];
    try { this.host.onChange?.(all, 'dream'); } catch { /* ignore */ }
    return report;
  }
}

export { renderMarkdown } from './render';
export { detectSignals } from './signals';
