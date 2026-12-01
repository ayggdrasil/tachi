// GBrain page markdown: frontmatter, executive summary, compiled truth, open threads, the `---` line, then the
// append-only timeline (`- **YYYY-MM-DD** | Source — Summary. "her words" [id]`). Used by the explorer and the mirror.
import type { BrainLink, BrainPage, TimelineEntry } from '../../shared/memoryBrain';
import type { Locale } from '../../shared/types';
import { mt, type MKey } from './text';

const GBRAIN_TYPE: Record<BrainPage['type'], string> = {
  self: 'person', person: 'person', place: 'concept', era: 'concept', event: 'concept', topic: 'concept', memory: 'note', source: 'note',
};
const yaml = (v: unknown) => JSON.stringify(v);

export interface RenderOptions { locale: Locale; /** slug prefix for links (the mirror's 'tachi/') */ linkPrefix?: string }

export function renderMarkdown(p: BrainPage, timeline: TimelineEntry[], links: { out: BrainLink[]; in: BrainLink[] }, o: RenderOptions): string {
  const pre = o.linkPrefix ? `${o.linkPrefix.replace(/\/$/, '')}/` : '';
  const fm: [string, unknown][] = [
    ['title', p.title], ['type', GBRAIN_TYPE[p.type]], ['tachi_kind', p.type === 'self' ? 'self' : p.type],
    ['aliases', p.aliases.length ? p.aliases : undefined], ['relation', p.relation], ['tachi_memory_id', p.memoryId],
    ['updated_at', p.updatedAt], ['tags', ['tachi-memory-brain']],
  ];
  const head = `---\n${fm.filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}: ${yaml(v)}`).join('\n')}\n---\n`;
  const cite = (ids: number[]) => (ids.length ? ' ' + ids.slice(0, 4).map(i => `[${i}]`).join('') : '');
  const body: string[] = [`# ${p.title}`, ''];
  if (p.summary) body.push(`> ${p.summary}`, '');
  if (p.narrative?.sentences.length) body.push(p.narrative.sentences.map(s => `${s.text}${cite(s.cites)}`).join(' '), '');
  for (const s of p.compiled) {
    body.push(`## ${s.heading}`, '');
    for (const l of s.lines) body.push(`- ${l.ref ? `[${l.text}](${pre}${l.ref})` : l.text}${cite(l.cites)}`);
    body.push('');
  }
  const open = p.threads.filter(t => !t.resolvedAt);
  if (open.length && p.type !== 'self') {
    body.push(`## ${mt(o.locale, 'h.threads')}`, '');
    for (const t of open) body.push(`- [ ] ${t.question}`);
    body.push('');
  }
  const seeAlso = [...links.out.map(l => l.to), ...links.in.map(l => l.from)].filter((s, i, a) => a.indexOf(s) === i && s !== p.slug);
  if (seeAlso.length) body.push(`<!-- links: ${seeAlso.map(s => pre + s).join(' ')} -->`, '');
  body.push('---', '');
  for (const e of timeline) body.push(timelineLine(e, o.locale));
  return head + body.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

export function timelineLine(e: TimelineEntry, locale: Locale): string {
  const date = e.toldAt.slice(0, 10);
  const src = mt(locale, `src.${e.source.kind}` as MKey) + (e.method === 'llm' ? ` · ${mt(locale, 'src.llm')}` : '');
  const summary = e.summary.replace(/[.。]\s*$/, '');
  const quote = e.quote && !e.summary.includes(e.quote) ? ` “${e.quote}”` : '';
  return `- **${date}** | ${src} — ${summary}.${quote} [${e.id}]`;
}
