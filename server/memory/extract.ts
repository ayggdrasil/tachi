// The LLM pass over one of her messages (after the reply). ARCHITECTURE §4: no fact without evidence.
//   · every item carries a quote; the quote must be HER words, verbatim, and the item's value must be inside it
//   · the rules are the floor: the LLM only adds what they missed, never removes or overrides
//   · health never enters (the quote or value mentions it → dropped); small talk yields nothing
import type { ClaimKey } from '../../shared/memoryBrain';
import type { Locale } from '../../shared/types';
import { HEALTH_RE, NOT_NAMES } from './signals';
import { relationOf } from './text';

export type ExtractedItem =
  | { type: 'person'; name: string; relation?: string; quote: string }
  | { type: 'place'; name: string; quote: string }
  | { type: 'event'; name: string; year?: number; quote: string }
  | { type: 'claim'; about: string; key: ClaimKey; value: string; quote: string };

export interface ExtractionCheck { kept: ExtractedItem[]; dropped: { item: unknown; why: string }[] }

const CLAIM_KEYS: ClaimKey[] = ['hometown', 'likes', 'job', 'born', 'passed', 'lives', 'trait'];
const norm = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
const PARTICLE = /(이랑|하고|에서|으로|에게|한테|이는|이가|이도|이를|이야|이|가|은|는|을|를|에|랑|의|도|로|와|과)$/;
const inQuote = (v: string, q: string) => { const a = norm(v).toLowerCase(); const b = norm(q).toLowerCase(); return !!a && (b.includes(a) || b.includes(a.replace(PARTICLE, ''))); };

export function extractionPrompt(text: string, o: { locale: Locale; known: { name: string; relation?: string }[]; already: string[] }): { system: string; user: string } {
  const known = o.known.slice(0, 30).map(k => (k.relation ? `${k.name}(${k.relation})` : k.name)).join(', ') || (o.locale === 'ko' ? '(없음)' : '(none)');
  if (o.locale === 'ko') {
    return {
      system: [
        '당신은 어르신의 말에서 기억할 사실만 골라내는 도우미예요. 어르신 본인을 "self"라고 불러요.',
        '규칙: 문장에 실제로 있는 것만 뽑아요. 추측하지 마세요. 모든 항목의 quote는 어르신 말에서 그대로 복사한 부분이어야 하고, 이름·값은 그 quote 안에 그대로 있어야 해요.',
        '건강(약, 혈압, 병원, 잠, 통증)은 절대 뽑지 마세요. 인사·잡담이면 빈 배열을 돌려줘요. 이미 찾은 것은 다시 뽑지 마세요.',
        'claim key는 hometown(고향), likes(좋아한 것), job(직업), born(태어난 해), passed(돌아가신 해), lives(사는 곳), trait(성품) 중 하나예요.',
        '반드시 JSON 객체 하나만 출력하세요.',
        '스키마: {"people":[{"name":"...","relation":"친구","quote":"..."}],"places":[{"name":"...","quote":"..."}],"events":[{"name":"소풍","year":1965,"quote":"..."}],"claims":[{"about":"self 또는 사람 이름","key":"likes","value":"...","quote":"..."}]}',
      ].join('\n'),
      user: `[아는 사람] ${known}\n[이미 찾은 것] ${o.already.join(', ') || '(없음)'}\n[어르신 말] ${text}`,
    };
  }
  return {
    system: [
      'You pick out only the facts worth remembering from what an older woman said. She is "self".',
      'Rules: only what the message actually says; never guess. Every item\'s quote is copied verbatim from her words, and the name/value appears inside that quote.',
      'Never extract health (pills, blood pressure, hospital, sleep, pain). Small talk → empty arrays. Do not repeat what was already found.',
      'claim key is one of hometown, likes, job, born (year), passed (year), lives, trait.',
      'Output exactly one JSON object.',
      'Schema: {"people":[{"name":"...","relation":"friend","quote":"..."}],"places":[{"name":"...","quote":"..."}],"events":[{"name":"picnic","year":1965,"quote":"..."}],"claims":[{"about":"self or a person\'s name","key":"likes","value":"...","quote":"..."}]}',
    ].join('\n'),
    user: `[People she knows] ${known}\n[Already found] ${o.already.join(', ') || '(none)'}\n[Her words] ${text}`,
  };
}

/** Keep only what her words support. `already`: names and 'subject|key' the rules found (never repeated). */
export function verifyExtraction(raw: unknown, text: string, o: { already: string[]; nowYear: number; known?: string[] }): ExtractionCheck {
  const out: ExtractionCheck = { kept: [], dropped: [] };
  const j = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const her = norm(text);
  const already = new Set(o.already.map(a => norm(a).toLowerCase()));
  const known = new Set((o.known ?? []).map(k => norm(k)));
  const drop = (item: unknown, why: string) => { out.dropped.push({ item, why }); };
  const quoteOk = (item: Record<string, unknown>): string | undefined => {
    const q = typeof item.quote === 'string' ? norm(item.quote) : '';
    if (q.length < 2 || q.length > 160) { drop(item, 'no quote'); return undefined; }
    if (!her.includes(q)) { drop(item, 'quote is not her words'); return undefined; }
    if (HEALTH_RE.test(q)) { drop(item, 'health'); return undefined; }
    return q;
  };
  const list = (k: string) => (Array.isArray(j[k]) ? (j[k] as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);
  const str = (v: unknown, max: number) => (typeof v === 'string' && norm(v) && norm(v).length <= max ? norm(v) : undefined);

  for (const p of list('people')) {
    const q = quoteOk(p); if (!q) continue;
    const name = str(p.name, 20)?.replace(PARTICLE, '');
    if (!name || name.length < 2 || NOT_NAMES.has(name)) { drop(p, 'not a name'); continue; }
    if (!inQuote(name, q)) { drop(p, 'name not in the quote'); continue; }
    if (already.has(name.toLowerCase())) { drop(p, 'the rules found it'); continue; }
    const rel = str(p.relation, 10);
    out.kept.push({ type: 'person', name, ...(rel ? { relation: relationOf(rel) ?? rel } : {}), quote: q });
  }
  for (const p of list('places')) {
    const q = quoteOk(p); if (!q) continue;
    const name = str(p.name, 30)?.replace(PARTICLE, '');
    if (!name || name.length < 2) { drop(p, 'no name'); continue; }
    if (!inQuote(name, q)) { drop(p, 'name not in the quote'); continue; }
    if (already.has(name.toLowerCase())) { drop(p, 'the rules found it'); continue; }
    out.kept.push({ type: 'place', name, quote: q });
  }
  for (const e of list('events')) {
    const q = quoteOk(e); if (!q) continue;
    const name = str(e.name, 16);
    if (!name || name.length < 2) { drop(e, 'no name'); continue; }
    if (!inQuote(name.slice(0, 2), q)) { drop(e, 'event not in the quote'); continue; }
    if (already.has(name.toLowerCase())) { drop(e, 'the rules found it'); continue; }
    const y = typeof e.year === 'number' && Number.isInteger(e.year) && e.year >= 1900 && e.year <= o.nowYear ? e.year : undefined;
    const yearSaid = y !== undefined && (q.includes(String(y)) || q.includes(`${y % 100}년`));
    out.kept.push({ type: 'event', name, ...(yearSaid ? { year: y } : {}), quote: q });
  }
  for (const c of list('claims')) {
    const q = quoteOk(c); if (!q) continue;
    const key = CLAIM_KEYS.find(k => k === c.key);
    const value = str(c.value, 30);
    const about = str(c.about, 20)?.replace(PARTICLE, '') ?? 'self';
    if (!key || !value) { drop(c, 'not a claim'); continue; }
    if (!inQuote(value, q)) { drop(c, 'value not in the quote'); continue; }
    if (HEALTH_RE.test(value)) { drop(c, 'health'); continue; }
    // who it is about must be in her message (often the clause before) or someone she knows; the value must be in the quote
    if (about !== 'self' && !inQuote(about, her) && !known.has(about)) { drop(c, 'who it is about is not in her words'); continue; }
    if (already.has(`${about}|${key}`.toLowerCase())) { drop(c, 'the rules found it'); continue; }
    out.kept.push({ type: 'claim', about, key, value, quote: q });
  }
  out.kept = out.kept.slice(0, 8);
  return out;
}
