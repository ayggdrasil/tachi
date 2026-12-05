// Memory-brain explorer copy (ko / en). Follows the product language from the server.
import { useLocale } from '../../lib/i18n';

const ko = {
  title: '기억 뇌', of: '{name}의 기억 뇌', connecting: '연결 중…', search: '페이지 찾기', all: '전체',
  'ty.self': '어머님', 'ty.person': '사람', 'ty.place': '장소', 'ty.era': '시기', 'ty.event': '일', 'ty.memory': '기억', 'ty.topic': '이야깃거리', 'ty.source': '정리',
  pages: '페이지', entries: '근거', links: '연결', threads: '여쭤볼 것', lastDream: '마지막 정리 {t}',
  compiled: '지금까지 알게 된 것', compiledHint: '새 근거가 들어올 때마다 다시 써요', timeline: '타임라인', timelineHint: '추가만 돼요 · 고쳐 쓰지 않아요',
  linksOut: '이 페이지에서', linksIn: '이 페이지로', open: '아직 여쭤볼 것', aliases: '부르는 이름', relation: '관계',
  markdown: 'GBrain 마크다운', page: '페이지 보기', projected: '가족에게 공유된 기억만으로 만든 화면이에요. 어머님과 타치의 대화는 보이지 않아요.',
  dream: '지금 정리하기', dreaming: '정리하는 중…', dreamDone: '정리했어요: 합침 {m} · 새 연결 {l} · 다시 정리 {r} · 열린 질문 {t}',
  empty: '왼쪽에서 페이지를 고르세요', none: '찾는 페이지가 없어요', back: '목록', updated: '방금 바뀜', denied: '어머님과 가족만 볼 수 있어요.',
  pick: '누구로 볼까요?', cite: '근거 {n}', redirected: '‘{from}’ 페이지는 여기로 합쳐졌어요', entriesN: '근거 {n}',
  'src.memory': '기억', 'src.chat': '대화', 'src.family': '가족', 'src.seed': '처음 기록', 'src.maintenance': '정리', llm: 'AI가 찾음',
  narrative: '타치가 정리한 이야기', narrativeHint: '문장마다 근거가 붙어 있고, 근거에 없는 말은 지워요',
  'lk.appears_in': '나온 기억', 'lk.took_place_at': '장소', 'lk.in_era': '시기', 'lk.about': '무슨 일', 'lk.family_of': '가족',
  'lk.knows': '아는 사이', 'lk.mentions': '언급', 'lk.supersedes': '합친 페이지',
  how: 'GBrain 방식: 한 사람·장소·시기·기억마다 한 페이지. 위는 다시 쓰는 요약, 아래는 추가만 되는 근거 기록.',
  home: '처음으로', messenger: '메신저',
  export: '내려받기 · GBrain 형식', exporting: '묶는 중…',
  exportedAll: '전체 {p}쪽, 연결 {l}개를 내려받았어요.', exportedFamily: '가족에게 공유된 기억으로 만든 {p}쪽, 연결 {l}개를 내려받았어요.',
};
type Dict = typeof ko;
const en: Dict = {
  title: 'Memory brain', of: "{name}'s memory brain", connecting: 'Connecting…', search: 'Find a page', all: 'All',
  'ty.self': 'Her', 'ty.person': 'People', 'ty.place': 'Places', 'ty.era': 'Eras', 'ty.event': 'Events', 'ty.memory': 'Memories', 'ty.topic': 'Topics', 'ty.source': 'Reports',
  pages: 'pages', entries: 'evidence', links: 'links', threads: 'to ask', lastDream: 'last tidy-up {t}',
  compiled: 'What Tachi knows now', compiledHint: 'rewritten whenever new evidence arrives', timeline: 'Timeline', timelineHint: 'append-only · never rewritten',
  linksOut: 'From this page', linksIn: 'To this page', open: 'Still to ask', aliases: 'She calls them', relation: 'Relation',
  markdown: 'GBrain markdown', page: 'Page view', projected: "Built only from memories Mom shared with the family. Her conversations with Tachi are not shown.",
  dream: 'Tidy up now', dreaming: 'Tidying…', dreamDone: 'Tidied: merged {m} · new links {l} · recompiled {r} · open questions {t}',
  empty: 'Pick a page on the left', none: 'No matching pages', back: 'Pages', updated: 'just changed', denied: 'Only Mom and her family can open this.',
  pick: 'View as…', cite: 'evidence {n}', redirected: "'{from}' was merged into this page", entriesN: '{n} evidence',
  'src.memory': 'memory', 'src.chat': 'conversation', 'src.family': 'family', 'src.seed': 'first record', 'src.maintenance': 'tidy-up', llm: 'found by AI',
  narrative: 'In a few words', narrativeHint: 'every sentence cites its evidence; anything unsupported is removed',
  'lk.appears_in': 'appears in', 'lk.took_place_at': 'place', 'lk.in_era': 'era', 'lk.about': 'what happened', 'lk.family_of': 'family',
  'lk.knows': 'knows', 'lk.mentions': 'mentions', 'lk.supersedes': 'merged page',
  how: 'The GBrain way: one page per person, place, era and memory. Above the line a rewritten summary, below it an append-only evidence log.',
  home: 'Home', messenger: 'Messenger',
  export: 'Download · GBrain format', exporting: 'Packing…',
  exportedAll: 'Downloaded all {p} pages and {l} links.', exportedFamily: 'Downloaded {p} pages and {l} links built from memories shared with the family.',
};
export type BKey = keyof Dict;
export function useB(): (k: BKey, vars?: Record<string, string | number>) => string {
  const locale = useLocale();
  const d = locale === 'ko' ? ko : en;
  return (k, vars) => {
    const raw = d[k] ?? k;
    return vars ? raw.replace(/\{(\w+)\}/g, (_, x) => String(vars[x] ?? '')) : raw;
  };
}
