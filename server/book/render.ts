// Manuscript → book. composeManuscript() orders the stories; renderBookHtml() prints them as an A5 book
// (cover, dedication, contents, chapter openers, stories with photos and pull quotes, timeline, people, family letters, colophon).
// The same HTML is the family's preview (screen mode) and the printer's PDF (Chromium, preferCSSPageSize).
import {
  CHAPTERS, formatKoDate, occasionByKey,
  type BookLetter, type BookMember, type BookPhoto, type BookProject, type BookQuestion, type BookStory, type ChapterKey,
} from '../../shared/book';

export interface Manuscript {
  chapters: { key: ChapterKey; title: string; subtitle: string; stories: BookStory[] }[];
  timeline: { year: number; title: string }[];
  people: { name: string; titles: string[] }[];
  storyCount: number;
  overflow: number;   // stories beyond the plan's maxStories (the family should choose)
}

export function composeManuscript(stories: BookStory[], maxStories = Infinity): Manuscript {
  const visible = stories.filter(s => !s.hidden);
  const chapters = CHAPTERS.map(c => ({
    key: c.key, title: c.title, subtitle: c.subtitle,
    stories: visible.filter(s => s.chapter === c.key).sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.createdAt.localeCompare(b.createdAt)),
  })).filter(c => c.stories.length);
  const ordered = chapters.flatMap(c => c.stories);
  const timeline = ordered.filter(s => s.year).map(s => ({ year: s.year!, title: s.title })).sort((a, b) => a.year - b.year);
  const peopleMap = new Map<string, string[]>();
  for (const s of ordered) for (const p of s.people) { const l = peopleMap.get(p) ?? []; if (!l.includes(s.title)) l.push(s.title); peopleMap.set(p, l); }
  const people = [...peopleMap].map(([name, titles]) => ({ name, titles })).sort((a, b) => b.titles.length - a.titles.length || a.name.localeCompare(b.name, 'ko'));
  return { chapters, timeline, people, storyCount: ordered.length, overflow: Math.max(0, ordered.length - maxStories) };
}

const esc = (s: string | number | undefined): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const paras = (body: string): string => body.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
const NUM_KO = ['', '첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째', '일곱째', '여덟째', '아홉째', '열째'];

export interface RenderInput {
  project: BookProject;
  stories: BookStory[];
  photos: BookPhoto[];
  letters: BookLetter[];
  members: BookMember[];
  questions: BookQuestion[];
  maxStories?: number;
  /** 'screen' = paper sheets on a grey desk (preview); 'print' = bare pages for the PDF */
  mode: 'screen' | 'print';
  /** prefix for asset URLs (PDF renderer uses http://book.local) */
  assetBase?: string;
  draftLabel?: boolean;
}

export function renderBookHtml(r: RenderInput): string {
  const { project: p } = r;
  const ms = composeManuscript(r.stories, r.maxStories);
  const photo = new Map(r.photos.map(x => [x.id, x]));
  const memberName = new Map(r.members.map(m => [m.id, m]));
  const occ = occasionByKey(p.occasion);
  const asset = (u: string) => (r.assetBase && u.startsWith('/') ? r.assetBase + u : u);
  const dateLine = p.occasionDate ? formatKoDate(p.occasionDate).replace(/ \(.\)$/, '') : formatKoDate(p.createdAt.slice(0, 10)).replace(/ \(.\)$/, '');
  const askers = [...new Set(r.questions.filter(q => q.askedBy && q.status === 'answered').map(q => memberName.get(q.askedBy!)?.name).filter(Boolean))] as string[];

  const toc = ms.chapters.map((c, i) => `
      <li><span class="toc-ch">${esc(NUM_KO[i + 1] ?? `${i + 1}`)} 이야기 · ${esc(c.title)}</span>
        <ol>${c.stories.map(s => `<li>${esc(s.title)}</li>`).join('')}</ol></li>`).join('');

  const chapters = ms.chapters.map((c, i) => `
    <section class="page chapter-open">
      <p class="ch-num">${esc(NUM_KO[i + 1] ?? `${i + 1}`)} 이야기</p>
      <h1 class="ch-title">${esc(c.title)}</h1>
      <p class="ch-sub">${esc(c.subtitle)}</p>
    </section>
    ${c.stories.map(s => {
      const meta = [s.year ? `${s.year}년` : '', s.place ?? ''].filter(Boolean).join(' · ');
      const figs = s.photoIds.map(id => photo.get(id)).filter(Boolean).map(ph => `
        <figure><img src="${esc(asset(ph!.url))}" alt="${esc(ph!.caption ?? s.title)}">${ph!.caption ? `<figcaption>${esc(ph!.caption)}${ph!.year ? ` · ${ph!.year}년` : ''}</figcaption>` : ''}</figure>`).join('');
      const q = r.questions.find(x => x.id === s.questionId);
      const asker = q?.askedBy ? memberName.get(q.askedBy) : undefined;
      return `
    <article class="page story">
      ${r.draftLabel && s.needsCheck ? '<p class="check">확인 필요: 사실 관계를 한 번 더 읽어 주세요</p>' : ''}
      <h2>${esc(s.title)}</h2>
      ${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
      ${asker && asker.role !== 'senior' ? `<p class="asked">${esc(asker.relation)} ${esc(asker.name)}의 질문 — ${esc(q!.text)}</p>` : ''}
      ${figs}
      <div class="body">${paras(s.body)}</div>
      ${s.pullQuote ? `<blockquote>“${esc(s.pullQuote)}”</blockquote>` : ''}
    </article>`;
    }).join('')}`).join('');

  const timeline = ms.timeline.length >= 2 ? `
    <section class="page appendix">
      <h2>살아온 해들</h2>
      <ol class="timeline">${ms.timeline.map(t => `<li><b>${t.year}</b><span>${esc(t.title)}</span></li>`).join('')}</ol>
    </section>` : '';
  const people = ms.people.length ? `
    <section class="page appendix">
      <h2>이 책에 나오는 사람들</h2>
      <ul class="people">${ms.people.slice(0, 40).map(x => `<li><b>${esc(x.name)}</b><span>${x.titles.map(esc).join(', ')}</span></li>`).join('')}</ul>
    </section>` : '';
  const letters = r.letters.filter(l => l.text.trim()).map(l => {
    const m = memberName.get(l.memberId);
    return `<article class="letter"><div class="body">${paras(l.text)}</div><p class="sign">— ${esc(m?.relation ?? '')} ${esc(m?.name ?? '')}</p></article>`;
  }).join('');
  const lettersPage = letters ? `<section class="page appendix letters"><h2>가족이 드리는 편지</h2>${letters}</section>` : '';

  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<style>${BOOK_CSS}</style></head>
<body class="${r.mode}">
  <section class="page cover">
    <p class="cover-kicker">${esc(occ?.line ?? '')}</p>
    <h1>${esc(p.title)}</h1>
    <p class="cover-name">${esc(p.senior.name)} 이야기</p>
    <p class="cover-date">${esc(dateLine)}</p>
  </section>
  ${p.dedication?.trim() ? `<section class="page dedication"><div>${paras(p.dedication)}</div></section>` : ''}
  <section class="page toc"><h2>차례</h2><ol class="toc-list">${toc}</ol></section>
  ${chapters || '<section class="page"><p class="empty">아직 책에 넣을 이야기가 없어요.</p></section>'}
  ${timeline}${people}${lettersPage}
  <section class="page colophon">
    <p><b>${esc(p.title)}</b></p>
    <p>이야기 ${esc(p.senior.name)}${askers.length ? ` · 질문 ${askers.map(esc).join(', ')}` : ''} · 인터뷰 타치</p>
    <p>${esc(formatKoDate(new Date().toISOString().slice(0, 10)).replace(/ \(.\)$/, ''))} 엮음 · 이야기 ${ms.storyCount}편</p>
    <p class="small">이 책은 ${esc(p.senior.name)}님이 직접 들려주신 이야기를 가족과 타치가 함께 엮었습니다.<br>타치 추억책 · ${esc(p.code)}${p.payment.status === 'paid' ? ` · 추천 코드 ${esc(p.referralCode)}` : ''}</p>
  </section>
</body></html>`;
}

const BOOK_CSS = `
@page { size: 148mm 210mm; margin: 18mm 16mm 20mm; @bottom-center { content: counter(page); font: 9pt "Noto Serif KR", serif; color: #777; } }
@page :first { margin: 0; @bottom-center { content: none; } }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; color: #1d1b18; font-family: "Noto Serif KR", "Nanum Myeongjo", "AppleMyungjo", "Batang", "Noto Serif CJK KR", serif;
  font-size: 10.5pt; line-height: 1.85; word-break: keep-all; overflow-wrap: anywhere; }
h1, h2 { font-weight: 600; line-height: 1.35; margin: 0; text-wrap: balance; }
p { margin: 0 0 0.9em; }
.page { break-after: page; }
.page:last-child { break-after: auto; }
.cover { height: 210mm; display: flex; flex-direction: column; justify-content: center; padding: 0 20mm; background: #f4efe6; }
.cover h1 { font-size: 26pt; margin: 6mm 0 10mm; }
.cover-kicker { letter-spacing: 0.08em; font-size: 10pt; color: #6b6255; }
.cover-name { font-size: 13pt; }
.cover-date { margin-top: auto; margin-bottom: 18mm; color: #6b6255; font-size: 10pt; }
.dedication { display: flex; align-items: center; justify-content: center; min-height: 150mm; text-align: center; font-style: italic; }
.toc h2, .appendix h2 { font-size: 15pt; margin-bottom: 8mm; }
.toc-list { list-style: none; padding: 0; margin: 0; }
.toc-list > li { margin-bottom: 4mm; }
.toc-ch { font-weight: 600; }
.toc-list ol { list-style: none; padding-left: 5mm; margin: 1mm 0 0; color: #4a453d; }
.chapter-open { min-height: 150mm; display: flex; flex-direction: column; justify-content: center; }
.ch-num { color: #8a8070; letter-spacing: 0.06em; font-size: 10pt; }
.ch-title { font-size: 22pt; margin: 2mm 0 3mm; }
.ch-sub { color: #6b6255; }
.story h2 { font-size: 15pt; margin-bottom: 2mm; }
.meta { color: #8a8070; font-size: 9.5pt; margin-bottom: 5mm; }
.asked { font-size: 9pt; color: #6b6255; border-left: 2px solid #c9bfae; padding-left: 3mm; margin-bottom: 5mm; }
figure { margin: 0 0 5mm; break-inside: avoid; }
figure img { width: 100%; max-height: 95mm; object-fit: contain; background: #eee8dd; }
figcaption { font-size: 8.5pt; color: #6b6255; margin-top: 1.5mm; }
.body p { text-indent: 1em; text-align: justify; word-break: normal; line-break: strict; }
blockquote { margin: 6mm 0 0; padding: 4mm 0; border-top: 1px solid #c9bfae; border-bottom: 1px solid #c9bfae; font-size: 12pt; text-align: center; break-inside: avoid; }
.check { font-family: system-ui, sans-serif; font-size: 8.5pt; color: #8a3b12; border: 1px solid #e0b9a2; padding: 1mm 2mm; display: inline-block; }
.timeline, .people { list-style: none; padding: 0; margin: 0; }
.timeline li, .people li { display: grid; grid-template-columns: 22mm 1fr; gap: 3mm; padding: 1.5mm 0; border-bottom: 1px solid #e6dfd2; break-inside: avoid; }
.letter { margin-bottom: 9mm; break-inside: avoid; }
.letter .body p { text-indent: 0; }
.sign { text-align: right; color: #4a453d; }
.colophon { padding-top: 110mm; font-size: 9pt; color: #4a453d; }
.colophon .small { font-size: 8pt; color: #8a8070; margin-top: 4mm; }
.empty { color: #8a8070; text-align: center; padding-top: 60mm; }
/* screen preview: paper sheets on a desk */
body.screen { background: #e9e5de; padding: 16px 0 48px; }
body.screen .page { width: min(148mm, calc(100vw - 32px)); min-height: min(210mm, calc((100vw - 32px) * 1.42)); margin: 0 auto 16px; background: #fffdf9;
  padding: clamp(20px, 6vw, 18mm) clamp(18px, 5vw, 16mm); box-shadow: 0 1px 2px rgba(0,0,0,.08), 0 8px 24px rgba(0,0,0,.06); }
body.screen .cover { background: #f4efe6; height: auto; }
@media print { body.screen { background: none; padding: 0; } body.screen .page { width: auto; min-height: 0; margin: 0; box-shadow: none; padding: 0; background: none; }
  body.screen .cover { height: 210mm; padding: 0 20mm; background: #f4efe6; } }
`;
