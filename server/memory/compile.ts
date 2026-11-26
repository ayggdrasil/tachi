// Compiled truth (GBrain: the part above the line, REWRITTEN from the evidence every time it changes).
// Pure and deterministic: the same evidence gives the same page, so a rebuild reproduces the brain and a family
// projection is simply a compile over the evidence that viewer may see. Every line cites the timeline entries behind it.
import type { BrainLink, BrainPage, ClaimKey, CompiledLine, CompiledSection, OpenThread, ThreadKind, TimelineEntry } from '../../shared/memoryBrain';
import type { Locale, Memory } from '../../shared/types';
import { KIN_RELATIONS, KIN_RELATIONS_EN } from '../../shared/constants';
import { memorySlug } from './resolve';
import { mt, type MKey } from './text';

export interface CompileEnv {
  locale: Locale;
  seniorName: string;
  seniorAge?: number;
  /** canonical page (merged slugs redirect), only if this viewer may see it */
  page: (slug: string) => BrainPage | undefined;
  /** the Memory record, only if this viewer may see it */
  memory: (id: string) => Memory | undefined;
  /** evidence of a canonical page (its own + pages merged into it), filtered for this viewer, oldest first */
  entries: (slug: string) => TimelineEntry[];
  linksOut: (slug: string) => BrainLink[];
  linksIn: (slug: string) => BrainLink[];
  /** every canonical page this viewer may see */
  pages: () => BrainPage[];
  /** open questions across the brain (her page lists the oldest few; empty for a family projection) */
  openThreads: () => OpenThread[];
}
export interface Compiled { summary: string; compiled: CompiledSection[]; threads: Omit<OpenThread, 'createdAt'>[] }

const givenOf = (name: string, l: Locale) => (/^[가-힣]{3}$/.test(name) ? name.slice(1) : l === 'en' && name.includes(' ') ? name.split(' ')[0] : undefined);
const FAMILY = new Set([...KIN_RELATIONS, ...KIN_RELATIONS_EN, '남편', '아내', '어머니', '아버지', '시어머니', '시아버지', '친정어머니', '친정아버지', '사위', '시누이', '올케', 'husband', 'wife', 'mother', 'father', 'son-in-law']);
const MULTI = new Set<ClaimKey>(['likes', 'trait']);
const PERSON_FACTS: ClaimKey[] = ['hometown', 'job', 'born', 'passed', 'lives', 'likes', 'trait'];
const SELF_FACTS: ClaimKey[] = ['hometown', 'born', 'lives', 'job'];
const uniq = <T>(xs: T[]) => [...new Set(xs)];
const norm = (v: string) => v.replace(/\s+/g, '').replace(/년$/, '').toLowerCase();

export interface ClaimState { key: ClaimKey; value: string; cites: number[]; earlier: string[]; conflict?: { a: string; b: string } }

/**
 * The current value of one claim. Authoritative evidence (a saved memory, a seed fact, her own correction or answer)
 * beats an offhand remark in chat; a NEWER remark that disagrees with it is a contradiction to ask about, not an overwrite.
 */
export function claimState(entries: TimelineEntry[], key: ClaimKey): ClaimState | undefined {
  const vals = entries.filter(e => e.claim?.key === key);
  if (!vals.length) return undefined;
  const auth = vals.filter(e => e.corrects || e.source.kind !== 'chat');
  const cur = auth.at(-1) ?? vals.at(-1)!;
  const v = cur.claim!.value;
  const same = vals.filter(e => norm(e.claim!.value) === norm(v));
  const earlier = uniq(vals.filter(e => e.id < cur.id && norm(e.claim!.value) !== norm(v)).map(e => e.claim!.value));
  const newer = vals.find(e => e.id > cur.id && norm(e.claim!.value) !== norm(v));
  return { key, value: v, cites: same.map(e => e.id), earlier, conflict: newer ? { a: v, b: newer.claim!.value } : undefined };
}

function shown(locale: Locale, key: ClaimKey, v: string): string {
  if (key === 'passed' && /^(예|yes)$/i.test(v)) return locale === 'ko' ? '돌아가셨어요' : 'passed away';
  if (locale === 'ko' && (key === 'year' || key === 'born' || key === 'passed') && /^\d{4}$/.test(v)) return `${v}년`;
  return v;
}
export const shownValue = shown;

function factLines(locale: Locale, entries: TimelineEntry[], keys: ClaimKey[]): { lines: CompiledLine[]; states: ClaimState[] } {
  const lines: CompiledLine[] = [];
  const states: ClaimState[] = [];
  for (const key of keys) {
    const label = mt(locale, `k.${key}` as MKey);
    if (MULTI.has(key)) {
      const vals = entries.filter(e => e.claim?.key === key);
      const values = uniq(vals.map(e => e.claim!.value));
      if (values.length) lines.push({ text: `${label}: ${values.join(', ')}`, cites: vals.map(e => e.id) });
      continue;
    }
    const st = claimState(entries, key);
    if (!st) continue;
    states.push(st);
    const earlier = st.earlier.length ? mt(locale, 'k.earlier', { old: st.earlier.map(x => shown(locale, key, x)).join(', ') }) : '';
    lines.push({ text: `${label}: ${shown(locale, key, st.value)}${earlier}`, cites: st.cites });
  }
  return { lines, states };
}

/** Her own words, newest first, one per message. */
function quoteLines(entries: TimelineEntry[], n = 3): CompiledLine[] {
  const byMsg = new Map<string, TimelineEntry[]>();
  for (const e of entries) if (e.source.kind === 'chat' && e.quote) byMsg.set(e.source.ref, [...(byMsg.get(e.source.ref) ?? []), e]);
  return [...byMsg.values()].slice(-n).reverse().map(es => {
    const best = es.reduce((a, b) => (b.quote!.length > a.quote!.length ? b : a));
    return { text: `“${best.quote}”`, cites: es.map(e => e.id) };
  });
}

const section = (locale: Locale, h: MKey, lines: CompiledLine[]): CompiledSection[] => (lines.length ? [{ heading: mt(locale, h), lines }] : []);

/** Memories this page has evidence about (via entry provenance or links), visible to the viewer, in life order. */
function memoriesOf(p: BrainPage, env: CompileEnv, entries: TimelineEntry[]): Memory[] {
  const ids = new Set<string>();
  for (const e of entries) if (e.memoryId) ids.add(e.memoryId);
  for (const l of [...env.linksOut(p.slug), ...env.linksIn(p.slug)]) {
    const other = env.page(l.from === p.slug ? l.to : l.from);
    if (other?.type === 'memory' && other.memoryId) ids.add(other.memoryId);
  }
  return [...ids].map(id => env.memory(id)).filter((m): m is Memory => !!m)
    .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.createdAt.localeCompare(b.createdAt));
}

function memoryLine(m: Memory, entries: TimelineEntry[]): CompiledLine {
  return { text: m.year && !m.title.includes(String(m.year)) ? `${m.title} (${m.year})` : m.title, cites: entries.filter(e => e.memoryId === m.id).map(e => e.id).slice(-3), ref: memorySlug(m.id) };
}

function thread(slug: string, kind: ThreadKind, locale: Locale, vars: Record<string, string>, key = ''): Omit<OpenThread, 'createdAt'> {
  return {
    id: `${slug}#${kind}${key ? `:${key}` : ''}`, slug, kind,
    question: mt(locale, `q.${kind}` as MKey, vars), note: mt(locale, `n.${kind}` as MKey, vars),
  };
}

function contradictionThreads(p: BrainPage, title: string, locale: Locale, states: ClaimState[]) {
  return states.filter(s => s.conflict).map(s => thread(p.slug, 'contradiction', locale, {
    title, key: mt(locale, `k.${s.key}` as MKey), a: shown(locale, s.key, s.conflict!.a), b: shown(locale, s.key, s.conflict!.b),
  }, s.key));
}

/** How Tachi names a person to her: '손녀 하린', '정숙 님' / 'your granddaughter Harin', 'Jungsook'. */
export function whoOf(p: BrainPage, locale: Locale, given?: string): string {
  const short = given ?? p.title;
  if (locale === 'ko') return p.relation ? `${p.relation} ${short}` : `${p.title} 님`;
  return p.relation ? `your ${p.relation} ${short}` : p.title;
}

function peopleWith(mems: Memory[], except: string, env: CompileEnv): CompiledLine[] {
  const counts = new Map<string, number>();
  for (const m of mems) for (const x of m.people) if (x.name !== except) counts.set(x.name, (counts.get(x.name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, n]) => {
    const ref = env.pages().find(pg => pg.type === 'person' && pg.title === name)?.slug;
    return { text: n > 1 ? `${name} (${n})` : name, cites: [], ref };
  });
}

function placesOf(mems: Memory[], env: CompileEnv): CompiledLine[] {
  const counts = new Map<string, number>();
  for (const m of mems) if (m.place) counts.set(m.place, (counts.get(m.place) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, n]) => ({
    text: n > 1 ? `${name} (${n})` : name, cites: [], ref: env.pages().find(pg => pg.type === 'place' && pg.title === name)?.slug,
  }));
}

const yearsOf = (mems: Memory[]) => {
  const ys = mems.map(m => m.year).filter((y): y is number => !!y).sort((a, b) => a - b);
  return !ys.length ? '' : ys[0] === ys.at(-1) ? `${ys[0]}` : `${ys[0]}–${ys.at(-1)}`;
};

// ── per page type ───────────────────────────────────────────────────────────

function compilePerson(p: BrainPage, env: CompileEnv): Compiled {
  const L = env.locale;
  const es = env.entries(p.slug);
  const mems = memoriesOf(p, env, es);
  const relCites = es.filter(e => e.claim?.key === 'relation').map(e => e.id);
  const relLines: CompiledLine[] = [];
  if (p.relation) relLines.push({ text: mt(L, 'rel.of', { rel: p.relation }), cites: relCites });
  const said = p.aliases.filter(a => a !== p.title);
  if (said.length) relLines.push({ text: mt(L, 'rel.calls', { names: said.join(', ') }), cites: es.filter(e => e.source.kind === 'chat').map(e => e.id).slice(-3) });
  const facts = factLines(L, es, PERSON_FACTS);
  const chatCount = es.filter(e => e.source.kind === 'chat').length;
  const rel = p.relation ? mt(L, 'rel.of', { rel: p.relation }) : '';
  let summary = mems.length
    ? (rel ? mt(L, 'sum.person', { title: p.title, rel, n: mems.length }) : mt(L, 'sum.personNoRel', { title: p.title, n: mems.length }))
    : (rel ? mt(L, 'sum.zeroRel', { title: p.title, rel }) : mt(L, 'sum.zero', { title: p.title }));
  if (!mems.length && chatCount) summary += mt(L, 'sum.chatOnly', { c: chatCount });
  const threads = [
    ...(!p.relation ? [thread(p.slug, 'missing_relation', L, { title: p.title })] : []),
    ...(!mems.length && (chatCount || p.relation) ? [thread(p.slug, 'untold', L, { title: p.title, who: whoOf(p, L, givenOf(p.title, L)) })] : []),
    ...contradictionThreads(p, p.title, L, facts.states),
  ];
  return {
    summary,
    compiled: [
      ...section(L, 'h.relation', relLines),
      ...section(L, 'h.facts', facts.lines),
      ...section(L, 'h.memories', mems.map(m => memoryLine(m, es))),
      ...section(L, 'h.people', peopleWith(mems, p.title, env)),
      ...section(L, 'h.quotes', quoteLines(es)),
    ],
    threads,
  };
}

function compilePlaceLike(p: BrainPage, env: CompileEnv): Compiled {
  const L = env.locale;
  const es = env.entries(p.slug);
  const mems = memoriesOf(p, env, es);
  const years = yearsOf(mems);
  const sumKey: MKey = p.type === 'place' ? 'sum.place' : p.type === 'era' ? 'sum.era' : p.type === 'event' ? 'sum.event' : 'sum.topic';
  let summary = mems.length ? mt(L, sumKey, { title: p.title, n: mems.length, years: years ? ` · ${years}` : '' }) : mt(L, 'sum.zero', { title: p.title });
  const chatCount = es.filter(e => e.source.kind === 'chat').length;
  if (!mems.length && chatCount) summary += mt(L, 'sum.chatOnly', { c: chatCount });
  return {
    summary,
    compiled: [
      ...section(L, 'h.memories', mems.map(m => memoryLine(m, es))),
      ...section(L, 'h.people', peopleWith(mems, '', env)),
      ...(p.type === 'place' ? [] : section(L, 'h.topPlaces', placesOf(mems, env))),
      ...section(L, 'h.quotes', quoteLines(es)),
    ],
    threads: [],
  };
}

function compileMemory(p: BrainPage, env: CompileEnv): Compiled {
  const L = env.locale;
  const m = p.memoryId ? env.memory(p.memoryId) : undefined;
  if (!m) return { summary: '', compiled: [], threads: [] };
  const es = env.entries(p.slug);
  const year = claimState(es, 'year');
  const place = claimState(es, 'place');
  const y = year ? Number(String(year.value).replace(/\D/g, '')) || m.year : m.year;
  const mainCite = es.filter(e => e.memoryId === m.id && !e.claim && e.source.kind !== 'chat').map(e => e.id);
  const earlier = (st?: ClaimState) => (st?.earlier.length ? mt(L, 'k.earlier', { old: st.earlier.map(v => shown(L, st.key, v)).join(', ') }) : '');
  const whenText = y
    ? (L === 'ko' ? `${y}년${m.season ? ` ${m.season}` : ''}${m.era ? ` (${m.era})` : ''}` : `${m.season ? `${m.season} ` : ''}${y}${m.era ? ` (${m.era})` : ''}`)
    : m.era ?? '';
  const placeText = place?.value ?? m.place ?? '';
  const related = relatedMemories(p, m, env);
  const states = [year, place].filter((s): s is ClaimState => !!s);
  const solo = /혼자|\balone\b|by myself/i.test(m.story);
  return {
    summary: m.summary || m.title,
    compiled: [
      ...section(L, 'h.when', whenText ? [{ text: whenText + earlier(year), cites: year?.cites ?? mainCite }] : []),
      ...section(L, 'h.where', placeText ? [{ text: placeText + earlier(place), cites: place?.cites ?? mainCite, ref: env.linksOut(p.slug).find(l => l.type === 'took_place_at')?.to }] : []),
      ...section(L, 'h.who', m.people.map(x => ({
        text: x.relation ? `${x.name} (${x.relation})` : x.name, cites: mainCite,
        ref: env.linksIn(p.slug).find(l => l.type === 'appears_in' && env.page(l.from)?.title === x.name)?.from,
      }))),
      ...section(L, 'h.what', m.event ? [{ text: m.event, cites: mainCite, ref: env.linksOut(p.slug).find(l => l.type === 'about')?.to }] : []),
      ...section(L, 'h.feel', m.emotions.length ? [{ text: m.emotions.join(', '), cites: mainCite }] : []),
      ...section(L, 'h.story', [{ text: m.summary, cites: mainCite }, ...(m.story ? [{ text: `“${m.story}”`, cites: mainCite }] : [])].filter(x => x.text)),
      ...section(L, 'h.related', related),
      ...section(L, 'h.quotes', quoteLines(es)),
    ],
    threads: [
      ...(!y && !m.era ? [thread(p.slug, 'missing_when', L, { title: m.title })] : []),
      ...(!placeText ? [thread(p.slug, 'missing_where', L, { title: m.title })] : []),
      ...(!m.people.length && !solo ? [thread(p.slug, 'missing_who', L, { title: m.title })] : []),
      ...contradictionThreads(p, m.title, L, states),
    ],
  };
}

/** Other memories that share a person, place, era or event page with this one (the "see also" GBrain builds from links). */
function relatedMemories(p: BrainPage, m: Memory, env: CompileEnv): CompiledLine[] {
  const hubs = [
    ...env.linksOut(p.slug).filter(l => l.type !== 'supersedes').map(l => l.to),
    ...env.linksIn(p.slug).filter(l => l.type === 'appears_in' || l.type === 'mentions').map(l => l.from),
  ];
  const out = new Map<string, { title: string; via: string[] }>();
  for (const hub of uniq(hubs)) {
    const hp = env.page(hub);
    if (!hp || hp.type === 'memory' || hp.type === 'self') continue;
    for (const l of [...env.linksIn(hub), ...env.linksOut(hub)]) {
      const other = env.page(l.from === hub ? l.to : l.from);
      if (!other || other.type !== 'memory' || other.slug === p.slug || !other.memoryId) continue;
      const om = env.memory(other.memoryId);
      if (!om) continue;
      const cur = out.get(other.slug) ?? { title: om.title, via: [] };
      if (!cur.via.includes(hp.title)) cur.via.push(hp.title);
      out.set(other.slug, cur);
    }
  }
  return [...out].sort((a, b) => b[1].via.length - a[1].via.length).slice(0, 4)
    .map(([slug, r]) => ({ text: `${r.title} — ${r.via.join(', ')}`, cites: [], ref: slug }));
}

function compileSelf(p: BrainPage, env: CompileEnv): Compiled {
  const L = env.locale;
  const es = env.entries(p.slug);
  const pages = env.pages();
  const memCount = (pg: BrainPage) => memoriesOf(pg, env, env.entries(pg.slug)).length;
  const people = pages.filter(x => x.type === 'person');
  const relLine = (x: BrainPage) => ({ text: `${x.title} — ${x.relation}`, cites: env.entries(x.slug).filter(e => e.claim?.key === 'relation').map(e => e.id).slice(0, 2), ref: x.slug });
  const family = people.filter(x => x.relation && FAMILY.has(x.relation)).map(relLine);
  const others = people.filter(x => x.relation && !FAMILY.has(x.relation)).map(relLine);
  const mems = pages.filter(x => x.type === 'memory' && x.memoryId).map(x => env.memory(x.memoryId!)).filter((m): m is Memory => !!m)
    .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
  const chronology = mems.map(m => ({ text: `${m.year ?? m.era ?? '?'} · ${m.title}`, cites: [], ref: memorySlug(m.id) }));
  const rank = (type: BrainPage['type']) => pages.filter(x => x.type === type).map(x => ({ x, n: memCount(x), c: env.entries(x.slug).length }))
    .filter(r => r.n || r.c).sort((a, b) => b.n - a.n || b.c - a.c).slice(0, 5)
    .map(r => ({ text: r.n ? `${r.x.title} (${r.n})` : r.x.title, cites: [], ref: r.x.slug }));
  const facts = factLines(L, es, SELF_FACTS);
  const likes = factLines(L, es, ['likes']).lines.map(l => ({ ...l, text: l.text.replace(/^[^:]+:\s*/, '') }));
  const open = env.openThreads().filter(t => !t.resolvedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 4)
    .map(t => ({ text: t.question, cites: [], ref: t.slug }));
  const lives = claimState(es, 'lives')?.value;
  return {
    summary: mt(L, 'sum.self', {
      name: env.seniorName, age: env.seniorAge ? mt(L, 'sum.selfAge', { age: env.seniorAge }) : '', lives: lives ? mt(L, 'sum.selfLives', { lives }) : '',
      m: mems.length, p: people.length, q: pages.filter(x => x.type === 'place').length,
    }).replace(/ — ,\s*/, ' — ').replace(/ — \./, '.'),
    compiled: [
      ...section(L, 'h.facts', facts.lines),
      ...section(L, 'h.family', family),
      ...section(L, 'h.others', others),
      ...section(L, 'h.chronology', chronology),
      ...section(L, 'h.topPeople', rank('person')),
      ...section(L, 'h.topPlaces', rank('place')),
      ...section(L, 'h.likes', likes),
      ...section(L, 'h.threads', open),
    ],
    threads: contradictionThreads(p, env.seniorName, L, facts.states),
  };
}

export function compilePage(p: BrainPage, env: CompileEnv): Compiled {
  switch (p.type) {
    case 'self': return compileSelf(p, env);
    case 'person': return compilePerson(p, env);
    case 'memory': return compileMemory(p, env);
    case 'place': case 'era': case 'event': case 'topic': return compilePlaceLike(p, env);
    default: return { summary: p.summary, compiled: p.compiled, threads: [] }; // source pages are written whole by the dream cycle
  }
}

/** Keep each thread's identity across recompiles: createdAt and askedAt survive, closed gaps drop out. */
export function mergeThreads(prev: OpenThread[], next: Omit<OpenThread, 'createdAt'>[], now: string): OpenThread[] {
  return next.map(t => {
    const old = prev.find(o => o.id === t.id);
    return { ...t, createdAt: old?.createdAt ?? now, ...(old?.askedAt ? { askedAt: old.askedAt } : {}) };
  });
}
