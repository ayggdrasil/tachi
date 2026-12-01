// Signal detector (GBrain: runs on every message): what in this sentence is worth remembering?
// People, places, when in her life, events, simple claims (hometown, likes, job, passing, birth), and corrections.
// Deterministic Korean + basic English; an optional LLM pass (server/memory/index.ts) adds to it and is fidelity-checked.
// Health and small talk never become memory evidence.
import type { ClaimKey, LifeTime } from '../../shared/memoryBrain';
import type { Locale } from '../../shared/types';
import { findPlaces } from '../data/places';
import { parsePeople, parsePlace, parseYear } from '../book/ko';

export type MentionType = 'person' | 'place' | 'era' | 'event' | 'topic';
export interface EntityMention { type: MentionType; name: string; relation?: string; surface: string; at: number }
export interface DetectedClaim { subject: 'self' | EntityMention; key: ClaimKey; value: string; quote: string }
export interface Signal {
  kind: 'episode' | 'fact' | 'correction' | 'none';
  mentions: EntityMention[];
  when?: LifeTime;
  claims: DetectedClaim[];
  quote: string;
  correction?: { key: 'year'; value: string };
}

export interface KnownPerson { name: string; relation?: string; aliases: string[] }

export const HEALTH_RE = /혈압|약\s*(?:먹|드|챙)|복용|병원|아프|수면|잠을|두통|어지러|맥박|blood pressure|\bpills?\b|medicat|hospital|\bsleep\b|dizzy|\bpain\b/i;
const SMALL_RE = /^(?:응|네|예|아니|그래|좋아|고마워|고맙|안녕|잘\s*자|알겠|ok|okay|yes|no|thanks?|thank you|hi|hello|bye)[\s.!?~요]*$/i;
const PAST_KO = /(었|았|였|했|겠)(어|지|다|네|죠|어요|지요|습니다|더라|는데|고)|던\s|던$|그때|옛날|시절|적에|때는|때\s|무렵|이었|였지/;
/** Past tense in Korean: the listed endings, or any syllable ending in ㅆ before an ending (갔지, 차가웠지, 일하셨어) — except 있다. */
function pastKo(t: string): boolean {
  if (PAST_KO.test(t)) return true;
  for (let i = 0; i < t.length - 1; i++) {
    const c = t.charCodeAt(i) - 0xac00;
    if (c >= 0 && c < 11172 && c % 28 === 20 && t[i] !== '있' && /[어지다네죠고던는]/.test(t[i + 1])) return true;
  }
  return false;
}
const PAST_EN = /\b(was|were|had|went|used to|back then|when i was|years ago|in (?:19|20)\d\d)\b|\b\w+ed\b/i;
const CORRECTION_KO = /^(?:아니|아냐|아니야|아니지|그게\s*아니라|사실은|다시\s*생각해\s*보니|잘못\s*말했|틀렸)/;
const CORRECTION_EN = /^(?:no[,.]|actually|wait|i was wrong|sorry,? it was)/i;
const SEASON_KO: [RegExp, string][] = [[/봄/, '봄'], [/여름/, '여름'], [/가을/, '가을'], [/겨울/, '겨울']];
const SEASON_EN: [RegExp, string][] = [[/\bspring\b/i, 'Spring'], [/\bsummer\b/i, 'Summer'], [/\b(autumn|fall)\b/i, 'Autumn'], [/\bwinter\b/i, 'Winter']];
const EVENTS_KO: [RegExp, string][] = [
  [/수학여행/, '수학여행'], [/신혼여행/, '신혼여행'], [/가족\s*여행/, '가족여행'], [/결혼식|혼례|시집\s*(?:가|왔|갔)|장가/, '결혼'], [/환갑|회갑/, '환갑'],
  [/칠순|고희/, '칠순'], [/돌잔치|돌잡이/, '돌잔치'], [/졸업식|졸업/, '졸업'], [/입학/, '입학'], [/소풍/, '소풍'], [/피서|해수욕/, '피서'],
  [/설날|추석|명절/, '명절'], [/이사/, '이사'], [/피난|전쟁/, '전쟁·피난'], [/첫\s*월급/, '첫 월급'], [/첫\s*직장|취직/, '첫 직장'], [/중매|맞선/, '중매'],
];
const EVENTS_EN: [RegExp, string][] = [
  [/honeymoon/i, 'Honeymoon'], [/school trip/i, 'School trip'], [/family trip/i, 'Family trip'], [/wedding|got married/i, 'Wedding'],
  [/graduat/i, 'Graduation'], [/picnic/i, 'Picnic'], [/moved (?:to|house)/i, 'Moving'], [/first (?:job|paycheck)/i, 'First job'], [/war/i, 'War'],
];
const RELATIONS_EN = ['husband', 'wife', 'daughter', 'son', 'daughter-in-law', 'son-in-law', 'granddaughter', 'grandson', 'mother', 'father', 'sister', 'brother', 'friend', 'teacher', 'neighbor'];

export const NOT_NAMES = new Set([
  '사람', '동생', '남편', '아들', '선생', '이웃', '시장', '동네', '가족', '형님', '학생', '손님', '영감', '식구', '친척', '사촌', '조카', '손자', '아이',
  '우리', '그것', '이것', '저것', '거기', '여기', '저기', '마음', '얼굴', '기억', '생각', '사진', '그날', '오늘', '어제', '내일', '시절', '처음', '바다',
  '수박', '동창', '장남', '차남', '막내', '큰집', '부모', '선배', '후배', '주인', '할멈', '양반', '그이', '신랑', '색시', '총각', '처녀', '애들', '어른',
  '짝꿍', '단짝', '반장', '목사', '신부', '스님', '의사', '간호', '기사', '사장', '과장', '부장', '선녀', '이불', '그릇', '음식', '반찬', '김치', '떡볶',
]);
const decade = (y: number) => Math.floor(y / 10) * 10;
const eraLabel = (y: number, l: Locale) => (l === 'ko' ? `${decade(y)}년대` : `${decade(y)}s`);

/** Known names first (users, brain pages, their aliases), then generic relation words. Longest match wins; no overlaps. */
function personMentions(text: string, known: KnownPerson[], locale: Locale): EntityMention[] {
  const hits: EntityMention[] = [];
  const taken: [number, number][] = [];
  const free = (i: number, n: number) => !taken.some(([s, e]) => i < e && i + n > s);
  const words = known.flatMap(k => [k.name, ...k.aliases].filter(w => w && w.length >= 2).map(w => ({ w, k })))
    .sort((a, b) => b.w.length - a.w.length);
  for (const { w, k } of words) {
    const re = locale === 'en' ? new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i') : null;
    const i = re ? text.search(re) : text.indexOf(w);
    if (i < 0 || !free(i, w.length)) continue;
    // Korean: the word must end at a particle / space / punctuation (so '영수증' is not '영수')
    if (locale === 'ko' && /[가-힣]/.test(text[i + w.length] ?? '') && !/^(이|가|은|는|을|를|랑|이랑|하고|와|과|도|의|한테|에게|께|씨|님|아|야|네|들|이가|이는)/.test(text.slice(i + w.length))) continue;
    taken.push([i, i + w.length]);
    if (!hits.some(h => h.name === k.name)) hits.push({ type: 'person', name: k.name, relation: k.relation, surface: w, at: i });
  }
  if (locale === 'ko') {
    for (const p of parsePeople(text)) {
      const i = text.indexOf(p);
      if (i < 0 || !free(i, p.length)) continue;
      taken.push([i, i + p.length]);
      const isRelation = !/^[가-힣]{2,3}$/.test(p) || ['어머니', '아버지', '할머니', '할아버지', '남편', '아내', '영감', '친구', '동창', '이웃', '선생님', '언니', '오빠', '누나', '동생', '딸', '아들', '며느리', '사위', '손자', '손녀', '이모', '고모', '삼촌'].includes(p);
      if (!hits.some(h => h.surface === p)) hits.push({ type: 'person', name: p, relation: isRelation ? p : undefined, surface: p, at: i });
    }
    // a two-syllable given name the way she says it: '정숙이랑', '영희가', '순덕이는' (common nouns excluded)
    for (const m of text.matchAll(/(?:^|[\s,.(“"'])([가-힣]{2})이(?=랑|하고|가\s|가$|는|를|한테|네\s|도\s|와\s|의\s)/g)) {
      const name = m[1];
      const i = (m.index ?? 0) + m[0].indexOf(name);
      if (NOT_NAMES.has(name) || !free(i, name.length + 1) || hits.some(h => h.surface === name)) continue;
      taken.push([i, i + name.length + 1]);
      hits.push({ type: 'person', name, surface: name, at: i });
    }
  } else {
    for (const r of RELATIONS_EN) {
      const m = new RegExp(`\\bmy (${r})\\b`, 'i').exec(text);
      if (m && free(m.index, m[0].length)) { taken.push([m.index, m.index + m[0].length]); hits.push({ type: 'person', name: r, relation: r, surface: m[1], at: m.index }); }
    }
  }
  return hits.sort((a, b) => a.at - b.at);
}

function claimsOf(text: string, mentions: EntityMention[], locale: Locale): DetectedClaim[] {
  const out: DetectedClaim[] = [];
  const subjectAt = (idx: number): DetectedClaim['subject'] => {
    const before = mentions.filter(m => m.type === 'person' && m.at < idx);
    const sentenceStart = Math.max(text.lastIndexOf('.', idx), text.lastIndexOf('?', idx), text.lastIndexOf('!', idx), 0);
    const head = text.slice(sentenceStart, idx);
    if (/(?:^|\s)(?:나는|난|내가|내\s|저는|제가|\bi\b|\bmy\b)/i.test(head) && !before.some(m => m.at >= sentenceStart)) return 'self';
    return before.at(-1) ?? 'self';
  };
  const add = (re: RegExp, key: DetectedClaim['key'], pick = 1, valueFix?: (v: string) => string) => {
    const m = re.exec(text);
    if (!m) return;
    const v = (valueFix ? valueFix(m[pick]) : m[pick]).trim();
    if (v && v.length <= 24) out.push({ subject: subjectAt(m.index), key, value: v, quote: m[0].trim() });
  };
  if (locale === 'ko') {
    add(/고향(?:은|이)\s*([가-힣]{2,8}?)(?:이야|야|이었|였|이지|지|이에요|예요|인데|$|\s|\.)/, 'hometown');
    add(/([가-힣]{2,6})\s*(?:사람이야|사람이었|사람이지|출신)/, 'hometown');
    add(/([가-힣]{1,10})(?:을|를)\s*(?:참|정말|제일|가장|많이|무척)?\s*좋아(?:했|해|하셨|하시)/, 'likes');
    add(/(?:제일|가장)\s*좋아(?:하는|했던|하던)\s*(?:건|것은|게|음식은)\s*([가-힣 ]{1,12}?)(?:이야|야|였어|이었|였지|이지|지|$|\.)/, 'likes');
    add(/([가-힣]{2,8})(?:으로|로)\s*일(?:했|하셨|하던|을\s*했)/, 'job');
    add(/(?:직업은|하던\s*일은)\s*([가-힣]{2,8}?)(?:이야|야|였어|이었|였지|$|\.)/, 'job');
    add(/(\d{4}년)?\s*(?:에\s*)?(?:돌아가셨|세상을\s*떠났|먼저\s*갔|작고)/, 'passed', 1, v => v || '예');
    add(/(\d{4})년(?:에|생)\s*(?:태어|생)/, 'born');
    add(/([가-힣]{2,6})에\s*(?:살았|살고|살아|사셨)/, 'lives');
  } else {
    add(/\b(?:hometown (?:is|was)|(?:is|was|were) from)\s+([A-Z][a-zA-Z]+(?:\s[A-Z][a-zA-Z]+)?)/, 'hometown');
    add(/\b(?:loved?|liked?|favou?rite (?:food )?(?:is|was))\s+([a-z][a-z ]{1,20}?)(?:[.,!]|$)/i, 'likes');
    add(/\bworked as (?:a |an )?([a-z][a-z ]{1,20}?)(?:[.,!]|$)/i, 'job');
    add(/\b(?:passed away|died)(?: in ((?:19|20)\d\d))?/i, 'passed', 1, v => v || 'yes');
    add(/\bborn in ((?:19|20)\d\d)/i, 'born');
    add(/\blived in ([A-Z][a-zA-Z]+)/, 'lives');
  }
  return out;
}

export function detectSignals(text: string, opts: { locale: Locale; known: KnownPerson[]; birthYear?: number; nowYear?: number }): Signal {
  const t = text.trim();
  const none: Signal = { kind: 'none', mentions: [], claims: [], quote: t };
  if (t.length < 6 || SMALL_RE.test(t) || HEALTH_RE.test(t)) return none;
  const ko = opts.locale === 'ko';
  const mentions: EntityMention[] = personMentions(t, opts.known, opts.locale);
  const place = ko ? parsePlace(t) : findPlaces(t).find(p => p.kind !== 'city')?.nameEn ?? findPlaces(t)[0]?.nameEn;
  if (place) mentions.push({ type: 'place', name: place, surface: place, at: Math.max(0, t.indexOf(place)) });
  let when: LifeTime | undefined;
  if (ko) {
    const y = parseYear(t, opts.birthYear, opts.nowYear);
    if (y.year) when = { year: y.year, era: eraLabel(y.year, 'ko') };
    else if (y.decade) when = { era: `${y.decade}년대` };
  } else {
    const m = /\b((?:19|20)\d\d)\b/.exec(t);
    const d = /\b(?:the )?((?:19|20)\d0)s\b/i.exec(t);
    if (m) when = { year: +m[1], era: eraLabel(+m[1], 'en') };
    else if (d) when = { era: `${d[1]}s` };
  }
  const season = (ko ? SEASON_KO : SEASON_EN).find(([re]) => re.test(t))?.[1];
  if (season) when = { ...when, season };
  if (when?.era) mentions.push({ type: 'era', name: when.era, surface: when.era, at: 0 });
  const ev = (ko ? EVENTS_KO : EVENTS_EN).find(([re]) => re.test(t));
  if (ev) mentions.push({ type: 'event', name: ev[1], surface: ev[1], at: Math.max(0, t.search(ev[0])) });

  const claims = claimsOf(t, mentions, opts.locale);
  const corrects = (ko ? CORRECTION_KO : CORRECTION_EN).test(t);
  if (corrects && when?.year) return { kind: 'correction', mentions, when, claims, quote: t, correction: { key: 'year', value: String(when.year) } };
  const past = ko ? pastKo(t) : PAST_EN.test(t);
  const substance = !!when || !!place || !!ev || mentions.some(m => m.type === 'person');
  if (claims.length) return { kind: 'fact', mentions, when, claims, quote: t };
  if (past && substance && t.length >= 10) return { kind: 'episode', mentions, when, claims, quote: t };
  return { ...none, mentions };
}
