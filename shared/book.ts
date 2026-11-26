// Tachi Memory Book (타치 추억책) — the bootstrapping product.
// Shared contract for server/book/* and web/src/pages/book/*: domain types, plans, chapters, stages and pure helpers.
// The market is Korea, so every customer-facing string here is Korean.

// ── Plans & pricing ─────────────────────────────────────────────────────────
export type PlanKey = 'digital' | 'classic' | 'family';

export interface BookPlan {
  key: PlanKey;
  name: string;
  priceKrw: number;
  /** hardcover copies included (0 = digital only) */
  copies: number;
  /** story count the schedule aims for (progress bar, nudges) */
  targetStories: number;
  /** stories the book can hold (more are kept but the composer asks the family to choose) */
  maxStories: number;
  blurb: string;
  features: string[];
  recommended?: boolean;
}

export const BOOK_PLANS: BookPlan[] = [
  {
    key: 'digital', name: '디지털 추억책', priceKrw: 149_000, copies: 0, targetStories: 12, maxStories: 16,
    blurb: '웹북과 인쇄용 PDF로 받아요.',
    features: ['6주 인터뷰 · 이야기 12편', '가족 질문·사진 무제한', '웹북 링크 + PDF 파일', '나중에 인쇄본 추가 가능'],
  },
  {
    key: 'classic', name: '소장 추억책', priceKrw: 249_000, copies: 1, targetStories: 16, maxStories: 24, recommended: true,
    blurb: '하드커버 책 한 권을 집으로 보내 드려요.',
    features: ['6주 인터뷰 · 이야기 16편', '가족 질문·사진·편지 무제한', 'A5 하드커버 1권 (약 100쪽)', '웹북 링크 + PDF 파일'],
  },
  {
    key: 'family', name: '가족 추억책', priceKrw: 349_000, copies: 3, targetStories: 20, maxStories: 30,
    blurb: '형제자매가 한 권씩 나눠 가져요.',
    features: ['8주 인터뷰 · 이야기 20편', '가족 질문·사진·편지 무제한', 'A5 하드커버 3권', '웹북 링크 + PDF 파일'],
  },
];
export const EXTRA_COPY_KRW = 39_000;
export const MAX_EXTRA_COPIES = 10;
/** discount for a new customer who arrives with a referral code (the referrer gets the same as credit/refund) */
export const REFERRAL_DISCOUNT_KRW = 30_000;

export const planByKey = (k: string): BookPlan | undefined => BOOK_PLANS.find(p => p.key === k);

export interface PriceQuote { planKrw: number; extraCopies: number; extraKrw: number; discountKrw: number; totalKrw: number; copies: number }
export function quote(plan: BookPlan, extraCopies: number, discountKrw = 0): PriceQuote {
  const extra = Math.max(0, Math.min(MAX_EXTRA_COPIES, Math.floor(extraCopies || 0)));
  const extraKrw = extra * EXTRA_COPY_KRW;
  const gross = plan.priceKrw + extraKrw;
  const discount = Math.max(0, Math.min(Math.floor(discountKrw), Math.floor(gross / 2)));
  return { planKrw: plan.priceKrw, extraCopies: extra, extraKrw, discountKrw: discount, totalKrw: gross - discount, copies: plan.copies + extra };
}

export const formatKrw = (n: number): string => `${Math.round(n).toLocaleString('ko-KR')}원`;

// ── Occasions ───────────────────────────────────────────────────────────────
export type Occasion = 'hwangap' | 'chilsun' | 'palsun' | 'misu' | 'gusun' | 'parents_day' | 'holiday' | 'birthday' | 'other';
export const OCCASIONS: { key: Occasion; label: string; age?: number; line: string }[] = [
  { key: 'chilsun', label: '칠순 (70세)', age: 70, line: '칠순을 기념하며' },
  { key: 'palsun', label: '팔순 (80세)', age: 80, line: '팔순을 기념하며' },
  { key: 'misu', label: '미수 (88세)', age: 88, line: '미수를 기념하며' },
  { key: 'gusun', label: '구순 (90세)', age: 90, line: '구순을 기념하며' },
  { key: 'hwangap', label: '환갑 (60세)', age: 60, line: '환갑을 기념하며' },
  { key: 'parents_day', label: '어버이날', line: '어버이날에 드리는 책' },
  { key: 'holiday', label: '설·추석 선물', line: '명절에 드리는 책' },
  { key: 'birthday', label: '생신', line: '생신을 축하하며' },
  { key: 'other', label: '그냥, 지금', line: '우리 가족의 이야기' },
];
export const occasionByKey = (k: string) => OCCASIONS.find(o => o.key === k);

// ── Chapters & question bank ───────────────────────────────────────────────
export type ChapterKey = 'roots' | 'youth' | 'work' | 'love' | 'parenting' | 'people' | 'moments' | 'legacy';
export interface ChapterDef { key: ChapterKey; title: string; subtitle: string; questions: string[]; /** short story title per question (offline writer) */ titles: string[] }

/** The book's spine. Order = order in the printed book. Questions are asked one per session (해요체, answerable by voice). */
export const CHAPTERS: ChapterDef[] = [
  { key: 'roots', title: '나의 뿌리', subtitle: '고향과 어린 시절', questions: [
    '태어나신 고향은 어떤 곳이었어요? 집 주변 풍경을 떠올려 보시면 뭐가 보이세요?',
    '어릴 적 집에는 누가 함께 살았어요? 식구들 이야기를 들려주세요.',
    '어린 시절 가장 좋아했던 놀이는 뭐였어요?',
    '어머니가 해 주시던 음식 중에 지금도 생각나는 맛이 있으세요?',
    '어릴 때 크게 혼났던 일, 기억나는 거 있으세요?',
  ], titles: ['고향 풍경', '우리 집 식구들', '어린 날의 놀이', '어머니의 손맛', '혼나던 날'] },
  { key: 'youth', title: '꽃 같던 시절', subtitle: '학창 시절과 청춘', questions: [
    '학교 다닐 때 어떤 학생이셨어요? 기억나는 선생님이 계세요?',
    '그 시절 가장 친했던 친구는 누구였어요? 같이 뭘 하고 놀았어요?',
    '스무 살 무렵에는 무슨 꿈을 꾸셨어요?',
    '처음으로 내 손으로 돈을 벌어 본 기억이 있으세요?',
    '젊은 시절 유행하던 노래나 옷차림, 기억나세요?',
  ], titles: ['학교 다니던 시절', '그 시절 단짝', '스무 살의 꿈', '처음 번 돈', '그때 그 노래'] },
  { key: 'work', title: '부지런한 손', subtitle: '일과 살림', questions: [
    '처음 해 보신 일은 무엇이었어요? 첫날 기억나세요?',
    '일하면서 가장 힘들었던 때는 언제였어요? 어떻게 견디셨어요?',
    '일하면서 가장 뿌듯했던 순간을 들려주세요.',
    '살림이나 장사, 농사처럼 남들보다 잘하셨던 일이 있으세요?',
    '처음으로 내 집을 마련했던 이야기를 들려주세요.',
  ], titles: ['첫 일터', '버텨 낸 날들', '가장 뿌듯했던 날', '내 손의 솜씨', '내 집 마련'] },
  { key: 'love', title: '함께 걸은 길', subtitle: '사랑과 결혼', questions: [
    '배우자분을 처음 만난 날을 기억하세요? 첫인상은 어땠어요?',
    '결혼식 날은 어땠어요? 기억에 남는 장면이 있으세요?',
    '신혼 시절 살던 집과 살림은 어땠어요?',
    '함께 살면서 가장 고마웠던 순간은 언제였어요?',
    '크게 다투고 화해했던 일, 하나만 들려주실래요?',
  ], titles: ['처음 만난 날', '결혼하던 날', '신혼 살림', '고마웠던 순간', '다투고 화해한 날'] },
  { key: 'parenting', title: '엄마 아빠가 되어', subtitle: '자녀를 키우며', questions: [
    '첫아이가 태어났을 때 기분이 어떠셨어요?',
    '아이들 키우면서 가장 웃겼던 일이 있으세요?',
    '아이들 키우면서 가장 마음 졸였던 때는 언제였어요?',
    '자식들에게 해 주고 싶었는데 못 해 줘서 아쉬운 게 있으세요?',
    '아이들이 처음 집을 떠나던 날, 어떤 마음이셨어요?',
  ], titles: ['첫아이가 태어난 날', '아이들 키우며 웃던 일', '마음 졸이던 날', '못 해 줘서 아쉬운 것', '아이들이 떠나던 날'] },
  { key: 'people', title: '고마운 사람들', subtitle: '형제, 친구, 이웃', questions: [
    '살면서 가장 큰 도움을 준 사람은 누구예요?',
    '형제자매들과의 추억 하나 들려주세요.',
    '지금도 보고 싶은 친구나 이웃이 있으세요?',
    '부모님께 꼭 하고 싶었던 말이 있으세요?',
  ], titles: ['고마운 사람', '형제들', '보고 싶은 얼굴', '부모님께 하고 싶은 말'] },
  { key: 'moments', title: '잊지 못할 날들', subtitle: '여행과 큰 순간들', questions: [
    '지금까지 가 본 곳 중에 가장 좋았던 곳은 어디예요?',
    '세상이 참 많이 바뀌었다고 느꼈던 순간이 있으세요?',
    '살면서 가장 크게 웃었던 날을 들려주세요.',
    '인생에서 가장 큰 결심을 했던 순간은 언제였어요?',
    '딱 하루만 돌아갈 수 있다면 언제로 가고 싶으세요?',
  ], titles: ['가장 좋았던 곳', '세상이 바뀌던 날', '가장 크게 웃은 날', '큰 결심', '돌아가고 싶은 하루'] },
  { key: 'legacy', title: '남기고 싶은 말', subtitle: '지금, 그리고 다음 세대에게', questions: [
    '요즘 하루는 어떻게 보내세요? 가장 즐거운 시간은 언제예요?',
    '살아 보니 정말 중요한 건 뭐라고 생각하세요?',
    '자식들에게 꼭 전하고 싶은 말이 있으세요?',
    '손주들이 어떤 어른으로 자랐으면 좋겠어요?',
    '젊은 날의 나에게 한마디 해 준다면 뭐라고 하시겠어요?',
  ], titles: ['요즘 나의 하루', '살아 보니', '자식들에게', '손주들에게', '젊은 날의 나에게'] },
];
export const chapterByKey = (k: string): ChapterDef | undefined => CHAPTERS.find(c => c.key === k);
export const CHAPTER_KEYS = CHAPTERS.map(c => c.key);

// ── Stages (the project's state machine) ───────────────────────────────────
export type BookStage = 'awaiting_payment' | 'onboarding' | 'interviewing' | 'drafting' | 'review' | 'production' | 'shipped' | 'completed' | 'cancelled';

export const STAGES: { key: BookStage; label: string; owner: 'customer' | 'tachi' | 'ops'; hint: string }[] = [
  { key: 'awaiting_payment', label: '결제 대기', owner: 'customer', hint: '입금 또는 카드 결제를 기다리고 있어요.' },
  { key: 'onboarding', label: '시작 준비', owner: 'customer', hint: '부모님 정보와 인터뷰 일정을 정하고, 부모님께 링크를 전해요.' },
  { key: 'interviewing', label: '인터뷰 중', owner: 'tachi', hint: '타치가 정해진 요일마다 부모님께 질문을 드려요.' },
  { key: 'drafting', label: '원고 정리', owner: 'tachi', hint: '이야기를 장별로 묶어 책 원고를 만들어요.' },
  { key: 'review', label: '가족 검토', owner: 'customer', hint: '원고를 읽고 고친 뒤 확정해 주세요.' },
  { key: 'production', label: '제작 중', owner: 'ops', hint: '인쇄소에서 책을 만들고 있어요.' },
  { key: 'shipped', label: '배송 중', owner: 'ops', hint: '책이 집으로 가고 있어요.' },
  { key: 'completed', label: '완료', owner: 'ops', hint: '책이 도착했어요.' },
  { key: 'cancelled', label: '취소', owner: 'ops', hint: '취소된 주문이에요.' },
];
export const stageLabel = (s: BookStage): string => STAGES.find(x => x.key === s)?.label ?? s;

/** Allowed transitions. Guards (payment, approval, copies) live in server/book/state.ts. */
export const STAGE_TRANSITIONS: Record<BookStage, BookStage[]> = {
  awaiting_payment: ['onboarding', 'cancelled'],
  onboarding: ['interviewing', 'cancelled'],
  interviewing: ['drafting', 'cancelled'],
  drafting: ['review', 'interviewing', 'cancelled'],
  review: ['production', 'interviewing', 'drafting', 'cancelled'],
  production: ['shipped', 'completed', 'cancelled'],
  shipped: ['completed'],
  completed: [],
  cancelled: ['awaiting_payment'],
};

// ── Domain ─────────────────────────────────────────────────────────────────
export type MemberRole = 'organizer' | 'family' | 'senior';
export type VoiceStyle = 'spoken' | 'written';
export type PaymentMethod = 'bank' | 'toss';
export type PaymentStatus = 'pending' | 'paid' | 'refunded';

export interface SeniorProfile {
  name: string;
  /** how the family calls them in questions: 어머니 / 아버지 / 할머니 / 할아버지 / 어머님 … */
  callName: string;
  birthYear?: number;
  hometown?: string;
  /** reached by a phone of their own (reminders go to them) or only through the organizer */
  hasPhone: boolean;
  phone?: string;
}

export interface Cadence { days: number[]; hour: number }   // days: 0=Sun … 6=Sat (KST), hour 0–23 KST

export interface BookSchedule {
  interviewStart: string;   // YYYY-MM-DD (KST)
  interviewEnd: string;
  approveBy: string;        // family approval deadline
  deliverBy: string;        // book in hand
  sessionsPerWeek: number;
  /** the occasion is too close for the normal pace (fewer stories / express printing) */
  rush: boolean;
}

export interface Shipping { name: string; phone: string; postcode?: string; address: string; memo?: string }

export interface BookProject {
  id: string;
  /** short human code for phone/bank deposit matching: TB-XXXX */
  code: string;
  stage: BookStage;
  stageChangedAt: string;
  plan: PlanKey;
  copies: number;
  quote: PriceQuote;
  occasion: Occasion;
  occasionDate?: string;
  title: string;
  senior: SeniorProfile;
  voice: VoiceStyle;
  cadence: Cadence;
  schedule?: BookSchedule;
  dedication?: string;
  shipping?: Shipping;
  tracking?: { carrier: string; number: string; shippedAt: string };
  payment: { method: PaymentMethod; status: PaymentStatus; paidAt?: string; depositorName?: string; orderId: string; tossPaymentKey?: string };
  referralCode: string;
  referredBy?: string;
  promoCode?: string;
  seniorConsentAt?: string;
  approvedAt?: string;
  approvedBy?: string;
  /** set when the composer last assembled the manuscript */
  composedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BookMember {
  id: string;
  projectId: string;
  role: MemberRole;
  name: string;
  relation: string;       // 딸, 아들, 며느리, 손녀, 본인 …
  phone?: string;
  email?: string;
  joinedAt?: string;      // first open of their link
  lastSeenAt?: string;
  createdAt: string;
}

export type QuestionSource = 'plan' | 'family' | 'photo';
export type QuestionStatus = 'queued' | 'asked' | 'answered' | 'skipped';
export interface BookQuestion {
  id: string;
  projectId: string;
  chapter: ChapterKey;
  text: string;
  source: QuestionSource;
  askedBy?: string;       // member id (family questions)
  photoId?: string;
  /** short title the offline writer uses (plan questions, photo captions) */
  title?: string;
  status: QuestionStatus;
  order: number;
  createdAt: string;
  answeredAt?: string;
}

export interface BookPhoto {
  id: string;
  projectId: string;
  url: string;
  caption?: string;
  year?: number;
  uploadedBy: string;
  createdAt: string;
}

export type TurnVia = 'voice' | 'text' | 'assisted';
export interface SessionTurn { role: 'tachi' | 'senior'; text: string; at: string; via?: TurnVia }

export interface BookSession {
  id: string;
  projectId: string;
  questionId: string;
  status: 'open' | 'done' | 'abandoned';
  turns: SessionTurn[];
  followUps: number;
  /** family member who held the phone (함께 인터뷰) */
  assistedBy?: string;
  startedAt: string;
  endedAt?: string;
  storyId?: string;
  quickReplies?: string[];
  /** follow-up angles already asked (when / where / who / feeling / detail / why) */
  askedSlots?: string[];
  /** photos the senior showed during this session (go into the story) */
  photoIds?: string[];
  /** who produced the latest Tachi line */
  source?: 'llm' | 'heuristic';
}

export type StoryStatus = 'draft' | 'edited';
export interface StoryComment { id: string; memberId: string; text: string; at: string }
export interface BookStory {
  id: string;
  projectId: string;
  sessionId?: string;
  questionId?: string;
  chapter: ChapterKey;
  title: string;
  /** paragraphs separated by blank lines */
  body: string;
  pullQuote?: string;
  year?: number;
  place?: string;
  people: string[];
  photoIds: string[];
  status: StoryStatus;
  /** excluded from the book (the senior or the organizer decided) */
  hidden: boolean;
  /** a story the senior hid is theirs alone: the family sees only that one was set aside, never its text */
  hiddenBy?: 'senior' | 'organizer';
  editedBy?: string;
  /** who wrote this draft: live LLM, the offline writer, or a person */
  source: 'llm' | 'heuristic' | 'manual';
  model?: string;
  /** the writer could not verify every detail against the transcript: read carefully before approving */
  needsCheck?: boolean;
  version: number;
  hearts: string[];        // member ids
  comments: StoryComment[];
  createdAt: string;
  updatedAt: string;
}

export interface BookLetter { id: string; projectId: string; memberId: string; text: string; updatedAt: string }

export type NotifyTemplate =
  | 'order_received' | 'payment_confirmed' | 'senior_invite' | 'session_reminder' | 'session_nudge'
  | 'new_story' | 'family_digest' | 'question_answered' | 'deadline_risk' | 'review_ready' | 'review_nudge'
  | 'approved' | 'shipped' | 'completed_referral' | 'ops_alert';
export type OutboxChannel = 'manual' | 'webhook' | 'log';
export interface OutboxItem {
  id: string;
  projectId: string;
  template: NotifyTemplate;
  channel: OutboxChannel;
  to: { memberId?: string; name: string; phone?: string; email?: string; via?: string };
  text: string;
  link?: string;
  status: 'queued' | 'sent' | 'failed' | 'skipped';
  dueAt: string;
  sentAt?: string;
  error?: string;
  dedupeKey: string;
  createdAt: string;
}

export type FunnelEvent =
  | 'landing_view' | 'pricing_view' | 'order_started' | 'lead_created' | 'order_created' | 'paid' | 'onboarding_done'
  | 'senior_joined' | 'family_joined' | 'question_added' | 'photo_added' | 'session_started' | 'story_created'
  | 'composed' | 'approved' | 'shipped' | 'completed' | 'referral_used' | 'letter_written' | 'cancelled';

// ── API views ──────────────────────────────────────────────────────────────
export interface BookProgress {
  target: number;
  done: number;            // stories in the book (not hidden)
  hidden: number;
  byChapter: Record<ChapterKey, number>;
  /** stories the schedule expects by today */
  expectedByNow: number;
  onTrack: boolean;
  daysLeft?: number;       // until interviewEnd
  sessionsThisWeek: number;
}

export interface BookView {
  me: BookMember;
  project: BookProject;
  members: BookMember[];
  questions: BookQuestion[];
  stories: BookStory[];
  photos: BookPhoto[];
  letters: BookLetter[];
  progress: BookProgress;
  openSession?: BookSession;
  nextQuestion?: BookQuestion;
  /** organizer only: a link was just (re)issued for a member */
  links?: Record<string, string>;
}

export interface PublicConfig {
  plans: BookPlan[];
  occasions: typeof OCCASIONS;
  extraCopyKrw: number;
  referralDiscountKrw: number;
  bank?: { bankName: string; account: string; holder: string };
  toss?: { clientKey: string };
}

export interface OrderInput {
  organizer: { name: string; phone: string; email?: string; relation: string };
  senior: { name: string; callName: string; birthYear?: number };
  occasion: Occasion;
  occasionDate?: string;
  plan: PlanKey;
  extraCopies?: number;
  code?: string;            // referral or promo code
  paymentMethod: PaymentMethod;
  consent: { privacy: boolean; terms: boolean; overseas: boolean };
  anonId?: string;
}

export interface OrderResult {
  projectId: string;
  code: string;
  organizerLink: string;
  quote: PriceQuote;
  payment: { method: PaymentMethod; orderId: string; amount: number; orderName: string; depositorName: string; bank?: PublicConfig['bank'] };
  schedule?: BookSchedule;
}

export interface OpsProjectRow {
  id: string; code: string; stage: BookStage; stageChangedAt: string; title: string; seniorName: string; organizerName: string;
  organizerPhone?: string; plan: PlanKey; totalKrw: number; paymentStatus: PaymentStatus; occasionDate?: string;
  stories: number; target: number; onTrack: boolean; lastActivityAt?: string; daysInStage: number;
  queuedMessages: number; risks: string[];
}

export interface AuditEntry { at: string; actor: string; action: string; data?: Record<string, unknown> }
export interface OpsProjectDetail {
  project: BookProject;
  members: BookMember[];
  links: Record<string, string>;
  questions: BookQuestion[];
  stories: BookStory[];
  sessions: Pick<BookSession, 'id' | 'questionId' | 'status' | 'startedAt' | 'endedAt' | 'followUps' | 'assistedBy' | 'storyId'>[];
  photos: BookPhoto[];
  letters: BookLetter[];
  outbox: OutboxItem[];
  audit: AuditEntry[];
  progress: BookProgress;
  risks: string[];
  pdfAvailable: boolean;
}

export interface FunnelStep { key: FunnelEvent; label: string; count: number }
export interface OpsMetrics {
  funnel: FunnelStep[];
  revenueKrw: number;
  paidOrders: number;
  avgOrderKrw: number;
  byStage: Record<BookStage, number>;
  avgStoriesPerProject: number;
  completionRate: number;   // completed / (completed + cancelled after payment) among closed projects
  referralShare: number;    // paid orders that came with a referral code
  queuedMessages: number;
  atRisk: number;
  weekly: { week: string; orders: number; paid: number; stories: number }[];
}

// ── pure helpers (client + server) ─────────────────────────────────────────
export const KST_OFFSET_MIN = 9 * 60;
/** YYYY-MM-DD of an instant in Korea time */
export function kstDate(d: Date): string {
  const k = new Date(d.getTime() + KST_OFFSET_MIN * 60000);
  return k.toISOString().slice(0, 10);
}
export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}
export const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

/** Schedule rules (one copy for server, landing calculator and order form). */
export const SCHEDULE_RULES = {
  /** print + bind + ship for hardcovers (Korean POD ≈ 5–7 business days + 2–3 days courier) */
  productionDays: 10,
  /** digital only: layout check + PDF */
  digitalProductionDays: 2,
  reviewDays: 5,
  /** the book should be in hand this many days before the occasion */
  deliveryBufferDays: 3,
  minInterviewDays: 10,
  /** an interview window shorter than this is a rush */
  rushWindowDays: 21,
} as const;
export const interviewWeeks = (plan: string): number => (plan === 'family' ? 8 : 6);

/**
 * Plan backwards from the occasion: deliverBy = occasion − buffer, approveBy = deliverBy − production,
 * interviewEnd = approveBy − review. Without an occasion: the plan's normal interview length. A far occasion keeps the
 * normal length (momentum beats stretching; the book simply arrives early). A window shorter than minInterviewDays is
 * stretched and flagged rush (the book may arrive late or ship express).
 */
export function computeSchedule(input: { plan: string; copies: number; occasionDate?: string }, startYmd: string): BookSchedule {
  const R = SCHEDULE_RULES;
  const production = input.copies > 0 ? R.productionDays : R.digitalProductionDays;
  let interviewEnd = addDays(startYmd, interviewWeeks(input.plan) * 7);
  let rush = false;
  if (input.occasionDate) {
    const latestEnd = addDays(input.occasionDate, -(R.deliveryBufferDays + production + R.reviewDays));
    if (latestEnd < interviewEnd) interviewEnd = latestEnd;
    if (daysBetween(startYmd, interviewEnd) < R.minInterviewDays) { interviewEnd = addDays(startYmd, R.minInterviewDays); rush = true; }
    else if (daysBetween(startYmd, interviewEnd) < R.rushWindowDays) rush = true;
  }
  const approveBy = addDays(interviewEnd, R.reviewDays);
  const deliverBy = addDays(approveBy, production);
  if (input.occasionDate && deliverBy > addDays(input.occasionDate, -1)) rush = true;
  const target = planByKey(input.plan)?.targetStories ?? 16;
  const weeks = Math.max(1, daysBetween(startYmd, interviewEnd) / 7);
  const sessionsPerWeek = Math.max(2, Math.min(4, Math.ceil(target / weeks)));
  return { interviewStart: startYmd, interviewEnd, approveBy, deliverBy, sessionsPerWeek, rush };
}
export function formatKoDate(ymd?: string): string {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = WEEKDAYS_KO[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${y}년 ${m}월 ${d}일 (${wd})`;
}
