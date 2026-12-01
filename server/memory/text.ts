// Memory-brain copy (compiled truth headings, thread questions, timeline summaries) in the product language.
import type { Locale } from '../../shared/types';

const ko = {
  'h.relation': '관계 · 부르는 이름', 'h.facts': '알려진 사실', 'h.memories': '함께한 기억', 'h.people': '함께 나오는 사람', 'h.quotes': '어머님의 말',
  'h.when': '언제', 'h.where': '어디서', 'h.who': '누구와', 'h.what': '무슨 일', 'h.feel': '그때 마음', 'h.story': '이야기', 'h.related': '이어지는 기억',
  'h.family': '가족', 'h.chronology': '살아온 해들', 'h.topPeople': '자주 이야기하는 사람', 'h.topPlaces': '자주 이야기하는 곳', 'h.likes': '좋아하는 것',
  'h.threads': '아직 여쭤볼 것', 'h.report': '정리한 내용',
  'rel.of': '어머님의 {rel}', 'rel.calls': '부르는 이름: {names}',
  'k.hometown': '고향', 'k.likes': '좋아하는 것', 'k.job': '하던 일', 'k.passed': '돌아가신 해', 'k.born': '태어난 해', 'k.lives': '사는 곳', 'k.trait': '성격', 'k.year': '연도', 'k.place': '장소', 'k.name': '이름', 'k.relation': '관계',
  'k.earlier': ' (앞서 {old|이라고}도 하셨어요)',
  'sum.person': '{title} — {rel}. 기억 {n}개에 나와요.', 'sum.personNoRel': '{title} — 기억 {n}개에 나와요.', 'sum.place': '{title} — 기억 {n}개가 있는 곳{years}.',
  'sum.era': '{title} — 기억 {n}개.', 'sum.event': '{title} — 기억 {n}개.', 'sum.topic': '{title} — 여러 기억에 나오는 이야깃거리 ({n}개).',
  'sum.self': '{name} — {age}{lives}. 기억 {m}개 · 사람 {p}명 · 장소 {q}곳.', 'sum.selfAge': '{age}세', 'sum.selfLives': ', {lives}',
  'sum.chatOnly': ' 아직 정리된 기억은 없고 대화에서 {c}번 나왔어요.', 'sum.zeroRel': '{title} — {rel}.', 'sum.zero': '{title}.', 'h.others': '가까운 사람들',
  'tl.appears': '「{title}」에 함께 나와요', 'tl.place': '「{title}」의 장소', 'tl.era': '「{title}」의 시기', 'tl.event': '「{title}」의 일', 'tl.memory': '기억 저장: {summary}',
  'tl.chat': '대화 중 이야기: {quote}', 'tl.claim': '{key}: {value}', 'tl.correction': '{key|을} {value|으로} 바로잡아 주셨어요', 'tl.answer': '여쭤본 것에 답하셨어요: {value}',
  'tl.merged': '\'{from}\' 페이지를 합쳤어요 ({reason})', 'tl.crossref': '「{title}」 이야기 속에 나와요', 'tl.topic': '「{title}」에 나오는 이야깃거리', 'tl.family': '가족 관계: {rel}',
  'tl.dream': '기억 정리: 합침 {m} · 다시 정리 {r} · 새 연결 {l} · 열린 질문 {t}',
  'q.missing_when': '「{title}」 이야기는 언제쯤이었어요? 몇 살 무렵이셨는지도 좋아요.',
  'q.missing_where': '「{title}」 이야기는 어디서 있었던 일이에요?',
  'q.missing_who': '「{title}」 때 누구랑 함께 계셨어요?',
  'q.missing_relation': '{title} 님은 어떤 분이세요? 어머님과 어떤 사이인지 궁금해요.',
  'q.untold': '{who} 이야기를 조금 더 듣고 싶어요. 함께한 일 중에 기억나는 게 있으세요?',
  'q.contradiction': '「{title}」 {key|이} {a}인지 {b}인지 헷갈려요. 어느 쪽이 맞을까요?',
  'n.missing_when': '시기가 비어 있어요', 'n.missing_where': '장소가 비어 있어요', 'n.missing_who': '함께한 사람이 비어 있어요', 'n.missing_relation': '관계가 비어 있어요',
  'n.untold': '아직 정리된 기억이 없어요', 'n.contradiction': '서로 다른 {key}: {a} / {b}',
  'merge.relation': '같은 {rel}', 'merge.alias': '같은 이름으로 부르세요', 'merge.given': '이름이 같아요', 'merge.place': '같은 장소',
  'src.llm': 'AI가 찾음', 'src.memory': '기억', 'src.chat': '대화', 'src.family': '가족', 'src.seed': '처음 기록', 'src.maintenance': '정리',
  'report.title': '기억 정리 {date}', 'report.sum': '합친 페이지 {m}개, 다시 정리 {r}개, 새 연결 {l}개, 열린 질문 {t}개.', 'report.orphans': '연결이 없는 페이지: {list}',
  'report.merged': '{from} → {into} ({reason})', 'report.none': '바꿀 것이 없었어요.',
  'none': '아직 없어요',
  'ty.self': '어머님', 'ty.person': '사람', 'ty.place': '장소', 'ty.era': '시기', 'ty.event': '일', 'ty.memory': '기억', 'ty.topic': '이야깃거리', 'ty.source': '정리',
  'ctx.thread': '궁금한 것 (대화 흐름에 맞을 때만, 한 번, 부드럽게): {q}',
};
type Dict = typeof ko;
const en: Dict = {
  'h.relation': 'Relation · what she calls them', 'h.facts': 'Known facts', 'h.memories': 'Memories together', 'h.people': 'Appears with', 'h.quotes': 'In her words',
  'h.when': 'When', 'h.where': 'Where', 'h.who': 'With whom', 'h.what': 'What happened', 'h.feel': 'How it felt', 'h.story': 'The story', 'h.related': 'Related memories',
  'h.family': 'Family', 'h.chronology': 'The years of her life', 'h.topPeople': 'People she talks about most', 'h.topPlaces': 'Places she talks about most', 'h.likes': 'Things she loves',
  'h.threads': 'Still to ask', 'h.report': 'What was tidied',
  'rel.of': 'her {rel}', 'rel.calls': 'She calls them: {names}',
  'k.hometown': 'Hometown', 'k.likes': 'Likes', 'k.job': 'Work', 'k.passed': 'Passed away', 'k.born': 'Born', 'k.lives': 'Lives in', 'k.trait': 'Character', 'k.year': 'Year', 'k.place': 'Place', 'k.name': 'Name', 'k.relation': 'Relation',
  'k.earlier': ' (earlier she said {old})',
  'sum.person': '{title} — {rel}. Appears in {n} memories.', 'sum.personNoRel': '{title} — appears in {n} memories.', 'sum.place': '{title} — {n} memories here{years}.',
  'sum.era': '{title} — {n} memories.', 'sum.event': '{title} — {n} memories.', 'sum.topic': '{title} — a recurring thread ({n} memories).',
  'sum.self': '{name} — {age}{lives}. {m} memories · {p} people · {q} places.', 'sum.selfAge': '{age}', 'sum.selfLives': ', {lives}',
  'sum.chatOnly': ' No saved memory yet; mentioned {c} times in conversation.', 'sum.zeroRel': '{title} — {rel}.', 'sum.zero': '{title}.', 'h.others': 'Other people in her life',
  'tl.appears': 'Appears in "{title}"', 'tl.place': 'Place of "{title}"', 'tl.era': 'Time of "{title}"', 'tl.event': 'What happened in "{title}"', 'tl.memory': 'Memory saved: {summary}',
  'tl.chat': 'Said in conversation: {quote}', 'tl.claim': '{key}: {value}', 'tl.correction': 'She corrected {key} to {value}', 'tl.answer': 'Answered a question: {value}',
  'tl.merged': 'Merged the page \'{from}\' ({reason})', 'tl.crossref': 'Mentioned in the story "{title}"', 'tl.topic': 'Recurring in "{title}"', 'tl.family': 'Family relation: {rel}',
  'tl.dream': 'Tidy-up: merged {m} · recompiled {r} · new links {l} · open questions {t}',
  'q.missing_when': 'About when was "{title}"? Even roughly how old you were helps.',
  'q.missing_where': 'Where did "{title}" happen?',
  'q.missing_who': 'Who were you with during "{title}"?',
  'q.missing_relation': 'Who is {title}? I\'d love to know how you two are connected.',
  'q.untold': 'I\'d love to hear more about {who}. Is there something you did together that you remember?',
  'q.contradiction': 'I\'m not sure whether "{title}" {key} was {a} or {b}. Which one was it?',
  'n.missing_when': 'no time yet', 'n.missing_where': 'no place yet', 'n.missing_who': 'no people yet', 'n.missing_relation': 'no relation yet',
  'n.untold': 'no saved memory yet', 'n.contradiction': 'different {key}: {a} / {b}',
  'merge.relation': 'same {rel}', 'merge.alias': 'she uses the same name', 'merge.given': 'same name', 'merge.place': 'same place',
  'src.llm': 'found by AI', 'src.memory': 'memory', 'src.chat': 'conversation', 'src.family': 'family', 'src.seed': 'first record', 'src.maintenance': 'tidy-up',
  'report.title': 'Tidy-up {date}', 'report.sum': 'Merged {m} pages, recompiled {r}, added {l} links, {t} open questions.', 'report.orphans': 'Pages with no links: {list}',
  'report.merged': '{from} → {into} ({reason})', 'report.none': 'Nothing needed changing.',
  'none': 'none yet',
  'ty.self': 'Her', 'ty.person': 'Person', 'ty.place': 'Place', 'ty.era': 'Era', 'ty.event': 'Event', 'ty.memory': 'Memory', 'ty.topic': 'Topic', 'ty.source': 'Report',
  'ctx.thread': 'Something to ask (only if it fits the conversation, once, gently): {q}',
};
export type MKey = keyof Dict;
/** `{name}` inserts a value; `{name|을}` also picks the Korean particle that fits it (을/를, 이/가, 은/는, 으로/로, 과/와, 이라고/라고). */
export function mt(locale: Locale, k: MKey, vars?: Record<string, string | number | undefined>): string {
  const raw = (locale === 'ko' ? ko : en)[k] ?? k;
  return vars ? raw.replace(/\{(\w+)(?:\|([^}]+))?\}/g, (_, x, j) => {
    const v = vars[x] === undefined ? '' : String(vars[x]);
    return j && v ? v + josa(v, j) : v;
  }) : raw;
}

const DIGIT_BATCHIM = [true, true, false, true, false, false, true, true, true, false]; // 영 일 이 삼 사 오 육 칠 팔 구
const DIGIT_RIEUL = [false, true, false, false, false, false, false, true, true, false];
/** The particle that follows `word`: josa('1986년', '으로') → '으로', josa('연도', '을') → '를'. */
export function josa(word: string, pair: string): string {
  const last = word.replace(/[\s)\]’”'"」.]+$/, '').slice(-1);
  let batchim = false;
  let rieul = false;
  const code = last.charCodeAt(0) - 0xac00;
  if (code >= 0 && code <= 11171) { const f = code % 28; batchim = f !== 0; rieul = f === 8; }
  else if (/\d/.test(last)) { batchim = DIGIT_BATCHIM[+last]; rieul = DIGIT_RIEUL[+last]; }
  else if (/[a-z]/i.test(last)) batchim = /[lmnrkpt]/i.test(last);
  const P: Record<string, [string, string]> = { 을: ['을', '를'], 이: ['이', '가'], 은: ['은', '는'], 과: ['과', '와'], 이라고: ['이라고', '라고'], 이에요: ['이에요', '예요'] };
  if (pair === '으로') return batchim && !rieul ? '으로' : '로';
  const p = P[pair];
  return p ? (batchim ? p[0] : p[1]) : pair;
}

/** Korean relation words and the other names people use for the same relation. Unique ones resolve to a single person. */
export const RELATION_ALIASES: Record<string, string[]> = {
  남편: ['영감', '그이', '애들 아빠', '바깥양반', '신랑', '우리 양반'], 아내: ['집사람', '마누라', '안사람'],
  어머니: ['엄마', '친정어머니', '친정엄마'], 아버지: ['아빠', '친정아버지'], 시어머니: ['시어머님'], 시아버지: ['시아버님'],
  딸: ['큰딸', '막내딸'], 아들: ['큰아들', '막내아들'], 며느리: [], 사위: [], 손녀: [], 손자: [],
  husband: ['hubby'], wife: [], mother: ['mom', 'mum'], father: ['dad'],
};
export const UNIQUE_RELATIONS = new Set(['남편', '아내', '어머니', '아버지', '시어머니', '시아버지', 'husband', 'wife', 'mother', 'father']);
/** alias word → canonical relation */
export function relationOf(word: string): string | undefined {
  if (RELATION_ALIASES[word]) return word;
  for (const [rel, list] of Object.entries(RELATION_ALIASES)) if (list.includes(word)) return rel;
  return undefined;
}
