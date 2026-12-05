// Tachi Memory Brain: the senior's life, structured the GBrain way, and the agent loop that keeps it.
//
//   every message she sends ─► signal detector ─► brain-first resolution ─► timeline entries (append-only)
//   every memory she saves ─┘                                            └► compiled truth rewritten, threads updated
//   the agent asks first ─► context(): her page + the pages this message touches + one gentle open question
//   nightly ─► dream(): merge duplicates, add missing cross-references, recurring topics, recompile, report page
//
// Privacy: the full brain is for her and the Director. Family get a PROJECTION: pages compiled only from evidence they
// may see (memories she shared, family facts). Conversation evidence never reaches family. Health never enters at all.
import type {
  BrainLink, BrainLinkType, BrainPage, PageNarrative, BrainPageRow, BrainPageType, BrainPageView, BrainStats, DreamReport, EvidenceSource,
  LifeTime, OpenThread, TimelineEntry,
} from '../../shared/memoryBrain';
import { linkScope } from '../../shared/memoryBrain';
import type { ID, Locale, Memory, User } from '../../shared/types';
import { BrainStore } from './store';
import { detectSignals, type EntityMention, type Signal } from './signals';
import {
  SELF_SLUG, eraLabel, givenName, isRelationWord, memoryEra, knownPeople, memorySlug, placeKey, relationFromAsker, relationWordIn, resolvePerson, slugOf, worthAPage,
} from './resolve';
import type { FamilyPersonFact } from '../brain/contract';
import { compilePage, mergeThreads, shownValue, type CompileEnv } from './compile';
import type { ExtractedItem } from './extract';
import { narrativeShown, type NarrativeInput } from './narrative';
import { KinBrain, kinRowsFromStore, type KinRows } from './kin';
import { renderMarkdown } from './render';
import type { GbrainPage } from '../gbrain/format';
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
  /** the family's projection rows from the database (family_* views as the tachi_family role); absent → computed in memory */
  kinRows?(): Promise<KinRows>;
  /** her address book: names the detector should recognise before anyone has a page */
  contacts?(): { name: string; relation?: string }[];
  /** her past messages in the Tachi room, oldest first (replayed on rebuild) */
  seniorMessages(): { id: string; text: string; createdAt: string }[];
  /** pages whose content changed (live explorer, family sync, embeddings) */
  onChange?(slugs: string[], why: string): void;
}

export interface MemoryPatch { memoryId: string; patch: Partial<Pick<Memory, 'year' | 'era' | 'season' | 'place'>>; kind: 'correction' | 'answer' }
export interface IngestResult { signal: Signal['kind']; touched: string[]; patch?: MemoryPatch; resolved?: string; /** what the rules found (names, 'subject|key'): the LLM pass never repeats it */ found?: string[] }
export interface BrainContext { lines: string[]; terms: string[]; thread?: OpenThread }
export interface ForgetResult { entries: number; links: number; pages: number; aliases: number; touched: string[]; deleted: string[] }

const FOCUS_MS = 20 * 60_000;
/** page types that get a narrative */
const NARRATED = new Set(['self', 'person', 'place', 'event', 'memory']);
const THREAD_GAP_MS = 6 * 3600_000;    // at most one gentle question every 6 hours
const REASK_MS = 3 * 86400_000;        // the same question not again within 3 days
const STALE_THREAD_MS = 30 * 86400_000;
/** which gap is most worth one gentle question: a contradiction first, an untold story last */
const THREAD_PRIORITY: OpenThread['kind'][] = ['contradiction', 'missing_when', 'missing_where', 'missing_relation', 'missing_who', 'untold'];
const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

type Env = CompileEnv & { visible: (slug: string) => boolean; canon: (slug: string) => BrainPage | undefined };

export class MemoryBrain {
  readonly store: BrainStore;
  private focus?: { slug: string; at: number; threadId?: string };
  private lastThreadAt = 0;
  /** pages waiting for their compiled truth to be rewritten, by why they changed (settled right after the reply) */
  private pending = new Map<string, Set<string>>();
  private settleTimer?: ReturnType<typeof setTimeout>;
  /** pending pages already rewritten before the reply (the reply needed their facts / questions); settle skips them */
  private early = new Set<string>();

  constructor(store: BrainStore, private host: BrainHost) { this.store = store; }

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
    return this.store.link({ from: a, to: b, type, context, source, at, scope: linkScope(source, id => !!this.host.memory(id)) });
  }

  private mergedFrom(slug: string): string[] {
    return this.store.mergedFrom(slug);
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
  /** her birth year, from the age in her profile (relative time: '젊었을 때') */
  birthYear(): number | undefined { const a = this.seniorAge(); return a ? this.host.now().getFullYear() - a : undefined; }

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
    const era = memoryEra(m, L);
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
    const none: IngestResult = { signal: 'none', touched: [], found: [] };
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
        if (pg && m.surface !== pg.title && !pg.aliases.includes(m.surface) && m.surface.length >= 2 && !/^[a-z]+$/.test(m.surface)) { pg.aliases.push(m.surface); pg.aliasFrom = { ...pg.aliasFrom, [m.surface]: i.msgId }; this.store.putPage(pg); }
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
    const found = [...sig.mentions.flatMap(m => [m.name, m.surface]), ...sig.claims.map(c => `${c.subject === 'self' ? 'self' : c.subject.name}|${c.key}`)];
    return { signal: sig.kind, touched: [...touched], patch, resolved, found: [...new Set(found)] };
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

  /** Her (and the Director's) view of the whole brain. The family never gets an Env from here: see kin(). */
  private env(_level: 'all' = 'all'): Env {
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
      return m && m.status === 'saved' ? m : undefined;
    };
    const entryOk = (e: TimelineEntry) => (e.memoryId ? !!memOk(e.memoryId) : true);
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
          : p.type === 'source' ? true
          : true;
        visCache.set(p.slug, v);
      }
      return v;
    };
    const out = new Map<string, BrainLink[]>();
    const inn = new Map<string, BrainLink[]>();
    const seen = new Set<string>();
    for (const l of this.store.allLinks()) {
      if (this.host.memory(l.source) && !memOk(l.source)) continue;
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
      openThreads: () => live.flatMap(p => p.threads),
    };
  }

  /** Rewrite compiled truth for these pages (and her own page, which summarises them all). */
  private recompile(slugs: string[], o: { self?: boolean } = {}): string[] {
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
    const self = o.self === false ? undefined : this.store.page(SELF_SLUG);
    if (self) run([self]);
    return changed;
  }

  /**
   * Before the reply only evidence is written (a few ms); the compiled truth of the touched pages is rewritten right
   * after, off the reply path (ARCHITECTURE §4). Anything that shows pages settles first, so nobody sees a stale page.
   */
  private commit(slugs: string[], why: string): void {
    let set = this.pending.get(why);
    if (!set) this.pending.set(why, (set = new Set()));
    for (const s of slugs) set.add(s);
    if (!this.settleTimer) this.settleTimer = setTimeout(() => { this.settleTimer = undefined; this.settle(); }, 0);
  }

  /** Rewrite every pending page now and tell the screens (one group per cause: a chat-only change never rides along with a shared one). */
  settle(): string[] {
    if (this.settleTimer) { clearTimeout(this.settleTimer); this.settleTimer = undefined; }
    const out: string[] = [];
    while (this.pending.size) {
      const [why, set] = this.pending.entries().next().value as [string, Set<string>];
      this.pending.delete(why);
      const slugs = [...set];
      const changed = this.recompile(slugs.filter(s => !this.early.has(this.canonical(s)?.slug ?? s)));
      const all = [...new Set([...changed, ...slugs.map(s => this.canonical(s)?.slug ?? s)])];
      out.push(...all);
      try { this.host.onChange?.(all, why); } catch { /* listeners never break ingest */ }
    }
    this.early.clear();
    return [...new Set(out)];
  }

  /** Before the reply: rewrite only the pending pages this message is about (their facts and open questions), never her own page. */
  private settleFor(slugs: string[]): void {
    if (!this.pending.size) return;
    const waiting = new Set([...this.pending.values()].flatMap(s => [...s]).map(s => this.canonical(s)?.slug ?? s));
    const now = [...new Set(slugs.map(s => this.canonical(s)?.slug ?? s))].filter(s => waiting.has(s) && !this.early.has(s) && s !== SELF_SLUG);
    if (!now.length) return;
    this.recompile(now, { self: false });
    for (const s of now) this.early.add(s);
  }

  /** Pages whose evidence is newer than their compiled truth (a crash between ingest and settle): rewrite them. */
  settleStale(): string[] {
    const stale = this.livePages().filter(p => p.lastEvidenceAt > (p.compiledAt || '')).map(p => p.slug);
    if (stale.length) this.commit(stale, 'maintenance');
    return this.settle();
  }

  /** Is any page waiting to be rewritten? */
  get unsettled(): boolean { return this.pending.size > 0; }

  // ── forgetting (ARCHITECTURE §6: deletion is real, and what was derived from it goes too) ──

  /** A saved memory was deleted (its record first): every piece of evidence, link and page that came from it. */
  forgetMemory(memoryId: string): ForgetResult {
    const page = this.canonical(memorySlug(memoryId))?.slug ?? memorySlug(memoryId);
    const scope = `memory:${memoryId}`;
    return this.forgetWhere(e => e.scope === scope || e.memoryId === memoryId || e.slug === page,
      l => l.scope === scope || l.source === memoryId || l.from === page || l.to === page, 'memory', [page]);
  }

  /** '그 얘기는 잊어줘': what one of her messages taught the brain (rules and LLM alike), including names she used. */
  forgetMessage(msgId: string): ForgetResult {
    let aliases = 0;
    for (const p of this.store.pages()) {
      const taught = Object.entries(p.aliasFrom ?? {}).filter(([, m]) => m === msgId).map(([a]) => a);
      if (!taught.length) continue;
      const aliasFrom = Object.fromEntries(Object.entries(p.aliasFrom ?? {}).filter(([, m]) => m !== msgId));
      this.store.putPage({ ...p, aliases: p.aliases.filter(a => !taught.includes(a)), aliasFrom });
      aliases += taught.length;
    }
    const r = this.forgetWhere(e => e.source.kind === 'chat' && e.source.ref === msgId, l => l.source === `chat:${msgId}`, 'chat');
    return { ...r, aliases };
  }

  private forgetWhere(entry: (e: TimelineEntry) => boolean, link: (l: BrainLink) => boolean, why: string, alsoDelete: string[] = []): ForgetResult {
    this.settle();
    const r = this.store.forget({ entry, link });
    const gone = new Set(r.entries.map(e => e.id));
    const touched = new Set([...r.entries.map(e => e.slug), ...r.links.flatMap(l => [l.from, l.to]), ...alsoDelete].map(s => this.canonical(s)?.slug ?? s));
    const deleted: string[] = [];
    // a page with no evidence left knows nothing: it goes, with whatever links still point at it (her own page stays)
    for (const slug of touched) {
      const p = this.store.page(slug);
      if (!p || p.type === 'self') continue;
      if (this.store.timeline([slug, ...this.mergedFrom(slug)]).length) continue;
      const rest = this.store.forget({ link: l => l.from === slug || l.to === slug });
      for (const l of rest.links) touched.add(l.from === slug ? l.to : l.from);
      for (const m of this.mergedFrom(slug)) this.store.deletePage(m);
      if (this.store.deletePage(slug)) deleted.push(slug);
    }
    // what survives: tellings that cited the deleted evidence lose those sentences; a relation nothing supports any more goes
    const users = this.host.users();
    const memories = this.host.memories().filter(m => m.status === 'saved');
    const clean = (n?: PageNarrative) => {
      if (!n) return n;
      const s = n.sentences.filter(x => !x.cites.some(c => gone.has(c)));
      return s.length ? { ...n, sentences: s } : undefined;
    };
    for (const slug of touched) {
      const p = this.store.page(slug);
      if (!p) continue;
      let next: BrainPage = { ...p, narrative: clean(p.narrative), narrativeKin: clean(p.narrativeKin) };
      if (p.type === 'person' && p.relation) {
        const supported = this.store.timeline([slug, ...this.mergedFrom(slug)]).some(e => e.claim?.key === 'relation' && (relationOf(e.claim.value) ?? e.claim.value) === p.relation)
          || memories.some(m => m.people.some(x => x.name === p.title && (relationOf(x.relation ?? '') ?? x.relation) === p.relation))
          || users.some(u => u.name === p.title && (relationOf(u.relation ?? '') ?? u.relation) === p.relation);
        if (!supported) { const { relation: _r, ...rest } = next; next = rest; }
      }
      if (JSON.stringify(next) !== JSON.stringify(p)) this.store.putPage(next);
    }
    if (this.focus && deleted.includes(this.canonical(this.focus.slug)?.slug ?? this.focus.slug)) this.focus = undefined;
    const alive = [...touched].filter(s => !deleted.includes(s));
    if (alive.length) this.commit(alive, why);
    this.settle();
    try { if (deleted.length) this.host.onChange?.(deleted, why); } catch { /* ignore */ }
    return { entries: r.entries.length, links: r.links.length, pages: deleted.length, aliases: 0, touched: alive, deleted };
  }

  // ── narratives (the LLM's short telling, written after the reply; see narrative.ts) ──

  /** What a narrative for this page may be written from, for this audience (undefined: not visible / too little yet). */
  narrativeInput(slug: string): NarrativeInput | undefined {
    this.settle();
    const env = this.env();
    const page = env.page(slug);
    if (!page || !NARRATED.has(page.type)) return undefined;
    const entries = env.entries(page.slug);
    if (entries.length < 2) return undefined;
    return { page: { slug: page.slug, type: page.type, title: page.title, relation: page.relation }, entries, level: 'all', seniorName: this.host.senior().name };
  }

  /** Which of these pages need a (new) telling for this audience: none yet, or evidence newer than the last one. */
  narrativeDue(slugs: string[]): string[] {
    const out = new Set<string>();
    for (const s of slugs) {
      const i = this.narrativeInput(s);
      if (!i) continue;
      const have = this.store.page(i.page.slug)?.narrative;
      const newest = i.entries.at(-1)!.id;
      if (!have || have.basedOn < newest) out.add(i.page.slug);
    }
    return [...out];
  }

  /** Store a checked telling (verifyNarrative). No recompile; screens are told (hers never pings the family). */
  setNarrative(slug: string, level: 'all' | 'kin', n: PageNarrative): void {
    const p = this.canonical(slug);
    if (!p) return;
    if (level === 'all') p.narrative = n; else p.narrativeKin = n;
    this.store.putPage(p);
    try { this.host.onChange?.([p.slug], level === 'all' ? 'narrative-own' : 'narrative-family'); } catch { /* ignore */ }
  }

  /** The people she knows (pages + her address book), for the LLM pass's prompt. Names and relations only. */
  knownList(): { name: string; relation?: string }[] { return this.known().map(k => ({ name: k.name, relation: k.relation })); }

  /**
   * What the LLM pass found in one of her messages (already checked against her words by verifyExtraction): evidence
   * on the pages it is about, marked method 'llm', from the same chat source (so the family projection treats it like
   * anything else she said in conversation). Idempotent per message and item.
   */
  addExtracted(i: { msgId: string; userId: ID; at?: string; items: ExtractedItem[] }): string[] {
    if (i.userId !== this.host.senior().id || !i.items.length) return [];
    const L = this.L;
    const at = i.at ?? this.nowIso();
    const src: EvidenceSource = { kind: 'chat', ref: i.msgId, by: i.userId };
    const chatRef = `chat:${i.msgId}`;
    const touched = new Set<string>();
    const pages = new Map<string, string>(); // name → slug of what this message mentioned
    const personFor = (name: string, relation?: string): BrainPage | undefined => {
      const res = resolvePerson({ name, relation, surface: name }, this.livePages(), L);
      if (res.page) return res.page;
      return worthAPage({ name, relation }) ? this.personPage(name, relation, at) : undefined;
    };
    for (const it of i.items) {
      if (it.type === 'person') {
        const pg = personFor(it.name, it.relation);
        if (!pg) continue;
        if (it.relation && !pg.relation) { pg.relation = it.relation; this.store.putPage(pg); this.link(pg.slug, SELF_SLUG, 'family_of', it.relation, chatRef, at); }
        this.entry(pg.slug, { toldAt: at, source: src, quote: it.quote, method: 'llm', summary: mt(L, 'tl.chat', { quote: clip(it.quote, 60) }) });
        pages.set(it.name, pg.slug); touched.add(pg.slug);
      } else if (it.type === 'place') {
        const pl = this.ensure('place', placeKey(it.name), it.name, at);
        this.entry(pl.slug, { toldAt: at, source: src, quote: it.quote, method: 'llm', summary: mt(L, 'tl.chat', { quote: clip(it.quote, 60) }) });
        pages.set(it.name, pl.slug); touched.add(pl.slug);
      } else if (it.type === 'event') {
        const ev = this.ensure('event', it.name, it.name, at);
        const when = it.year ? { year: it.year, era: eraLabel(it.year, L) } : undefined;
        this.entry(ev.slug, { toldAt: at, source: src, quote: it.quote, method: 'llm', ...(when ? { when } : {}), summary: mt(L, 'tl.chat', { quote: clip(it.quote, 60) }) });
        if (when) { const ep = this.ensure('era', when.era, when.era, at); this.link(ev.slug, ep.slug, 'in_era', String(it.year), chatRef, at); touched.add(ep.slug); }
        pages.set(it.name, ev.slug); touched.add(ev.slug);
      } else {
        const slug = it.about === 'self' ? SELF_SLUG : pages.get(it.about) ?? personFor(it.about)?.slug;
        if (!slug) continue;
        this.entry(slug, { toldAt: at, source: src, quote: it.quote, method: 'llm', claim: { key: it.key, value: it.value }, summary: mt(L, 'tl.claim', { key: mt(L, `k.${it.key}` as MKey), value: shownValue(L, it.key, it.value) }) });
        touched.add(slug);
      }
    }
    // who was there, what happened where: the same co-mention links the rules make
    const slugs = [...pages.values()];
    for (const a of slugs) for (const b of slugs) if (a !== b && a.startsWith('people/') && !b.startsWith('people/')) this.link(a, b, 'mentions', mt(L, 'src.chat'), chatRef, at);
    if (touched.size) this.commit([...touched], 'chat');
    return [...touched];
  }

  /** Rebuild the whole brain from the record (saved memories, family, her persona, her messages). Deterministic. */
  rebuild(): BrainStats {
    this.pending.clear();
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
    this.settle();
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
  peopleFor(text: string, o: { askerRelation?: string } = {}): FamilyPersonFact[] {
    const env = this.env();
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
    const near = this.pagesFor(text).slice(0, o.max ?? 4);
    const focusSlug = this.focus && this.nowMs() - this.focus.at < FOCUS_MS ? this.focus.slug : undefined;
    this.settleFor([...near.map(p => p.slug), ...(focusSlug ? [focusSlug] : [])]);
    const self = this.store.page(SELF_SLUG);
    const lines: string[] = [];
    if (self?.summary) lines.push(`[${mt(L, 'ty.self')}] ${self.summary}`);
    const pages = near.map(p => this.store.page(p.slug) ?? p);
    for (const p of pages) {
      lines.push(`[${mt(L, `ty.${p.type}` as MKey)}] ${p.summary || p.title}`);
      const told = narrativeShown(p.narrative, this.store.timeline(p.slug));
      if (told) lines.push(`  · ${clip(told.sentences.map(s => s.text).join(' '), 220)}`);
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

  stats(): BrainStats {
    this.settle();
    const level = 'all' as const;
    const env = this.env();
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
    this.settle();
    if (this.host.viewerLevel(viewerId) !== 'all') return null; // the family: indexAs() → kin()
    const env = this.env();
    const rows = env.pages().map(p => ({ slug: p.slug, type: p.type, title: p.title, summary: p.summary, entryCount: env.entries(p.slug).length, threads: p.threads.length, updatedAt: p.updatedAt, relation: p.relation }));
    return { rows, stats: this.stats() };
  }

  /** One page as this viewer may see it. Family views are compiled on the fly from family-visible evidence only. */
  view(slug: string, viewerId: ID): BrainPageView | null {
    this.settle();
    if (this.host.viewerLevel(viewerId) !== 'all') return null; // the family: viewAs() → kin()
    return this.fullView(slug);
  }

  /** Her view of one page (the caller has checked the audience). */
  private fullView(slug: string): BrainPageView | null {
    const env = this.env();
    const base = env.page(slug);
    if (!base) return null;
    const timeline = env.entries(base.slug);
    // her telling (hidden after a newer correction); the family's telling never leaves this object
    const { narrative: own, narrativeKin: _fam, ...rest } = base;
    const told = narrativeShown(own, timeline);
    const page: BrainPage = { ...rest, ...(told ? { narrative: told } : {}) };
    const titled = (l: BrainLink, other: string) => ({ ...l, title: env.canon(other)?.title ?? other });
    const links = {
      out: env.linksOut(page.slug).map(l => titled(l, l.to)),
      in: env.linksIn(page.slug).map(l => titled(l, l.from)),
    };
    return { page, timeline, links, markdown: renderMarkdown(page, timeline, links, { locale: this.L }), projected: false };
  }

  /** Canonical slugs among these that this audience may see (for live pushes). */
  visibleSlugs(slugs: string[]): string[] {
    const env = this.env();
    return [...new Set(slugs.filter(s => env.visible(s)).map(s => env.canon(s)!.slug))];
  }

  // ── the family's view: built only from what the family role can read (kin.ts) ──

  /** The family projection: rows from the family_* views (host.kinRows), or their JS twin when there is no database. */
  async kin(): Promise<KinBrain> {
    this.settle();
    const rows = this.host.kinRows ? await this.host.kinRows() : kinRowsFromStore(this.store, this.host.memories(), m => this.host.sharedWithFamily(m));
    return new KinBrain(rows, { locale: this.L, seniorName: this.host.senior().name, seniorAge: this.seniorAge(), now: () => this.host.now() });
  }
  async viewAs(slug: string, viewerId: ID): Promise<BrainPageView | null> {
    const level = this.host.viewerLevel(viewerId);
    return level === 'all' ? this.view(slug, viewerId) : level === 'kin' ? (await this.kin()).view(slug) : null;
  }
  async indexAs(viewerId: ID): Promise<{ rows: BrainPageRow[]; stats: BrainStats } | null> {
    const level = this.host.viewerLevel(viewerId);
    return level === 'all' ? this.index(viewerId) : level === 'kin' ? (await this.kin()).index() : null;
  }
  async peopleForAs(text: string, o: { askerRelation?: string; level: 'all' | 'kin' }): Promise<FamilyPersonFact[]> {
    return o.level === 'all' ? this.peopleFor(text, o) : (await this.kin()).peopleFor(text, o.askerRelation);
  }
  async visibleSlugsAs(level: 'all' | 'kin', slugs: string[]): Promise<string[]> {
    return level === 'all' ? this.visibleSlugs(slugs) : (await this.kin()).visibleSlugs(slugs);
  }
  async narrativeInputAs(slug: string, level: 'all' | 'kin'): Promise<NarrativeInput | undefined> {
    return level === 'all' ? this.narrativeInput(slug) : (await this.kin()).narrativeInput(slug);
  }
  async narrativeDueAs(slugs: string[], level: 'all' | 'kin'): Promise<string[]> {
    return level === 'all' ? this.narrativeDue(slugs) : (await this.kin()).narrativeDue(slugs);
  }

  /** A page and its neighbours changed for some audience (e.g. a memory was shared): push them, no recompile needed. */
  notifyAround(slug: string, why: string): void {
    const p = this.canonical(slug);
    if (!p) return;
    const near = [p.slug, ...this.store.linksFrom(p.slug).map(l => l.to), ...this.store.linksTo(p.slug).map(l => l.from), SELF_SLUG];
    try { this.host.onChange?.([...new Set(near.map(s => this.canonical(s)?.slug ?? s))], why); } catch { /* ignore */ }
  }

  // ── GBrain format: the export bundle and the one-way sync to a family's own GBrain (server/gbrain) ──
  //    Exactly what this audience sees in the explorer: her whole brain, or the family projection (kin()).

  /** Every page this audience may see, as GBrain pages. Links in the markdown point under `linkPrefix`. */
  async gbrainPagesAs(level: 'all' | 'kin', linkPrefix?: string): Promise<GbrainPage[]> {
    this.settle();
    const { slugs, view } = level === 'all' ? { slugs: this.env().pages().map(p => p.slug), view: (s: string) => this.fullView(s) } : await this.kinViewer();
    return slugs.map(view).filter((v): v is BrainPageView => !!v).map(v => this.toGbrain(v, linkPrefix));
  }

  /** These pages as this audience may see them now: null where a page is not theirs to see (or no longer exists). */
  async gbrainPagesFor(level: 'all' | 'kin', slugs: string[], linkPrefix?: string): Promise<Map<string, GbrainPage | null>> {
    this.settle();
    const view = level === 'all' ? (s: string) => this.fullView(s) : (await this.kinViewer()).view;
    return new Map(slugs.map(s => { const v = view(s); return [s, v ? this.toGbrain(v, linkPrefix) : null]; }));
  }

  private async kinViewer(): Promise<{ slugs: string[]; view: (slug: string) => BrainPageView | null }> {
    const kin = await this.kin();
    return { slugs: kin.env().pages().map(p => p.slug), view: s => kin.view(s) };
  }

  private toGbrain(v: BrainPageView, linkPrefix?: string): GbrainPage {
    return {
      slug: v.page.slug, type: v.page.type, title: v.page.title,
      content: linkPrefix ? renderMarkdown(v.page, v.timeline, v.links, { locale: this.L, linkPrefix }) : v.markdown,
      links: v.links.out.map(l => ({ to: l.to, type: l.type, context: l.context })),
    };
  }

  // ── dream cycle (maintenance) ─────────────────────────────────────────────

  /**
   * GBrain's nightly maintenance for one life: merge duplicate pages, add cross-references the day missed (a person
   * named in a story but not tagged), turn recurring tags into topic pages, recompile everything, flag orphans and
   * stale questions, and write a report page (sources/maintenance-YYYY-MM-DD).
   */
  dream(o: { at?: string } = {}): DreamReport {
    this.settle();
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
