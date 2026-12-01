// Brain-first entity resolution (GBrain: look the subject up in the brain before creating anything).
// '영감', '그이', '애들 아빠', '영수 씨' and '박영수' are one person page; '해운대' and '부산 해운대' are one place page.
import { BRAIN_DIRS, type BrainPage, type BrainPageType } from '../../shared/memoryBrain';
import type { Locale, Memory } from '../../shared/types';
import { findPlaces } from '../data/places';
import { slugSegment } from '../graph/gbrain';
import type { EntityMention, KnownPerson } from './signals';
import { RELATION_ALIASES, UNIQUE_RELATIONS, relationOf } from './text';

/** Slugs match the GBrain mirror's (`people/박영수`, `places/busan-haeundae`, `memories/<id>`), so brain pages replace its plain ones. */
export const slugOf = (type: BrainPageType, key: string): string => `${BRAIN_DIRS[type]}/${slugSegment(key)}`;
export const SELF_SLUG = 'self/me';
export const memorySlug = (memoryId: string) => slugOf('memory', memoryId);
export function placeKey(name: string, placeId?: string): string {
  if (placeId) return placeId;
  const g = findPlaces(name);
  return g.find(p => p.kind !== 'city')?.id ?? g[0]?.id ?? name;
}
export const placeSlug = (name: string, placeId?: string) => slugOf('place', placeKey(name, placeId));
/** The decade a year belongs to, as the brain names era pages ('1980년대', '1980s'). */
export const eraLabel = (y: number, l: Locale) => (l === 'ko' ? `${Math.floor(y / 10) * 10}년대` : `${Math.floor(y / 10) * 10}s`);
/** The era page a memory belongs to: the era she named, else the decade of its year. */
export const memoryEra = (m: Pick<Memory, 'era' | 'year'>, l: Locale): string | undefined => m.era ?? (m.year ? eraLabel(m.year, l) : undefined);

/** '박영수' → '영수', 'Youngsu Park' → 'Youngsu' (what family and friends call each other). */
export function givenName(name: string, locale: Locale): string | undefined {
  if (locale === 'ko' || /[가-힣]/.test(name)) return /^[가-힣]{3}$/.test(name) ? name.slice(1) : undefined;
  const first = name.split(/\s+/)[0];
  return first && first !== name ? first : undefined;
}

const RELATION_WORDS = new Set([
  ...Object.keys(RELATION_ALIASES), ...Object.values(RELATION_ALIASES).flat(),
  '할머니', '할아버지', '친구', '동창', '이웃', '선생님', '언니', '오빠', '누나', '형', '동생', '여동생', '남동생', '이모', '고모', '삼촌', '조카',
  'friend', 'teacher', 'neighbor', 'sister', 'brother', 'daughter-in-law', 'son-in-law', 'granddaughter', 'grandson', 'daughter', 'son',
]);
/** The first relation word in a sentence ('정숙이는 고향 친구야' → '친구'), canonicalised. */
export function relationWordIn(text: string): string | undefined {
  const words = [...RELATION_WORDS].sort((a, b) => b.length - a.length);
  const w = words.find(x => (/[a-z]/i.test(x) ? new RegExp(`\\b${x}\\b`, 'i').test(text) : text.includes(x)));
  return w ? relationOf(w) ?? w : undefined;
}
/** A page titled by a relation word ('남편', '어머니') still waits for her to say the name. */
export const isRelationWord = (w: string) => RELATION_WORDS.has(w);

/** Everything the detector should recognise as one of the people in her life: page titles, aliases, given names, relation words. */
export function knownPeople(pages: BrainPage[], locale: Locale): KnownPerson[] {
  const byRelation = new Map<string, number>();
  for (const p of pages) if (p.type === 'person' && p.relation) byRelation.set(p.relation, (byRelation.get(p.relation) ?? 0) + 1);
  return pages.filter(p => p.type === 'person' && !p.mergedInto).map(p => {
    const aliases = new Set(p.aliases);
    const g = givenName(p.title, locale);
    if (g) aliases.add(g);
    if (p.relation && byRelation.get(p.relation) === 1) {
      aliases.add(p.relation);
      for (const a of RELATION_ALIASES[p.relation] ?? []) aliases.add(a);
    }
    aliases.delete(p.title);
    return { name: p.title, relation: p.relation, aliases: [...aliases] };
  });
}

export interface PersonResolution { page?: BrainPage; /** a relation-titled page that should now take this real name */ upgrade?: BrainPage }

/** Find the person page a mention refers to. Never creates. */
export function resolvePerson(m: Pick<EntityMention, 'name' | 'relation' | 'surface'>, pages: BrainPage[], locale: Locale): PersonResolution {
  const people = pages.filter(p => p.type === 'person' && !p.mergedInto);
  const name = m.name.trim();
  const exact = people.find(p => p.title === name || p.title.toLowerCase() === name.toLowerCase());
  if (exact) return { page: exact };
  const alias = people.find(p => p.aliases.includes(name) || p.aliases.includes(m.surface));
  if (alias) return { page: alias };
  const rel = relationOf(m.relation ?? '') ?? relationOf(m.surface) ?? relationOf(name) ?? m.relation;
  if (rel) {
    const same = people.filter(p => p.relation === rel);
    if (same.length === 1 && (UNIQUE_RELATIONS.has(rel) || isRelationWord(name))) {
      // she said a real name for someone known only by relation ('남편' page, now '박영수'): upgrade instead of reusing
      if (!isRelationWord(name) && isRelationWord(same[0].title)) return { upgrade: same[0] };
      return { page: same[0] };
    }
  }
  const byGiven = people.find(p => givenName(p.title, locale) === name);
  if (byGiven) return { page: byGiven };
  return {};
}

/** The family's word for someone, from where the asker stands → her relation to them ('아빠' asked by her daughter → 남편). */
const FROM_DESCENDANT: [RegExp, string][] = [
  [/아빠|아버지|아버님|시아버지|시아버님|할아버지|할아버님|외할아버지/, '남편'],
  [/\b(dad|daddy|father|father-in-law|grandpa|grandfather|granddad)\b/i, 'husband'],
];
const DESCENDANTS = new Set(['딸', '아들', '며느리', '사위', '손녀', '손자', 'daughter', 'son', 'daughter-in-law', 'son-in-law', 'granddaughter', 'grandson']);
export function relationFromAsker(text: string, askerRelation?: string): string | undefined {
  if (!askerRelation || !DESCENDANTS.has(askerRelation)) return undefined;
  return FROM_DESCENDANT.find(([re]) => re.test(text))?.[1];
}

/** Is this mention worth its own page? Named people and unique relations (어머니, 남편) yes; '친구', '동생' alone no. */
export function worthAPage(m: Pick<EntityMention, 'name' | 'relation'>): boolean {
  if (!isRelationWord(m.name)) return m.name.length >= 2;
  const rel = relationOf(m.name);
  return !!rel && UNIQUE_RELATIONS.has(rel);
}
