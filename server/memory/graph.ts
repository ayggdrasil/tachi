// The memory graph is a VIEW of the memory brain, not a store (docs/memory/ARCHITECTURE.md, P2).
//   nodes = brain pages: one per person, place, era, event, topic and memory, with her aliases and the dream cycle's
//           merges already collapsed ('영감', '그이' and '박영수' are one node); emotions are facets of a memory
//   edges = what each saved memory record says (people, place, era, event, tags, emotions) resolved to those pages,
//           plus the brain's family_of links (the family and the people in her memories → her)
// The record decides WHICH entities a memory has (a correction moves the edge at once); the brain decides WHAT they
// are. Nothing is stored: the graph is recomputed from the record and the brain, so it can never drift from them.
// Wire format (GraphDelta, labels, edge types) is unchanged for the screens.
import type { BrainPage, BrainPageType } from '../../shared/memoryBrain';
import type { GraphDelta, GraphEdge, GraphNode, GraphNodeLabel, GraphPath, GraphRelType, Locale, Memory, User } from '../../shared/types';
import type { GraphSearchHit, MemoryGraph } from '../graph/contract';
import { placeById } from '../data/places';
import { slugSegment } from './slug';
import type { BrainStore } from './store';
import { SELF_SLUG, knownPeople, memoryEra, memorySlug, placeKey, resolvePerson, slugOf } from './resolve';
import { relationOf } from './text';

/** What a memory node carries for the screens (the card and the inspector read these). */
function memoryProps(m: Memory): Record<string, unknown> {
  return {
    memoryId: m.id, title: m.title, summary: m.summary, story: m.story, year: m.year ?? null, era: m.era ?? null, season: m.season ?? null,
    visibility: m.visibility, photoUrl: m.photoUrl ?? null, createdAt: m.createdAt,
  };
}

export interface GraphHost {
  locale(): Locale;
  senior(): User;
  memories(): Memory[];
}

/** Search scoring weight per entity kind (a place or a person explains a memory better than an emotion). */
const PRIORITY: Partial<Record<GraphNodeLabel, number>> = { Place: 6, Person: 5, Event: 4, Topic: 3, Era: 2, Emotion: 1 };
const LABEL: Record<BrainPageType, GraphNodeLabel> = {
  self: 'Person', person: 'Person', place: 'Place', era: 'Era', event: 'Event', topic: 'Topic', memory: 'Memory', source: 'Topic',
};
const LINK: Record<Exclude<GraphRelType, 'FAMILY_OF'>, string> = {
  APPEARS_IN: 'appears_in', TAKEN_AT: 'took_place_at', IN_ERA: 'in_era', ABOUT: 'about', MENTIONS: 'mentions', EVOKES: 'evokes',
};

/**
 * One entity a memory touches: its node, the edge to the memory, and every name it answers to.
 *   names        its own names (page title, the record's word): may match part of a keyword or contain it
 *   aliases      family facts (given name, relation words '남편', '영감'): must appear whole in what was said
 *   privateNames what she calls it in conversation: like aliases, and only for her and the Director
 */
interface Ent { node: GraphNode; edge: GraphEdge; names: string[]; aliases: string[]; privateNames: string[] }

const edgeId = (type: GraphRelType, a: string, b: string) => `${type}:${a}->${b}`;

/** Search keyword variants: Korean particles off ('해운대에서' → '해운대'), English stop words skipped. */
const EN_STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'was', 'were', 'our', 'her', 'his', 'my', 'of', 'in', 'at', 'to', 'a', 'an', 'on']);
const PARTICLES = ['이랑', '하고', '에서', '으로', '에게', '한테', '이', '가', '은', '는', '을', '를', '에', '랑', '의', '도', '로', '와', '과'];
/** verb endings after a noun stem: '결혼하던' → '결혼', '졸업했던' → '졸업' */
const VERB_ENDINGS = ['하던', '했던', '했을', '하는', '하고', '해서', '했어', '했지', '했잖아', '하던가', '할'];
export function keywordVariants(kw: string): string[] {
  const base = kw.trim().replace(/['’]s$/i, '').replace(/[,.!?;:]+$/, '');
  const set = new Set<string>();
  const add = (s: string) => { if (s.length >= 2) set.add(s); };
  add(base);
  for (const p of PARTICLES) if (base.length > p.length + 1 && base.endsWith(p)) { add(base.slice(0, -p.length)); break; }
  for (const part of base.split(/\s+/)) {
    if (EN_STOP.has(part.toLowerCase())) continue;
    add(part.replace(/[,.!?;:]+$/, ''));
    for (const p of PARTICLES) if (part.length > p.length + 1 && part.endsWith(p)) { add(part.slice(0, -p.length)); break; }
    for (const v of VERB_ENDINGS) if (part.length >= v.length + 2 && part.endsWith(v)) { add(part.slice(0, -v.length)); break; }
  }
  return [...set];
}

/** The brain's pages, indexed once per brain version (resolution runs for every memory on every view). */
class Resolver {
  private bySlug = new Map<string, BrainPage>();
  private people: BrainPage[] = [];
  private live: BrainPage[] = [];
  private memo = new Map<string, BrainPage | undefined>();
  /** person slug → every name she or the family use for them (title, given name, relation words, her aliases) */
  readonly publicNames = new Map<string, string[]>();
  readonly aliases = new Map<string, string[]>();
  constructor(pages: BrainPage[], readonly locale: Locale) {
    for (const p of pages) this.bySlug.set(p.slug, p);
    this.live = pages.filter(p => !p.mergedInto);
    this.people = this.live.filter(p => p.type === 'person');
    // given names and relation words are family facts; the aliases she uses in conversation are not
    for (const k of knownPeople(this.live.map(p => ({ ...p, aliases: [] })), locale)) {
      const page = this.people.find(p => p.title === k.name);
      if (page) this.publicNames.set(page.slug, [k.name, ...k.aliases]);
    }
    for (const p of this.people) if (p.aliases.length) this.aliases.set(p.slug, p.aliases);
  }
  canon(slug: string): BrainPage | undefined {
    let p = this.bySlug.get(slug);
    for (let i = 0; p?.mergedInto && i < 8; i++) p = this.bySlug.get(p.mergedInto);
    return p;
  }
  /** The person page a name in a memory refers to (the brain's own resolution, never creating anything). */
  person(name: string, relation?: string): BrainPage | undefined {
    const key = `${name}|${relation ?? ''}`;
    if (this.memo.has(key)) return this.memo.get(key);
    const rel = relation ? relationOf(relation) ?? relation : undefined;
    const res = resolvePerson({ name, relation: rel, surface: name }, this.people, this.locale);
    // an `upgrade` means the brain will fold a relation-titled page into a page for this name: that page is the node
    const page = res.page ?? this.canon(slugOf('person', name));
    this.memo.set(key, page);
    return page;
  }
  familyLinks(): { from: BrainPage; relation: string }[] {
    return this.people.filter(p => p.relation).map(p => ({ from: p, relation: p.relation! }));
  }
}

export class BrainGraph implements MemoryGraph {
  readonly engine = 'brain' as const;
  private cache?: { version: number; locale: Locale; r: Resolver };

  constructor(private store: () => BrainStore | undefined, private host: GraphHost) {}

  private resolver(): Resolver {
    const s = this.store();
    const version = s?.version ?? -1;
    const locale = this.host.locale();
    if (!this.cache || this.cache.version !== version || this.cache.locale !== locale) {
      this.cache = { version, locale, r: new Resolver(s?.pages() ?? [], locale) };
    }
    return this.cache.r;
  }

  private saved(ids?: string[]): Memory[] {
    const want = ids ? new Set(ids) : undefined;
    return this.host.memories().filter(m => m.status === 'saved' && (!want || want.has(m.id)));
  }

  memoryNode(m: Memory): GraphNode {
    return { id: memorySlug(m.id), label: 'Memory', name: m.title, props: memoryProps(m) };
  }

  /** The entities one memory touches, resolved to brain pages. */
  private entities(m: Memory, r: Resolver): Ent[] {
    const mid = memorySlug(m.id);
    const out: Ent[] = [];
    const seen = new Set<string>();
    const add = (type: GraphRelType, node: GraphNode, names: string[], aliases: string[] = [], privateNames: string[] = []) => {
      const [a, b] = type === 'APPEARS_IN' ? [node.id, mid] : [mid, node.id];
      const id = edgeId(type, a, b);
      if (seen.has(id)) return;
      seen.add(id);
      const own = [...new Set(names.filter(Boolean))];
      out.push({
        node, edge: { id, type, source: a, target: b, props: { link: LINK[type as keyof typeof LINK] } },
        names: own, aliases: aliases.filter(x => x && !own.includes(x)), privateNames: privateNames.filter(x => x && !own.includes(x)),
      });
    };
    const page = (type: BrainPageType, key: string, title: string, label: GraphNodeLabel, props?: Record<string, unknown>): { node: GraphNode; p?: BrainPage } => {
      const p = r.canon(slugOf(type, key));
      return { p, node: { id: p?.slug ?? slugOf(type, key), label, name: p?.title ?? title, ...(props ? { props } : {}) } };
    };
    for (const person of m.people) {
      if (!person.name?.trim()) continue;
      const p = r.person(person.name, person.relation);
      const id = p?.slug ?? slugOf('person', person.name);
      const node: GraphNode = { id, label: LABEL[p?.type ?? 'person'], name: p?.title ?? person.name, props: { relation: p?.relation ?? person.relation ?? '' } };
      add('APPEARS_IN', node, [node.name, person.name], r.publicNames.get(id) ?? [], r.aliases.get(id) ?? []);
    }
    if (m.place) {
      const gp = placeById(m.placeId);
      const { node, p } = page('place', placeKey(m.place, m.placeId), m.place, 'Place', { region: gp?.region ?? '', lat: gp?.lat ?? 0, lng: gp?.lng ?? 0 });
      add('TAKEN_AT', node, [node.name, m.place], [], p?.aliases);
    }
    const era = memoryEra(m, r.locale);
    if (era) { const { node } = page('era', era, era, 'Era', { year: m.year ?? 0 }); add('IN_ERA', node, [node.name, ...(m.year ? [String(m.year)] : [])]); }
    if (m.event) { const { node, p } = page('event', m.event, m.event, 'Event'); add('ABOUT', node, [node.name, m.event], [], p?.aliases); }
    for (const t of m.tags) { if (!t?.trim()) continue; const { node, p } = page('topic', t, t, 'Topic'); add('MENTIONS', node, [node.name, t], [], p?.aliases); }
    for (const e of m.emotions) {
      if (!e?.trim()) continue;
      add('EVOKES', { id: `emotions/${slugSegment(e)}`, label: 'Emotion', name: e }, [e]);
    }
    return out;
  }

  /** What saving (or correcting) this memory adds to the picture: its node, its entities, the edges between them. */
  memoryDelta(m: Memory): GraphDelta {
    if (m.status !== 'saved') return { nodes: [], edges: [] };
    const ents = this.entities(m, this.resolver());
    return { nodes: dedupe([this.memoryNode(m), ...ents.map(e => e.node)]), edges: dedupe(ents.map(e => e.edge)) };
  }

  /**
   * The graph around these memories (every saved memory when omitted). Only the full graph (her and the Director)
   * carries her own node and the family links to it; a subset (what the family may see) is memories and their entities.
   */
  subgraph(memoryIds?: string[]): GraphDelta {
    const r = this.resolver();
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    for (const m of this.saved(memoryIds)) {
      nodes.push(this.memoryNode(m));
      for (const e of this.entities(m, r)) { nodes.push(e.node); edges.push(e.edge); }
    }
    if (!memoryIds) {
      const s = this.host.senior();
      const self: GraphNode = { id: SELF_SLUG, label: 'Person', name: r.canon(SELF_SLUG)?.title ?? s.name, props: { relation: 'self' } };
      const fam = r.familyLinks();
      if (fam.length) nodes.push(self);
      for (const { from, relation } of fam) {
        nodes.push({ id: from.slug, label: 'Person', name: from.title, props: { relation } });
        edges.push({ id: edgeId('FAMILY_OF', from.slug, SELF_SLUG), type: 'FAMILY_OF', source: from.slug, target: SELF_SLUG, props: { relation, link: 'family_of' } });
      }
    }
    return { nodes: dedupe(nodes), edges: dedupe(edges) };
  }

  /**
   * Keyword recall: a memory scores 3 per entity whose name (or alias) contains a keyword, 2 for its title, 1 for its
   * story; ties go to the newer memory. `level: 'kin'` never matches the aliases she uses in private conversation.
   */
  async search(keywords: string[], opts: { visibleMemoryIds?: string[]; limit?: number; level?: 'all' | 'kin' } = {}): Promise<GraphSearchHit[]> {
    const kws = [...new Set(keywords.flatMap(keywordVariants))];
    if (!kws.length) return [];
    const r = this.resolver();
    const kin = opts.level === 'kin';
    const hits: (GraphSearchHit & { created: string })[] = [];
    for (const m of this.saved(opts.visibleMemoryIds)) {
      const ents = this.entities(m, r);
      let score = 0;
      const matched = new Set<string>();
      const counted = new Set<string>();
      let best: { e: Ent; kw: string; via: string; pri: number } | undefined;
      let textKw: string | undefined;
      for (const kw of kws) {
        const k = kw.toLowerCase();
        for (const e of ents) {
          if (counted.has(e.node.id)) continue;
          const whole = kin ? e.aliases : [...e.aliases, ...e.privateNames];
          const via = e.names.find(n => { const x = n.toLowerCase(); return n.length >= 2 && (x.includes(k) || k.includes(x)); })
            ?? whole.find(n => n.length >= 2 && k.includes(n.toLowerCase()));
          if (!via) continue;
          counted.add(e.node.id);
          score += 3;
          matched.add(e.node.name);
          const pri = PRIORITY[e.node.label] ?? 0;
          if (!best || pri > best.pri) best = { e, kw, via, pri };
        }
        if (m.title.toLowerCase().includes(k)) { score += 2; matched.add(kw); textKw ??= kw; }
        else if ((m.story ?? '').toLowerCase().includes(k)) { score += 1; matched.add(kw); textKw ??= kw; }
      }
      if (!score) continue;
      const mem = this.memoryNode(m);
      const path: GraphPath = best ? { nodes: [best.e.node, mem], edges: [best.e.edge] } : { nodes: [mem], edges: [] };
      hits.push({ memoryId: m.id, score, matched: [...matched], path, query: best ? queryFor(best.e, best.via, mem.id) : textQuery(textKw ?? kws[0]), via: 'graph', created: m.createdAt });
    }
    hits.sort((x, y) => y.score - x.score || y.created.localeCompare(x.created));
    return hits.slice(0, opts.limit ?? 5).map(({ created: _c, ...h }) => h);
  }

  /**
   * Saved memories connected to any of these brain pages (link expansion: the pages a sentence resolves to → their
   * memories), most connections first, newer first on ties. `via` is the first page that connected each memory.
   */
  memoriesFor(slugs: string[], o: { visibleMemoryIds?: string[] } = {}): { memoryId: string; via: GraphNode; edge: GraphEdge; count: number }[] {
    const r = this.resolver();
    const want = new Set(slugs.map(s => r.canon(s)?.slug ?? s));
    if (!want.size) return [];
    const out: { memoryId: string; via: GraphNode; edge: GraphEdge; count: number; created: string }[] = [];
    for (const m of this.saved(o.visibleMemoryIds)) {
      const hits = this.entities(m, r).filter(e => want.has(e.node.id));
      if (hits.length) out.push({ memoryId: m.id, via: hits[0].node, edge: hits[0].edge, count: hits.length, created: m.createdAt });
    }
    out.sort((a, b) => b.count - a.count || b.created.localeCompare(a.created));
    return out.map(({ created: _c, ...x }) => x);
  }

  /** Every entity name and alias in the graph (intent spotting: "is she talking about something she remembers?"). */
  nodeNames(): string[] {
    const r = this.resolver();
    const names = new Set<string>();
    for (const m of this.saved()) for (const e of this.entities(m, r)) for (const n of [...e.names, ...e.aliases, ...e.privateNames]) names.add(n);
    return [...names];
  }

  stats(): { nodes: number; edges: number; engine: 'brain' } {
    const d = this.subgraph();
    return { nodes: d.nodes.length, edges: d.edges.length, engine: 'brain' };
  }
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** The lookup shown small under a recall card: which brain page answered, by which name, through which link. */
function queryFor(e: Ent, via: string, memId: string): string {
  const named = via === e.node.name ? `title = ${q(via)}` : `title = ${q(e.node.name)} (as ${q(via)})`;
  const link = String(e.edge.props?.link ?? e.edge.type.toLowerCase());
  return e.edge.type === 'APPEARS_IN'
    ? `brain_pages[${e.node.id}] ${named} ─${link}→ ${memId}`
    : `${memId} ─${link}→ brain_pages[${e.node.id}] ${named}`;
}
const textQuery = (kw: string) => `memories WHERE status = 'saved' AND (title ILIKE ${q(`%${kw}%`)} OR story ILIKE ${q(`%${kw}%`)})`;

function dedupe<T extends { id: string }>(xs: T[]): T[] {
  const seen = new Set<string>();
  return xs.filter(x => (seen.has(x.id) ? false : (seen.add(x.id), true)));
}
