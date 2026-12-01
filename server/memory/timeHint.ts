// "When" in a recall question → a range of years: '1988년', '80년대', 'in the 1980s', and the ones that need her age
// ('어렸을 때', '처녀 때', '젊었을 때', 'when I was young'). Used to prefer memories from that time, never to invent one.

export interface TimeRange { from: number; to: number; /** said as a number ('1988', '80년대'), not a stage of life */ explicit: boolean; label: string }

const STAGES: { re: RegExp; from: number; to: number }[] = [
  { re: /어렸을\s*때|어릴\s*적|어릴\s*때|어린\s*시절|꼬마\s*때|\bas a (?:child|kid|little girl)\b|\bchildhood\b|\bwhen i was (?:little|small|a child|a kid)\b/i, from: 0, to: 12 },
  { re: /학교\s*다닐\s*때|학창\s*시절|처녀\s*(?:때|시절)|소녀\s*(?:때|시절)|\bat school\b|\bas a (?:girl|teenager)\b|\bwhen i was a girl\b/i, from: 7, to: 24 },
  { re: /젊었을\s*때|젊을\s*때|젊은\s*시절|한창\s*때|\bwhen (?:i|we) (?:was|were) young\b|\bin my youth\b/i, from: 18, to: 40 },
  { re: /나이\s*들어서|늘그막|요즘\s*들어|\bin my old age\b|\blately\b/i, from: 60, to: 120 },
];

export function timeHint(text: string, o: { birthYear?: number; nowYear?: number } = {}): TimeRange | undefined {
  const now = o.nowYear ?? new Date().getFullYear();
  const year = /(?<!\d)(19[0-9]{2}|20[0-4][0-9])\s*년(?!대)/.exec(text) ?? /\bin (19[0-9]{2}|20[0-4][0-9])\b/i.exec(text);
  if (year) { const y = Number(year[1]); return { from: y, to: y, explicit: true, label: year[0].trim() }; }
  const decade = /(?<!\d)(?:(19|20)?([0-9])0)\s*년대/.exec(text) ?? /\b(?:the\s+)?(19|20)?([0-9])0'?s\b/i.exec(text);
  if (decade) {
    const century = decade[1] ? Number(decade[1]) * 100 : (Number(decade[2]) >= 3 ? 1900 : 2000);
    const from = century + Number(decade[2]) * 10;
    if (from <= now) return { from, to: from + 9, explicit: true, label: decade[0].trim() };
  }
  if (o.birthYear) {
    for (const s of STAGES) {
      const m = s.re.exec(text);
      if (m) return { from: o.birthYear + s.from, to: Math.min(now, o.birthYear + s.to), explicit: false, label: m[0].trim() };
    }
  }
  return undefined;
}

export const inRange = (year: number | undefined, r: TimeRange) => year !== undefined && year >= r.from && year <= r.to;
