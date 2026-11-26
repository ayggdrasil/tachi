// Korean text helpers for the Memory Book's offline interviewer/writer. Generic (no demo family names), always Korean.
import { findPlaces, type Place } from '../data/places';

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export const pickBy = <T,>(seed: string, arr: T[]): T => arr[hash(seed) % arr.length];

export function hasBatchim(word: string): boolean {
  const c = word.trim().slice(-1).charCodeAt(0);
  if (c < 0xac00 || c > 0xd7a3) return false;
  return (c - 0xac00) % 28 !== 0;
}
/** 은/는, 이/가, 을/를, 과/와, 으로/로 */
export function josa(word: string, pair: '은는' | '이가' | '을를' | '과와' | '이랑랑' | '으로로'): string {
  const b = hasBatchim(word);
  const map: Record<typeof pair, [string, string]> = { 은는: ['은', '는'], 이가: ['이', '가'], 을를: ['을', '를'], 과와: ['과', '와'], 이랑랑: ['이랑', '랑'], 으로로: ['으로', '로'] };
  return word + (b ? map[pair][0] : map[pair][1]);
}

// ── ages & years ────────────────────────────────────────────────────────────
const TENS: Record<string, number> = { 열: 10, 스물: 20, 스무: 20, 서른: 30, 마흔: 40, 쉰: 50, 예순: 60, 일흔: 70, 여든: 80, 아흔: 90 };
const ONES: Record<string, number> = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 };
const T_ALT = Object.keys(TENS).join('|'), O_ALT = Object.keys(ONES).sort((a, b) => b.length - a.length).join('|');
const AGE_RE = new RegExp(`(?:(${T_ALT})\\s*)?(${O_ALT})?\\s*살`);
/** spoken ages without 살: '스물셋에', '서른 무렵', '열여덟 때' (tens word required, so '한 번에' never matches) */
const AGE_BARE_RE = new RegExp(`(?<![가-힣])(${T_ALT})\\s*(${O_ALT})?\\s*(?:에|때|무렵|쯤|이었|이던|적)`);

/** '스무 살', '열여덟 살', '서른다섯 살', '25살' → age */
export function parseAge(text: string): number | undefined {
  const d = text.match(/(?<!\d)(\d{1,2})\s*살/);
  if (d) return +d[1];
  const m = text.match(AGE_RE);
  if (m && (m[1] || m[2])) {
    const n = (m[1] ? TENS[m[1]] : 0) + (m[2] ? ONES[m[2]] : 0);
    if (n > 0) return n;
  }
  const b = text.match(AGE_BARE_RE);
  if (b) return TENS[b[1]] + (b[2] ? ONES[b[2]] : 0);
  return undefined;
}

/** First explicit year in the text: '1975년', '75년', '1970년대' (decade → year undefined, decade returned). */
export function parseYear(text: string, birthYear?: number, nowYear = new Date().getFullYear()): { year?: number; decade?: number } {
  let m = text.match(/(?<!\d)(19[2-9]\d|20[0-2]\d)\s*년(?!\s*대)/);
  if (m) return { year: +m[1] };
  m = text.match(/(?<!\d)(19[2-9]\d|20[0-2]\d)\s*년\s*대/);
  if (m) return { decade: Math.floor(+m[1] / 10) * 10 };
  m = text.match(/(?<!\d)([2-9]\d)\s*년\s*대/);
  if (m) return { decade: 1900 + +m[1] };
  m = text.match(/(?<!\d)([3-9]\d)\s*년(?!\s*(?:전|동안|간|만|째|대))/);
  if (m) return { year: 1900 + +m[1] };
  const age = parseAge(text);
  if (age && birthYear && age < 100) {
    const y = birthYear + age;
    if (y <= nowYear) return { year: y };
  }
  return {};
}

// ── places & people ────────────────────────────────────────────────────────
const REGIONS = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '수원', '전주', '청주', '춘천', '강릉', '포항', '목포', '여수', '마산', '진주',
  '안동', '군산', '제주', '경주', '평양', '개성', '함흥', '원산', '신의주', '강원도', '충청도', '전라도', '경상도', '황해도', '함경도', '평안도', '경기도',
  '충남', '충북', '전남', '전북', '경남', '경북', '만주', '일본', '미국', '독일', '중동', '사우디', '베트남'];

/** The words the speaker actually used for a gazetteer place (never the canonical name: '명동' must not become '명동성당'). */
function literalName(p: Place, text: string): string | undefined {
  return [p.name, ...p.aliases].filter(n => text.includes(n)).sort((a, b) => b.length - a.length)[0];
}

export function parsePlace(text: string): string | undefined {
  const g = findPlaces(text);
  const specific = g.find(p => p.kind !== 'city') ?? g[0];
  const said = specific ? literalName(specific, text) : undefined;
  if (said) return said;
  let best: { name: string; at: number } | undefined;
  for (const r of REGIONS) { const i = text.indexOf(r); if (i >= 0 && (!best || i < best.at)) best = { name: r, at: i }; }
  if (best) return best.name;
  const town = text.match(/([가-힣]{1,4}(?:리|면|읍|군|동|마을))\s*(?:에서|에|이|가|은|는|으로|사람)/);
  return town && !/^(어디|그|이|저|우리)/.test(town[1]) ? town[1] : undefined;
}

const RELATIONS = ['어머니', '아버지', '엄마', '아빠', '할머니', '할아버지', '외할머니', '외할아버지', '언니', '오빠', '누나', '형', '동생', '남동생', '여동생',
  '남편', '아내', '집사람', '영감', '신랑', '색시', '큰딸', '작은딸', '막내딸', '딸', '큰아들', '작은아들', '막내아들', '아들', '며느리', '사위', '손자', '손녀',
  '시어머니', '시아버지', '장모님', '장인어른', '친정어머니', '이모', '고모', '삼촌', '외삼촌', '선생님', '친구', '동창', '이웃', '사장님', '형님'];
const RELATION_RE = new RegExp(`(?<![가-힣])(${RELATIONS.sort((a, b) => b.length - a.length).join('|')})(?=[이가은는을를랑하와과도의께한에들]|\\s|,|\\.|$)`, 'g');

/** Relation words and '○○ 씨 / ○○이' style names mentioned, de-duplicated in order. */
export function parsePeople(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(RELATION_RE)) {
    const w = m[1] === '엄마' ? '어머니' : m[1] === '아빠' ? '아버지' : m[1];
    if (!out.includes(w)) out.push(w);
  }
  for (const m of text.matchAll(/([가-힣]{2,3})\s*(?:씨|선생|언니|오빠|형|누나)(?=[이가은는을를랑하와과도의께에]|\s|$)/g)) {
    const n = m[1];
    if (!/^(그|저|이|우리|옆집|아는)/.test(n) && !out.includes(n)) out.push(n);
  }
  return out.slice(0, 8);
}

const FEELING = /(좋았|기뻤|행복|즐거|재밌|재미있|신났|웃|슬펐|서러|힘들|무서|떨렸|설레|그립|보고 싶|고마|미안|속상|뿌듯|자랑|눈물|울었|아쉬|서운|억울|창피|부끄|감사|편했|외로)/;
export const hasFeeling = (text: string): boolean => FEELING.test(text);
export const hasWhen = (text: string, birthYear?: number): boolean =>
  !!parseYear(text, birthYear).year || !!parseYear(text, birthYear).decade || /(어릴|어렸|젊었|처녀|총각|학교 다닐|시집|장가|결혼하고|전쟁|해방|피난|그해|그 해|봄|여름|가을|겨울|설날|추석|살 때|살 무렵|시절)/.test(text);
export const hasWho = (text: string): boolean => parsePeople(text).length > 0 || /(혼자|식구|가족|우리 집|동네 사람|다 같이|같이)/.test(text);
export const hasWhere = (text: string): boolean => !!parsePlace(text) || /(집에서|학교|시장|논|밭|바닷가|공장|회사|가게|부엌|마당|교회|절|산|강가|냇가|읍내|서울로|고향)/.test(text);

/** "몰라", "기억 안 나" — a non-answer. */
export const isNonAnswer = (text: string): boolean => {
  const t = text.trim();
  return t.length <= 14 && /(몰라|모르겠|기억\s*(이\s*)?안|생각\s*(이\s*)?안|글쎄|없어|없었|패스|넘어가|다음)/.test(t);
};
export const wantsToStop = (text: string): boolean => /(그만|여기까지|다음에|피곤|힘들어|나중에 할|오늘은 됐)/.test(text.trim()) && text.trim().length <= 24;

/** Light cleanup of a spoken (STT) answer for the page: fillers, repeated words, spacing, end punctuation. */
export function tidySpoken(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  t = t.replace(/(^|\s)(음+|어+|아+|그+|저기|뭐냐|있잖아)(?=[\s,.]|$)[,.]?/g, '$1').replace(/\s+/g, ' ').trim();
  t = t.replace(/(\S+)( \1){1,}/g, '$1');
  if (t && !/[.!?…'"”」)]$/.test(t)) t += '.';
  return t;
}

/** Split into sentences (Korean endings + punctuation). */
export function sentences(text: string): string[] {
  return text.split(/(?<=[.!?…])\s+|(?<=[다요죠지네])\s+(?=[가-힣])/).map(s => s.trim()).filter(Boolean);
}

/** A word worth echoing back: a person first (warmer), else a place. */
export function echoKeyword(text: string): { word: string; kind: 'person' | 'place' } | undefined {
  const people = parsePeople(text).filter(p => p !== '친구' || /친구/.test(text));
  if (people.length) return { word: people[0], kind: 'person' };
  const place = parsePlace(text);
  if (place) return { word: place, kind: 'place' };
  return undefined;
}
