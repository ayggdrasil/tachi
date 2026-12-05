// Data portability (ARCHITECTURE §6): the memory brain as a bundle of GBrain-format markdown, one file per page.
// The pages are exactly what the person downloading may see in /brain: her whole brain for her (and the Director),
// the family projection for a family member — the same rendering, so an export can never show more than the screen.
//   <slug>.md       one page (frontmatter, summary, compiled truth, `---`, timeline); the path minus `.md` is its slug
//   links.json      the typed links between pages (GBrain link type + Tachi relation)
//   manifest.json   what this is: format, scope, when, counts
//   README.md       the same, for a person
import type { Locale } from '../../shared/types';
import { zip } from '../util/zip';
import { brainLinkType, fullSlug, type GbrainPage } from './format';

export type ExportScope = 'all' | 'family';

export interface ExportMeta { scope: ExportScope; seniorName: string; locale: Locale; at: Date }

export interface GbrainBundle { name: string; zip: Buffer; pages: number; links: number }

const TYPES = ['self', 'person', 'place', 'era', 'event', 'memory', 'topic', 'source'] as const;
const LABEL: Record<Locale, Record<(typeof TYPES)[number], string>> = {
  ko: { self: '본인', person: '사람', place: '장소', era: '시절', event: '일', memory: '기억', topic: '주제', source: '정리 기록' },
  en: { self: 'self', person: 'people', place: 'places', era: 'eras', event: 'events', memory: 'memories', topic: 'topics', source: 'maintenance reports' },
};

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function gbrainBundle(pages: GbrainPage[], meta: ExportMeta): GbrainBundle {
  const files = pages.map(p => ({ path: `${fullSlug('', p.slug)}.md`, data: p.content }));
  const links = pages.flatMap(p => p.links.map(l => ({
    from: fullSlug('', p.slug), to: fullSlug('', l.to), type: brainLinkType(l.type, l.context), tachi_type: l.type, context: l.context,
  })));
  const counts: Record<string, number> = {};
  for (const p of pages) counts[p.type] = (counts[p.type] ?? 0) + 1;
  const manifest = {
    format: 'gbrain-markdown', version: 1, generator: 'tachi',
    scope: meta.scope, senior: meta.seniorName, exported_at: meta.at.toISOString(), locale: meta.locale,
    pages: pages.length, links: links.length, page_types: counts,
  };
  files.push(
    { path: 'links.json', data: JSON.stringify(links, null, 2) + '\n' },
    { path: 'manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' },
    { path: 'README.md', data: readme(meta, pages.length, links.length, counts) },
  );
  const day = `${meta.at.getFullYear()}${pad(meta.at.getMonth() + 1)}${pad(meta.at.getDate())}`;
  return { name: `tachi-brain-${meta.scope}-${day}.zip`, zip: zip(files, meta.at), pages: pages.length, links: links.length };
}

function readme(m: ExportMeta, pages: number, links: number, counts: Record<string, number>): string {
  const types = TYPES.filter(t => counts[t]).map(t => `${LABEL[m.locale][t]} ${counts[t]}`).join(', ');
  if (m.locale === 'ko') {
    return [
      `# ${m.seniorName} 님의 기억 뇌`, '',
      `- 내려받은 때: ${stamp(m.at)}`,
      `- 담긴 범위: ${m.scope === 'all' ? `전체 (${m.seniorName} 님과 타치의 대화에서 나온 내용까지)` : `가족에게 공유된 기억만 (${m.seniorName} 님과 타치의 대화는 들어 있지 않아요)`}`,
      `- 페이지 ${pages}개${types ? `: ${types}` : ''}`,
      `- 연결 ${links}개`, '',
      '## 형식 (GBrain)', '',
      '페이지 하나가 마크다운 파일 하나예요. 파일 경로에서 `.md`를 뺀 것이 페이지 이름(slug)이에요. 예: `people/박영수.md` → `people/박영수`.', '',
      '- 맨 위 `---` 사이: 페이지 정보(frontmatter). 제목, 종류, 다른 이름, 관계 같은 것.',
      '- 그 아래: 한 줄 요약과, 근거가 바뀔 때마다 다시 쓰는 정리.',
      '- 가운데 `---` 줄 아래: 추가만 되는 근거 기록. 줄마다 날짜, 출처, 요약, 하신 말씀, 근거 번호가 있어요.',
      '- `links.json`: 페이지 사이의 연결. GBrain 연결 종류(`type`)와 타치의 관계(`tachi_type`, `context`).',
      '- `manifest.json`: 이 묶음의 정보(범위, 때, 개수).', '',
      'GBrain에 넣으려면 파일마다 같은 이름의 페이지로 쓰고(`put_page`), `links.json`의 연결을 더하면(`add_link`) 돼요.', '',
    ].join('\n');
  }
  return [
    `# ${m.seniorName}'s memory brain`, '',
    `- Exported: ${stamp(m.at)}`,
    `- Scope: ${m.scope === 'all' ? `everything (including what came from ${m.seniorName}'s conversations with Tachi)` : `only memories shared with the family (no conversations between ${m.seniorName} and Tachi)`}`,
    `- ${pages} pages${types ? `: ${types}` : ''}`,
    `- ${links} links`, '',
    '## Format (GBrain)', '',
    'One page is one markdown file. Its path without `.md` is the page slug, e.g. `people/park-youngsoo.md` → `people/park-youngsoo`.', '',
    '- Between the first `---` lines: frontmatter (title, type, aliases, relation, …).',
    '- Below it: a one-line summary and the compiled truth, rewritten whenever the evidence changes.',
    '- Below the middle `---` line: the append-only timeline. Each line has a date, the source, a summary, her words and an evidence number.',
    '- `links.json`: typed links between pages (GBrain link `type`, Tachi `tachi_type` and `context`).',
    '- `manifest.json`: what this bundle is (scope, time, counts).', '',
    'To load it into GBrain, write each file as the page of the same slug (`put_page`), then add the links in `links.json` (`add_link`).', '',
  ].join('\n');
}
