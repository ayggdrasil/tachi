// The Memory Book's AI: interviewer (opening + one follow-up at a time) and ghostwriter (transcript → first-person story).
// Live LLM through the brain's active provider when one is connected; a deterministic Korean writer otherwise.
// Fidelity first: a memoir with an invented year or name is worse than a plain one, so live drafts are checked
// against the transcript and flagged (needsCheck) instead of trusted.
import type { Brain } from '../brain/contract';
import { circuitOpen, completeJson, str, strArr } from '../brain/llm';
import type { ModelOption } from '../../shared/types';
import { chapterByKey, type BookMember, type BookPhoto, type BookProject, type BookQuestion, type BookSession, type ChapterKey } from '../../shared/book';
import { MAX_FOLLOW_UPS } from './schedule';
import {
  echoKeyword, hasFeeling, hasWhen, hasWhere, hasWho, isNonAnswer, josa, parsePeople, parsePlace, parseYear, pickBy, sentences, tidySpoken, wantsToStop,
} from './ko';

export interface AIOut<T> { value: T; source: 'llm' | 'heuristic'; model: string }
export interface Reply { reply: string; quickReplies: string[]; done: boolean; slot?: string }
export interface StoryDraft { title: string; body: string; pullQuote?: string; year?: number; place?: string; people: string[]; needsCheck: boolean }

export interface InterviewInput { project: BookProject; question: BookQuestion; session: BookSession; asker?: BookMember; photo?: BookPhoto }
export interface WriteInput { project: BookProject; question: BookQuestion; session: BookSession }

/** JSON-returning LLM call; tests inject a fake. Returns undefined when no live model is connected. */
export type LlmJson = (p: { system: string; user: string; maxTokens: number; timeoutMs: number }) => Promise<{ json: Record<string, unknown>; model: string } | undefined>;

export function brainLlm(brain: Brain): LlmJson {
  return async p => {
    const st = brain.getModelState();
    const opt: ModelOption | undefined = st.options.find(o => o.key === st.active);
    if (!opt || opt.provider === 'mock' || !opt.available || circuitOpen(opt.provider)) return undefined;
    const json = await completeJson(opt, { system: p.system, turns: [{ role: 'user', text: p.user }], maxTokens: p.maxTokens, timeoutMs: p.timeoutMs });
    return { json, model: opt.label };
  };
}

const OFFLINE = '타치 기본 작가';
const seniorText = (s: BookSession): string[] => s.turns.filter(t => t.role === 'senior').map(t => t.text);
const givenName = (full: string): string => { const n = full.trim(); return n.length === 3 ? n.slice(1) : n; };

// ── opening ────────────────────────────────────────────────────────────────
export function opening(input: InterviewInput, firstEver: boolean): Reply {
  const { project, question, asker, photo } = input;
  const call = project.senior.callName || '어르신';
  const lines: string[] = [];
  if (firstEver) lines.push(`${call}, 안녕하세요. 저는 타치예요. 가족분들 부탁으로 ${call}의 이야기를 책으로 담고 있어요.`);
  else lines.push(pickBy(question.id, [`${call}, 오늘도 와 주셔서 고마워요.`, `${call}, 반가워요. 오늘 이야기도 기대돼요.`, `${call}, 오늘도 천천히 이야기 나눠요.`]));
  if (question.source === 'photo' && photo) {
    lines.push(asker && asker.role !== 'senior' ? `${josa(givenName(asker.name), '이가')} 사진을 한 장 보내왔어요.` : '사진을 한 장 같이 볼게요.');
  } else if (question.source === 'family' && asker) {
    lines.push(`오늘은 ${asker.relation ? `${asker.relation} ` : ''}${josa(givenName(asker.name), '이가')} 꼭 여쭤봐 달라고 한 질문이에요.`);
  }
  lines.push(question.text);
  return { reply: lines.join(' '), quickReplies: [], done: false };
}

// ── follow-ups ─────────────────────────────────────────────────────────────
type Slot = 'when' | 'where' | 'who' | 'feeling' | 'detail' | 'why';
const SLOT_ORDER: Record<ChapterKey, Slot[]> = {
  roots: ['when', 'who', 'detail', 'feeling'], youth: ['when', 'who', 'feeling', 'detail'], work: ['when', 'where', 'feeling', 'detail'],
  love: ['when', 'where', 'feeling', 'detail'], parenting: ['when', 'feeling', 'detail'], people: ['who', 'detail', 'feeling'],
  moments: ['when', 'who', 'feeling', 'detail'], legacy: ['why', 'detail'],
};
const SLOT_Q: Record<Slot, string[]> = {
  when: ['그게 몇 살 무렵이었어요?', '그때가 언제쯤이었어요?'],
  where: ['그 일은 어디에서 있었던 일이에요?', '그때 어디에 살고 계셨어요?'],
  who: ['그때 누구랑 함께 계셨어요?', '곁에 누가 있었어요?'],
  feeling: ['그때 마음이 어떠셨어요?', '그 순간 어떤 기분이 드셨어요?'],
  detail: ['그날 가장 또렷하게 떠오르는 장면 하나만 더 들려주실래요?', '그때 눈앞에 보이던 모습을 조금만 더 그려 주실래요?'],
  why: ['왜 그렇게 생각하시게 됐어요?', '그렇게 생각하시게 된 일이 있었어요?'],
};
const SLOT_CHIPS: Record<Slot, string[]> = {
  when: ['어릴 때', '스무 살 무렵', '결혼하고 나서'], where: ['고향에서', '서울에서', '집에서'], who: ['가족들이랑', '친구랑', '혼자'],
  feeling: ['참 좋았어요', '많이 힘들었어요', '설렜어요'], detail: [], why: [],
};
const ACK_PERSON = ['아, {k} 이야기군요.', '{k}{wa} 함께한 기억이군요.', '{k}, 생각만 해도 마음이 따뜻해지네요.'];
const ACK_PLACE = ['아, {k}에서요.', '{k}, 눈에 그려지는 것 같아요.', '{k}, 그 풍경이 떠오르네요.'];
const ACK_PLAIN = ['그러셨군요.', '말씀만 들어도 그려져요.', '정말 귀한 이야기예요.', '아, 그랬군요.'];

function slotSatisfied(slot: Slot, text: string, birthYear?: number): boolean {
  switch (slot) {
    case 'when': return hasWhen(text, birthYear);
    case 'where': return hasWhere(text);
    case 'who': return hasWho(text);
    case 'feeling': return hasFeeling(text);
    default: return false;
  }
}

export function heuristicFollowUp(input: InterviewInput): Reply {
  const { project, question, session } = input;
  const answers = seniorText(session);
  const last = answers.at(-1) ?? '';
  const all = answers.join(' ');
  const call = project.senior.callName || '어르신';
  const closing = pickBy(session.id + answers.length, [
    `들려주셔서 고마워요, ${call}. 이 이야기는 책에 잘 담아 둘게요.`,
    `참 귀한 이야기예요, ${call}. 책 한 쪽에 소중히 담아 둘게요.`,
  ]);
  if (isNonAnswer(last) && answers.length === 1) {
    return { reply: '괜찮아요, 천천히 떠올리셔도 돼요. 다른 질문으로 넘어가도 좋아요.', quickReplies: ['다른 질문 주세요', '조금 생각해 볼게요'], done: false };
  }
  if (wantsToStop(last)) return { reply: closing, quickReplies: [], done: true };
  if (session.followUps >= MAX_FOLLOW_UPS || all.length > 900) return { reply: closing, quickReplies: [], done: true };
  const asked = new Set(session.askedSlots ?? []);
  const slot = SLOT_ORDER[question.chapter].find(s => !asked.has(s) && !slotSatisfied(s, all, project.senior.birthYear));
  if (!slot) return { reply: closing, quickReplies: [], done: true };
  const k = echoKeyword(last);
  const ack = k && !k.word.includes(' ')
    ? pickBy(last, k.kind === 'person' ? ACK_PERSON : ACK_PLACE).replace('{k}{wa}', josa(k.word, '과와')).replace('{k}', k.word)
    : pickBy(last, ACK_PLAIN);
  return { reply: `${ack} ${pickBy(session.id + slot, SLOT_Q[slot])}`, quickReplies: SLOT_CHIPS[slot], done: false, slot };
}

const INTERVIEWER = (p: BookProject) => {
  const s = p.senior;
  const about = [s.name && `${s.name}`, s.birthYear && `${s.birthYear}년생`, s.hometown && `고향 ${s.hometown}`].filter(Boolean).join(', ');
  return `당신은 "타치"예요. 가족이 부모님의 인생 이야기를 책으로 남기려고 부탁한 따뜻하고 차분한 인터뷰어예요.
지금 ${s.callName || '어르신'}(${about})께 질문 하나에 대한 이야기를 듣고 있어요.
규칙:
- 해요체, 짧고 쉬운 말. 한 번에 질문은 하나만. 전체 2문장, 90자 이내. 이모지 금지.
- 방금 하신 말씀의 단어(사람·장소·물건)를 그대로 받아 주고, 그 이야기를 더 생생하게 만드는 구체적인 질문 하나를 해요: 언제, 어디서, 누구와, 그때 마음, 눈에 보이던 장면, 왜 중요했는지.
- 이미 대답하신 것은 다시 묻지 않아요. 아프거나 슬픈 기억이면 더 캐묻지 말고 마음을 알아준 뒤 마무리해요.
- 이야기에 장면·사람·마음이 들어 있으면 done=true로 하고, 고마움을 전하는 한 문장으로 마무리해요(질문 없이).
- 사실을 지어내거나 과하게 칭찬하지 않아요.
반드시 JSON 객체 하나만 출력하세요. 스키마: {"reply":"...","done":true|false,"quickReplies":["어르신이 누를 짧은 대답 0~3개"]}`;
};

function transcript(session: BookSession, call: string): string {
  return session.turns.map(t => `${t.role === 'tachi' ? '타치' : call}: ${t.text}`).join('\n');
}

export function createBookAI(llm?: LlmJson) {
  const followTimeout = () => Number(process.env.TACHI_BOOK_FOLLOWUP_TIMEOUT_MS || 9000);
  const writeTimeout = () => Number(process.env.TACHI_BOOK_WRITER_TIMEOUT_MS || 25000);

  async function followUp(input: InterviewInput): Promise<AIOut<Reply>> {
    const h = heuristicFollowUp(input);
    const last = seniorText(input.session).at(-1) ?? '';
    // deterministic paths: non-answers, "그만", the follow-up cap
    if (!llm || h.quickReplies.includes('다른 질문 주세요') || wantsToStop(last) || input.session.followUps >= MAX_FOLLOW_UPS) {
      return { value: h, source: 'heuristic', model: OFFLINE };
    }
    try {
      const call = input.project.senior.callName || '어르신';
      const out = await llm({
        system: INTERVIEWER(input.project),
        user: `[오늘의 질문] ${input.question.text}\n[지금까지 대화]\n${transcript(input.session, call)}\n[후속 질문 횟수] ${input.session.followUps}/${MAX_FOLLOW_UPS}`,
        maxTokens: 400, timeoutMs: followTimeout(),
      });
      if (!out) return { value: h, source: 'heuristic', model: OFFLINE };
      const reply = str(out.json.reply, 160);
      if (!reply) throw new Error('no reply');
      const done = out.json.done === true;
      if (!done && !/[?？]/.test(reply)) throw new Error('follow-up without a question');
      return { value: { reply, done, quickReplies: done ? [] : strArr(out.json.quickReplies, 3, 16) }, source: 'llm', model: out.model };
    } catch (e) {
      console.warn('[book] follow-up fell back to the offline interviewer:', e instanceof Error ? e.message : e);
      return { value: h, source: 'heuristic', model: OFFLINE };
    }
  }

  async function writeStory(input: WriteInput): Promise<AIOut<StoryDraft>> {
    const h = heuristicStory(input);
    if (!llm) return { value: h, source: 'heuristic', model: OFFLINE };
    try {
      const p = input.project;
      const call = p.senior.callName || '어르신';
      const out = await llm({ system: WRITER(p), user: `[질문] ${input.question.text}\n[인터뷰 기록]\n${transcript(input.session, call)}`, maxTokens: 1800, timeoutMs: writeTimeout() });
      if (!out) return { value: h, source: 'heuristic', model: OFFLINE };
      const draft = validateDraft(out.json, input, h);
      if (!draft) throw new Error('invalid story draft');
      return { value: draft, source: 'llm', model: out.model };
    } catch (e) {
      console.warn('[book] story fell back to the offline writer:', e instanceof Error ? e.message : e);
      return { value: h, source: 'heuristic', model: OFFLINE };
    }
  }

  return { opening, followUp, writeStory };
}
export type BookAI = ReturnType<typeof createBookAI>;

// ── writer ─────────────────────────────────────────────────────────────────
const WRITER = (p: BookProject) => `당신은 구술 자서전 작가예요. 아래 인터뷰 기록만으로 ${p.senior.name || '어르신'}님의 1인칭 이야기 한 편을 써요.
규칙:
- 기록에 없는 사실(이름, 연도, 장소, 사건, 감정)을 절대 더하지 않아요. 연결하는 말만 최소한으로 써요.
- ${p.voice === 'written'
    ? '말투: 단정한 글말("~했다")로 써요. 어르신만의 표현이나 사투리는 큰따옴표로 살려요.'
    : '말투: 말씀하신 입말을 살려요. "~했지", "~했어" 같은 말끝, 사투리, 표현을 그대로 둬요.'}
- 350~900자, 문단 2~5개(빈 줄로 구분). 인터뷰어(타치)의 질문은 빼요.
- title: 이야기를 대표하는 짧은 제목(4~16자, 따옴표 없이).
- pullQuote: 기록 속 어르신 말씀에서 그대로 옮긴 한 문장(40자 이내).
- year: 기록에 나온 연도(숫자)만. 나이만 나왔고 출생연도(${p.senior.birthYear ?? '모름'})를 알면 계산해도 돼요. 모르면 null.
- place: 기록에 나온 장소 하나 또는 null. people: 기록에 나온 사람(관계나 이름) 배열.
반드시 JSON 객체 하나만 출력하세요. 스키마: {"title":"","body":"","pullQuote":"","year":null,"place":null,"people":[]}`;

const DEFAULT_TITLES: Record<ChapterKey, string[]> = {
  roots: ['고향의 기억', '어린 날의 풍경', '그 시절 우리 집'], youth: ['그 시절 이야기', '그 시절 친구', '스무 살 무렵'],
  work: ['부지런한 날들', '처음 해 본 일', '버텨 낸 시간'], love: ['그 사람을 만난 날', '우리의 시작', '둘이 함께한 날들'],
  parenting: ['아이들이 자라던 집', '엄마 아빠가 된 날', '아이들과 함께한 날'], people: ['그리운 사람', '곁에 있던 사람들', '잊지 못할 얼굴'],
  moments: ['잊지 못할 하루', '그날의 기억', '오래 남은 장면'], legacy: ['꼭 하고 싶은 말', '살면서 배운 것', '지금의 나'],
};

function chooseQuote(answers: string[]): string | undefined {
  const all = answers.flatMap(a => sentences(tidySpoken(a))).filter(s => s.length >= 8 && s.length <= 60);
  return all.find(s => hasFeeling(s)) ?? all[0];
}

/** A family question as a title: '엄마, 아빠를 처음 만났을 때 어땠어요?' → '아빠를 처음 만났을 때'. */
export function titleFromQuestion(text: string): string | undefined {
  let t = text.trim().replace(/^[가-힣]{1,5}(?:님)?\s*,\s*/, '');
  t = t.replace(/\s*(?:은|는|이|가)?\s*(?:어땠어요|어떠셨어요|기억나세요|기억하세요|있으세요|있었어요|궁금해요|뭐예요|뭐였어요|어떤가요|들려주세요|알려 주세요|말해 주세요)\s*[?？.]?$/, '');
  t = t.replace(/[?？.]$/, '').trim();
  return t.length >= 4 && t.length <= 16 && !/[?？]/.test(t) ? t : undefined;
}

export function heuristicStory(input: WriteInput): StoryDraft {
  const { project, question, session } = input;
  const answers = seniorText(session).filter(a => !isNonAnswer(a) && !/^다른 질문/.test(a.trim()));
  const tidy = answers.map(tidySpoken).filter(Boolean);
  const paras: string[] = [];
  for (const t of tidy) {
    const prev = paras.at(-1);
    if (prev !== undefined && (prev.length < 40 || t.length < 25)) paras[paras.length - 1] = `${prev} ${t}`;
    else paras.push(t);
  }
  const all = answers.join(' ');
  const y = parseYear(all, project.senior.birthYear);
  const place = parsePlace(all);
  const people = parsePeople(all);
  const title = question.title ?? (question.source === 'family' ? titleFromQuestion(question.text) : undefined) ?? pickBy(question.id, DEFAULT_TITLES[question.chapter]);
  return {
    title,
    body: paras.join('\n\n') || tidySpoken(all),
    pullQuote: chooseQuote(answers),
    year: y.year,
    place,
    people,
    needsCheck: false,
  };
}

const norm = (s: string) => s.replace(/\s+/g, '').replace(/[.,!?…"'“”‘’]/g, '');

/** Validate a live draft against the transcript. Unverifiable details → needsCheck (never silently trusted). */
export function validateDraft(j: Record<string, unknown>, input: WriteInput, fallback: StoryDraft): StoryDraft | undefined {
  const title = str(j.title, 30)?.replace(/^["'“]|["'”]$/g, '');
  const body = str(j.body, 3000);
  if (!title || !body || body.length < 60) return undefined;
  const said = seniorText(input.session).join(' ');
  const saidN = norm(said);
  const birth = input.project.senior.birthYear;
  let needsCheck = false;
  // every number in the story must have been said (years may also be birth year + a stated age)
  const sy = parseYear(said, birth).year;
  for (const m of body.matchAll(/\d{2,4}/g)) {
    const n = m[0];
    if (!said.includes(n) && !(sy && String(sy) === n) && !(n.length === 2 && said.includes(n))) { needsCheck = true; break; }
  }
  // names with 씨 / proper names not in the transcript
  for (const m of body.matchAll(/([가-힣]{2,3})\s*씨/g)) if (!said.includes(m[1])) { needsCheck = true; break; }
  const yearRaw = typeof j.year === 'number' && Number.isInteger(j.year) ? j.year : undefined;
  const year = yearRaw && (said.includes(String(yearRaw)) || yearRaw === sy) ? yearRaw : fallback.year;
  const placeRaw = str(j.place, 30);
  const place = placeRaw && saidN.includes(norm(placeRaw)) ? placeRaw : fallback.place;
  if (placeRaw && !saidN.includes(norm(placeRaw))) needsCheck = true;
  const quoteRaw = str(j.pullQuote, 80);
  const pullQuote = quoteRaw && saidN.includes(norm(quoteRaw)) ? quoteRaw : fallback.pullQuote;
  const people = strArr(j.people, 8, 16).filter(p => saidN.includes(norm(p)));
  return { title, body: body.replace(/\n{3,}/g, '\n\n'), pullQuote, year, place, people: people.length ? people : fallback.people, needsCheck };
}

export { chapterByKey };
