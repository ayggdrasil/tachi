// A page told in a few sentences (after the reply, by the LLM). ARCHITECTURE §4: every sentence cites the evidence it
// rests on, and the server checks it: cited ids must be this page's evidence for THIS audience, and every number in the
// sentence (a year, an age) must appear in what it cites. Family get their own telling, written from family-visible
// evidence only — never a trimmed copy of hers.
import type { BrainPage, PageNarrative, TimelineEntry } from '../../shared/memoryBrain';
import type { Locale } from '../../shared/types';
import { HEALTH_RE } from './signals';

export interface NarrativeInput { page: Pick<BrainPage, 'slug' | 'type' | 'title' | 'relation'>; entries: TimelineEntry[]; level: 'all' | 'kin'; seniorName: string }

const MAX_SENTENCES = 3;
const MAX_ENTRIES = 40;
const entryText = (e: TimelineEntry) => [e.summary, e.quote, e.when?.year, e.when?.era, e.when?.season, e.claim?.value].filter(x => x !== undefined && x !== '').join(' ');

export function narrativePrompt(i: NarrativeInput, locale: Locale): { system: string; user: string } {
  const list = i.entries.slice(-MAX_ENTRIES).map(e => `[${e.id}] ${e.summary}${e.quote ? ` — "${e.quote.slice(0, 120)}"` : ''}${e.when?.year ? ` (${e.when.year})` : ''}`).join('\n');
  const who = i.page.type === 'self' ? i.seniorName : i.page.title;
  if (locale === 'ko') {
    return {
      system: [
        `어르신(${i.seniorName})의 기억 뇌 페이지를 1~3문장으로 따뜻하고 담백하게 정리하세요. 해요체로, 어르신은 "어머님"이라고 불러요.`,
        '규칙: 아래 근거에 있는 사실만 써요. 근거에 없는 날짜·숫자·이름·감정은 쓰지 마세요. 건강 이야기는 쓰지 마세요.',
        '모든 문장에 그 문장이 기대는 근거 번호를 cites로 달아요(하나 이상).',
        '반드시 JSON 객체 하나만 출력하세요. 스키마: {"sentences":[{"text":"...","cites":[3,7]}]}',
      ].join('\n'),
      user: `[페이지] ${who}${i.page.relation ? ` (${i.page.relation})` : ''} · ${i.page.type}\n[근거]\n${list}`,
    };
  }
  return {
    system: [
      `Summarise this page of ${i.seniorName}'s memory brain in 1–3 warm, plain sentences. Call her "Mom".`,
      'Rules: only facts in the evidence below; no dates, numbers, names or feelings that are not there; nothing about health.',
      'Every sentence cites the evidence ids it rests on (at least one).',
      'Output exactly one JSON object. Schema: {"sentences":[{"text":"...","cites":[3,7]}]}',
    ].join('\n'),
    user: `[Page] ${who}${i.page.relation ? ` (${i.page.relation})` : ''} · ${i.page.type}\n[Evidence]\n${list}`,
  };
}

/** Keep the sentences the evidence supports; undefined when none survive. */
export function verifyNarrative(raw: unknown, entries: TimelineEntry[]): { sentences: PageNarrative['sentences']; dropped: { text: string; why: string }[] } | undefined {
  const byId = new Map(entries.map(e => [e.id, e]));
  const j = (raw && typeof raw === 'object' ? raw : {}) as { sentences?: unknown };
  const dropped: { text: string; why: string }[] = [];
  const sentences: PageNarrative['sentences'] = [];
  for (const s of Array.isArray(j.sentences) ? j.sentences : []) {
    const text = typeof (s as { text?: unknown })?.text === 'string' ? String((s as { text: string }).text).replace(/\s+/g, ' ').trim() : '';
    const cites = Array.isArray((s as { cites?: unknown })?.cites) ? [...new Set(((s as { cites: unknown[] }).cites).filter((c): c is number => Number.isInteger(c)))] : [];
    if (text.length < 4 || text.length > 220) { dropped.push({ text, why: 'length' }); continue; }
    if (!cites.length) { dropped.push({ text, why: 'no citation' }); continue; }
    if (cites.some(c => !byId.has(c))) { dropped.push({ text, why: 'cites evidence this audience may not see (or none at all)' }); continue; }
    if (HEALTH_RE.test(text)) { dropped.push({ text, why: 'health' }); continue; }
    const cited = cites.map(c => entryText(byId.get(c)!)).join(' ');
    const numbers = text.match(/\d{2,4}/g) ?? [];
    const bad = numbers.find(n => !cited.includes(n));
    if (bad) { dropped.push({ text, why: `the number ${bad} is not in what it cites` }); continue; }
    sentences.push({ text, cites });
    if (sentences.length >= MAX_SENTENCES) break;
  }
  return sentences.length ? { sentences, dropped } : undefined;
}

/** Shown only while no correction arrived after it was written (a corrected year must never be told the old way). */
export function narrativeShown(n: PageNarrative | undefined, entries: TimelineEntry[]): PageNarrative | undefined {
  if (!n) return undefined;
  return entries.some(e => e.id > n.basedOn && e.corrects) ? undefined : n;
}
