// ─────────────────────────────────────────────────────────────────────────────
// Tachi shared contract — domain types + socket events.
// FROZEN: add fields/kinds if needed, never rename or remove.
// ─────────────────────────────────────────────────────────────────────────────
import type { BrainPageRow, BrainPageView, BrainStats, DreamReport } from './memoryBrain';

export type ID = string;
export type ISODate = string; // new Date().toISOString()

// ── People ──────────────────────────────────────────────────────────────────
export type UserRole = 'senior' | 'family' | 'ai';

export interface User {
  id: ID;                 // 'mom' | 'jieun' | 'minjun' | 'suyeon' | 'harin' | 'tachi' | contact-derived ids
  name: string;           // 김순자
  shortName: string;      // 어머니 / 지은 / 민준 / 타치  (display in bubbles)
  role: UserRole;
  relation: string;       // relation to the senior: '본인' | '딸' | '아들' | '며느리' | '손녀' | '이모' | 'AI'
  phone: string;
  initials: string;       // single Hangul char for avatar, e.g. '순'
  isBot: boolean;         // runtime: true when no human device has claimed this persona (always true for tachi)
  persona?: string;       // short personality description used by bot replies
}

export interface Contact {
  id: ID;
  name: string;
  relation: string;
  phone: string;
  userId: ID | null;      // linked user if already on Tachi
}

// ── Rooms & messages ────────────────────────────────────────────────────────
export type Locale = 'en' | 'ko';   // product language: English by default, Korean optional

export type RoomType = 'tachi' | 'family' | 'side' | 'dm' | 'personal';   // dm = person-to-person 1:1 chat (no Tachi); personal = one family member ↔ Tachi

export interface Room {
  id: ID;
  type: RoomType;
  title: string;          // '타치' | '우리 가족' | '일정 조율 · 어머니 생신 모임'
  memberIds: ID[];        // includes 'tachi' for tachi/family/side rooms; dm rooms hold exactly the two people
  createdBy: ID;
  createdAt: ISODate;
  pollId?: ID;            // side rooms created for scheduling
  lastMessageAt?: ISODate;
  /** messenger: last message time each member has read (Tachi reads the moment it starts answering) */
  reads?: Record<ID, ISODate>;
}

export type MessageKind =
  | 'text'
  | 'photo'
  | 'memory_card'
  | 'share_card'
  | 'recall_card'
  | 'trip_suggestion'
  | 'itinerary'
  | 'health_card'
  | 'report'
  | 'artifact'
  | 'schedule_request'
  | 'schedule_progress'
  | 'schedule_result'
  | 'system'
  | 'task_card';          // todo execution: booking link / assignee reminder / follow-up

export interface CardAction {
  id: string;             // action id sent back with socket `action`, e.g. 'share_memory'
  label: string;          // '가족에게 공유하기'
  style?: 'primary' | 'secondary';
  data?: Record<string, unknown>;
  done?: boolean;         // set by server after the action was taken (buttons render disabled)
  chosen?: boolean;       // the alternative the user actually picked (others in the group are just closed)
}

export interface MessageMeta {
  model?: string;         // label of the model that produced it, e.g. 'Claude Sonnet 5.5'
  fallback?: boolean;     // true when the demo heuristic answered (LLM missing/failed)
  proactive?: boolean;    // Tachi started the conversation
  sessionId?: ID;
  category?: PrivacyCategory;
  /** provenance for non-human-authored lines: an AI family bot, or a stand-in answer for a presenter-driven persona */
  generatedBy?: 'bot' | 'assisted';
  /** what actually produced the text: a live LLM, the offline demo brain, or a deterministic rule (privacy refusal, flow transition) */
  source?: 'llm' | 'heuristic' | 'rule';
  /** provenance used for viewer-aware projection (privacy retraction applies to text too) */
  memoryId?: ID;
  tripId?: ID;
  /** every privacy category the answer drew on (category = the most sensitive of them); a retraction of ANY hides the text */
  categoriesUsed?: PrivacyCategory[];
  /** resources the answer actually mentioned */
  memoryIdsUsed?: ID[];
  tripIdsUsed?: ID[];
  /** Korean labels of the tools Tachi checked for this answer (agent loop / offline planner), e.g. ['알림 등록', '길찾기'] */
  toolsUsed?: string[];
}

export interface Message {
  id: ID;
  roomId: ID;
  senderId: ID;           // user id or 'tachi' or 'system'
  kind: MessageKind;
  text: string;           // plain text (also used as accessible summary for cards)
  payload?: MessagePayload;
  quickReplies?: string[];// senior chips under a Tachi message
  actions?: CardAction[]; // buttons on cards / Tachi messages
  meta?: MessageMeta;
  createdAt: ISODate;
  // ── messenger (additive) ──
  /** the sender's optimistic id, echoed back so the client swaps its pending bubble in place */
  clientId?: string;
  /** reply quote, snapshotted when sent (the original may later be edited or deleted) */
  replyTo?: ReplyRef;
  editedAt?: ISODate;
  /** deleted for everyone: text and payload are cleared, the id stays so clients can drop it */
  deleted?: boolean;
  /** emoji → user ids who reacted */
  reactions?: Record<string, ID[]>;
}

export interface ReplyRef { id: ID; senderId: ID; text: string; kind: MessageKind }
/** Reactions the messenger offers (Telegram-style quick set). */
export const REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🙏'] as const;

export type MessagePayload =
  | PhotoPayload
  | MemoryCardPayload
  | ShareCardPayload
  | RecallCardPayload
  | TripSuggestionPayload
  | ItineraryPayload
  | HealthCardPayload
  | ReportPayload
  | ArtifactRefPayload
  | ScheduleRequestPayload
  | ScheduleProgressPayload
  | ScheduleResultPayload
  | TaskCardPayload;

export interface PhotoPayload { type: 'photo'; url: string; width?: number; height?: number }

export interface MemoryCardPayload {
  type: 'memory_card';
  memoryId: ID;
  memory: Memory;               // snapshot
  graphDelta: GraphDelta;       // nodes/edges created for this memory (for the animation)
}

export interface ShareCardPayload {
  type: 'share_card';
  memoryId: ID;
  title: string;                // '1975년 여름, 불국사에서'
  summary: string;              // 2–4 emotional sentences written for the family
  photoUrl?: string;
  era?: string;
  place?: string;
  people: string[];
}

export interface RecallCardPayload {
  type: 'recall_card';
  memoryId: ID;
  memory: Memory;
  matched: string[];            // matched keywords / node names
  path: GraphPath;              // e.g. 불국사 ←TAKEN_AT− 기억 −APPEARS_IN← 박영수
  query?: string;               // the lookup that found it (brain page + link, or the embedding match), shown small under the card
  alternatives: { memoryId: ID; title: string }[];
  via?: 'graph' | 'semantic';   // 'semantic': found by meaning (embeddings)
}

export interface TripStop {
  time: string;                 // '10:10'
  title: string;                // '불국사'
  description: string;          // one line
  travel?: string;              // 'KTX 2시간 10분' / '택시 25분'
  note?: string;                // senior-friendly note: '완만한 길 · 휠체어 대여 가능'
}

export interface TripSuggestionPayload {
  type: 'trip_suggestion';
  tripId: ID;
  memoryId?: ID;
  title: string;                // '다시 찾는 경주, 1박 2일'
  reason: string;               // why — ties to the memory
  destination: string;          // '경주'
  highlights: string[];         // 3–4 places
  durationLabel: string;        // '1박 2일'
}

export interface ItineraryPayload {
  type: 'itinerary';
  tripId: ID;
  title: string;
  destination: string;
  dateLabel?: string;           // '날짜 미정' or '11월 22일(일)'
  days: { label: string; stops: TripStop[] }[];
  tips: string[];               // accessibility & health tips
  /** Set when the senior shares the trip to the family room: a travel-story card (memory + highlights + date);
   *  the day-by-day plan stays folded behind "View itinerary". memoryId/reason are dropped for viewers who can't see the memory. */
  story?: { memoryId?: ID; reason: string; highlights: string[] };
}

export interface HealthCardPayload {
  type: 'health_card';
  summary: HealthSummary;
}

export interface ReportPayload {
  type: 'report';
  dateLabel: string;            // '11월 9일 (월)'
  sessions: ReportSession[];
  moodLabel?: string;           // '좋음' (only when mood is public)
  highlight?: string;           // one warm sentence
  /** open gathering to-dos (family-room artifacts only), most urgent first */
  openTasks?: ReportOpenTask[];
  /** one line about the open to-dos, e.g. '남은 할 일 2개 · KTX·차량 예약(민준) 외 1개' */
  tasksLine?: string;
}

export interface ReportOpenTask {
  artifactId: ID;
  taskId: ID;
  text: string;
  assigneeId?: ID;
  status: TaskStatus;
  dueAt?: ISODate;
  followUpCount: number;
}

export interface ReportSession {
  time: string;                 // '09:02'
  title: string;                // '아침 안부' | '옛 사진 이야기'
  summary: string;              // public summary, or '비공개 대화예요' when private
  category: PrivacyCategory;
  isPrivate: boolean;
  /** the memory this row was about (shared rows only; a masked row never names it) — deleting the memory removes the row */
  memoryId?: ID;
}

export interface ArtifactRefPayload { type: 'artifact'; artifactId: ID }

export interface ScheduleRequestPayload {
  type: 'schedule_request';
  pollId: ID;
  artifactTitle: string;
  slots: Slot[];
  selectedSlotIds?: ID[];       // filled once this member answered
  answered?: boolean;
}

export interface ScheduleProgressPayload {
  type: 'schedule_progress';
  pollId: ID;
  responded: ID[];              // user ids
  waiting: ID[];
}

export interface ScheduleResultPayload {
  type: 'schedule_result';
  pollId: ID;
  slot: Slot;
  available: ID[];
  unavailable: ID[];
  artifactId?: ID;
  unanimous?: boolean;              // every participant (incl. the senior) can make it
  confirmed?: boolean;              // false → best candidate only; needs a human '이 시간으로 확정' or re-poll
  unanswered?: ID[];
}

// ── Memories & graph ────────────────────────────────────────────────────────
export type Visibility = 'family' | 'private';

export interface MemoryPerson { name: string; relation?: string }

export interface Memory {
  id: ID;
  ownerId: ID;                  // 'mom'
  photoUrl?: string;
  title: string;                // '1975년 여름, 경주 불국사 수학여행'
  story: string;                // senior's story, cleaned up (first person kept)
  summary: string;              // one sentence
  year?: number;                // 1975
  era?: string;                 // '1970년대'
  season?: string;              // '여름'
  place?: string;               // '경주 불국사'
  placeId?: string;             // gazetteer id
  people: MemoryPerson[];
  event?: string;               // '수학여행'
  emotions: string[];           // ['그리움', '행복']
  tags: string[];               // other entities: objects, food, songs
  visibility: Visibility;
  status: 'draft' | 'saved';
  sharedAt?: ISODate;
  createdAt: ISODate;
}

export type GraphNodeLabel = 'Memory' | 'Person' | 'Place' | 'Era' | 'Event' | 'Emotion' | 'Topic';
export type GraphRelType = 'APPEARS_IN' | 'TAKEN_AT' | 'IN_ERA' | 'ABOUT' | 'EVOKES' | 'MENTIONS' | 'FAMILY_OF';

export interface GraphNode { id: ID; label: GraphNodeLabel; name: string; props?: Record<string, unknown> }
export interface GraphEdge { id: ID; type: GraphRelType; source: ID; target: ID; props?: Record<string, unknown> }
export interface GraphDelta { nodes: GraphNode[]; edges: GraphEdge[] }
export interface GraphPath { nodes: GraphNode[]; edges: GraphEdge[] }

// ── Privacy & health ────────────────────────────────────────────────────────
export type PrivacyCategory = 'health' | 'memory' | 'daily' | 'mood' | 'trip';
export type PrivacySettings = Record<PrivacyCategory, Visibility>;

export interface BloodPressure { date: string; systolic: number; diastolic: number }
export interface MedicationDay { date: string; name: string; time: '아침' | '점심' | '저녁'; taken: boolean }

export interface HealthSummary {
  updatedAt: ISODate;
  bloodPressure: BloodPressure[];   // last 7 days, oldest first
  medications: MedicationDay[];     // last 7 days
  sleepHours: { date: string; hours: number }[];
  steps: { date: string; count: number }[];
  mood: { date: string; label: string }[]; // '좋음' | '보통' | '조금 우울'
  notes: string[];                  // e.g. '무릎이 시리다고 하셨어요 (11/8)'
}

// ── Sessions (for reports) ─────────────────────────────────────────────────
export interface SessionLog {
  id: ID;
  startedAt: ISODate;
  endedAt?: ISODate;
  kind: 'proactive' | 'senior';
  title: string;                    // '아침 안부'
  category: PrivacyCategory;
  summary: string;
  reported: boolean;
  memoryId?: ID;                    // memory-related sessions: masked in reports when that memory is private
}

// ── Trips ───────────────────────────────────────────────────────────────────
export interface Trip {
  id: ID;
  memoryId?: ID;
  /** derived from a private memory → 'private' until the senior shares it */
  visibility?: Visibility;
  /** the senior explicitly shared this trip itself: it stays visible even if its source memory is private */
  sharedSeparately?: boolean;
  status: 'suggested' | 'accepted' | 'declined';
  suggestion: TripSuggestionPayload;
  itinerary?: ItineraryPayload;
  createdAt: ISODate;
}

// ── Artifacts (gathering plans) ────────────────────────────────────────────
export interface ArtifactTask {
  id: ID; text: string; assigneeId?: ID; done: boolean;
  // ── execution & tracking (all optional; older tasks have none of these) ──
  /** what Tachi can do for this task (classified heuristically or by the LLM; the family may override) */
  action?: TaskAction;
  /** kept in sync with `done` (done ⇔ status === 'done') */
  status?: TaskStatus;
  dueAt?: ISODate;
  /** last time the action was executed (booking link shared / reminder sent) */
  executedAt?: ISODate;
  /** short human-readable outcome: '예약 완료 · 수연' */
  result?: string;
  /** primary link produced by the action (booking deep link) */
  link?: string;
  /** reminder / nudge / escalation / reply history, oldest first */
  followUps?: TaskFollowUp[];
  /** when the follow-up scheduler should look at this task next (undefined = nothing scheduled) */
  nextFollowUpAt?: ISODate;
  /** escalation level reached by automatic follow-ups: 0 none, 1 reminder, 2 second nudge, 3 told the family room */
  followUpLevel?: number;
  completedBy?: ID;
  completedAt?: ISODate;
}

export type TaskActionKind = 'booking_link' | 'reminder' | 'none';
export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'blocked';
export type BookingCategory = 'restaurant' | 'lodging' | 'train' | 'car' | 'other';

export interface BookingLink { label: string; url: string; provider: 'naver' | 'kakao' | 'korail' | 'srt' | 'other' }

export interface TaskAction {
  kind: TaskActionKind;
  category?: BookingCategory;
  /** search phrase used for booking links, e.g. '경주 불국사 한정식' */
  query?: string;
  links?: BookingLink[];
  /** who decided the kind: the offline rules, the LLM, or a family member */
  classifiedBy?: 'heuristic' | 'llm' | 'user';
}

export interface TaskFollowUp {
  id: ID;
  at: ISODate;
  kind: 'reminder' | 'nudge' | 'escalate' | 'manual' | 'reply' | 'booking' | 'status';
  /** 'auto' for the scheduler, otherwise the user who triggered it */
  by: ID | 'auto';
  level?: number;
  roomId?: ID;
  reply?: 'done' | 'help' | 'later';
  note: string;
}

export interface TaskCardPayload {
  type: 'task_card';
  artifactId: ID;
  taskId?: ID;
  action: TaskActionKind;
  /** 'booking' | 'reminder' | 'nudge' | 'escalate' | 'done' */
  stage: 'booking' | 'reminder' | 'nudge' | 'escalate' | 'done';
  title: string;
  taskText?: string;
  assigneeId?: ID;
  status?: TaskStatus;
  dueAt?: ISODate;
  links?: BookingLink[];
}

export interface Artifact {
  id: ID;
  roomId: ID;
  kind: 'gathering';
  title: string;                    // '어머니 생신 · 경주 가족 여행'
  background: string;               // why this gathering (links to memory/trip)
  purpose: string;
  place: string;
  dateStatus: 'undecided' | 'polling' | 'confirmed';
  dateLabel?: string;               // '11월 22일(일) 12:00'
  slot?: Slot;
  agenda: string[];
  tasks: ArtifactTask[];
  notes: string;
  linkedMemoryId?: ID;
  linkedTripId?: ID;
  pollId?: ID;
  createdBy: ID;
  updatedBy: ID;
  updatedAt: ISODate;
  createdAt: ISODate;
}

export type ArtifactPatch = Partial<Pick<Artifact, 'title' | 'background' | 'purpose' | 'place' | 'agenda' | 'notes' | 'dateLabel'>>;

// ── Scheduling polls ────────────────────────────────────────────────────────
export interface Slot { id: ID; startsAt: ISODate; label: string } // label '11월 22일(일) 12:00'

export interface Poll {
  id: ID;
  artifactId?: ID;
  familyRoomId: ID;
  title: string;
  slots: Slot[];
  participantIds: ID[];
  sideRoomIds: Record<ID, ID>;      // userId -> side room id (mom -> her tachi room)
  responses: Record<ID, ID[]>;      // userId -> available slot ids
  status: 'open' | 'closed';
  resultSlotId?: ID;
  progressMessageId?: ID;
  createdAt: ISODate;
}

// ── Models ──────────────────────────────────────────────────────────────────
export type ModelKey = 'gemini-flash' | 'gemini-pro' | 'claude-sonnet' | 'claude-haiku' | 'gpt-terra' | 'gpt-luna' | 'demo';
export type ProviderKind = 'gemini' | 'anthropic' | 'openai' | 'mock';

export interface ModelOption {
  key: ModelKey;
  label: string;
  provider: ProviderKind;
  modelId: string;                  // resolved id ('' for demo)
  available: boolean;               // key present (always true for demo)
  healthy?: boolean;                // last preflight ping result (undefined = not checked yet)
  latencyMs?: number;               // last preflight round-trip
}

export interface ModelState { active: ModelKey; options: ModelOption[] }

/** Why a bring-your-own key was not accepted (localised on the client). */
export type KeyErrorCode = 'provider' | 'format' | 'forbidden' | 'rejected' | 'quota' | 'model' | 'timeout' | 'unreachable' | 'other';
/** Result of handing the server an API key: tested against the provider before it is kept. */
export interface ApiKeyResult {
  ok: boolean;
  error?: KeyErrorCode;
  detail?: string;                  // short provider message (key masked)
  model?: string;                   // label of the model now active
  latencyMs?: number;
  saved?: boolean;                  // written to the local .env
}
/** GET /api/llm — the landing page's model card. providers/saved only for a browser on the server's own machine. */
export interface LlmStatus {
  active: ModelKey; label: string; live: boolean; healthy?: boolean; latencyMs?: number;
  canConfigure: boolean;
  providers?: { gemini: boolean; anthropic: boolean; openai: boolean };
  saved?: { gemini: boolean; anthropic: boolean; openai: boolean };
}

// ── Demo / presence ────────────────────────────────────────────────────────
export interface DemoState {
  botsEnabled: boolean;
  clockOffsetMinutes: number;       // virtual clock shift for proactive schedule demos
  proactiveSchedule: { time: string; kind: ProactiveKind; label: string; firedOn?: string }[];
  lanUrls: string[];                // http://192.168.0.12:4100
  scenarioStep: number;
  locale: Locale;                   // current product language (agent replies, seed data, UI)
}

export type ProactiveKind = 'morning' | 'memory' | 'evening' | 'ask_photo';

export interface Presence { claimed: ID[]; online: ID[]; /** messenger: when each persona was last connected */ lastSeen?: Record<ID, ISODate> }

/** Ack for messenger writes. */
export interface SendAck { ok: boolean; id?: ID; createdAt?: ISODate; error?: string }

export interface Bootstrap {
  me: User;
  users: User[];
  contacts: Contact[];
  rooms: Room[];
  messages: Record<ID, Message[]>;  // by room id, oldest first
  memories: Memory[];               // senior: all; family: visibility==='family' only
  artifacts: Artifact[];
  polls: Poll[];
  trips: Trip[];
  privacy: PrivacySettings;
  health: HealthSummary | null;     // null for family when health is private
  models: ModelState;
  demo: DemoState;
  presence: Presence;
  graph: GraphDelta;                // full graph visible to me (family: only public memories' subgraph)
  locale: Locale;
}

// ── Socket events ───────────────────────────────────────────────────────────
export interface ClientToServerEvents {
  hello: (p: { userId: ID; assisted?: boolean /* embedded in the Director stage: bots may fill in schedule answers */; key?: string /* director key when TACHI_DIRECTOR_KEY is set */
    /** messenger: messages per room in the bootstrap (20–200, default 200); older ones come from room:history */ limit?: number }, ack: (b: Bootstrap | { error: string }) => void) => void;
  /** clientId + ack: optimistic send (the stored message echoes clientId); replyToId quotes a message in the same room */
  'message:send': (p: { roomId: ID; text?: string; photoUrl?: string; clientId?: string; replyToId?: ID }, ack?: (r: SendAck) => void) => void;
  'message:edit': (p: { messageId: ID; text: string }, ack?: (r: SendAck) => void) => void;
  'message:delete': (p: { messageId: ID }, ack?: (r: SendAck) => void) => void;
  'message:react': (p: { messageId: ID; emoji: string }, ack?: (r: SendAck) => void) => void;
  /** I have read the room up to `at` (default: its latest message) */
  'room:read': (p: { roomId: ID; at?: ISODate }) => void;
  /** older messages before `before` (oldest first) */
  'room:history': (p: { roomId: ID; before: ISODate; limit?: number }, ack: (r: { messages: Message[]; hasMore: boolean } | { error: string }) => void) => void;
  /** get-or-create my private room with Tachi (the senior gets her Tachi room) */
  'room:personal': (p: Record<string, never>, ack: (room: Room | { error: string }) => void) => void;
  /** search my rooms (projected for me: hidden content is never matched) */
  'message:search': (p: { q: string; roomId?: ID }, ack: (r: { hits: Message[] } | { error: string }) => void) => void;
  action: (p: { roomId: ID; messageId: ID; actionId: string; data?: Record<string, unknown> }, ack?: (r: { ok: boolean; error?: string; message?: string }) => void) => void;
  typing: (p: { roomId: ID }) => void;
  'room:create': (p: { title: string; memberIds: ID[] }, ack: (room: Room | { error: string }) => void) => void;
  'room:dm': (p: { userId: ID }, ack: (room: Room | { error: string }) => void) => void;   // get-or-create my 1:1 room with a family member
  'locale:set': (p: { locale: Locale }) => void;              // director/senior: switch product language (re-seeds the demo data in that language)
  'room:invite': (p: { roomId: ID; contactId: ID }) => void;
  'artifact:update': (p: { artifactId: ID; patch: ArtifactPatch }) => void;
  'artifact:task': (p: { artifactId: ID; op: 'add' | 'toggle' | 'assign' | 'remove'; taskId?: ID; text?: string; assigneeId?: ID }) => void;
  'artifact:assist': (p: { artifactId: ID }) => void;          // ask Tachi to suggest tasks / ideas
  /** run a task's action now: share a booking link / remind the assignee (kind overrides the classified one) */
  'artifact:task:execute': (p: { artifactId: ID; taskId: ID; kind?: TaskActionKind }, ack?: (r: { ok: boolean; error?: string; message?: string }) => void) => void;
  /** set a task's status explicitly (todo / in_progress / done / blocked) */
  'artifact:task:status': (p: { artifactId: ID; taskId: ID; status: TaskStatus }) => void;
  'demo:followups': () => void;                                // director: run the to-do follow-up scheduler now
  'privacy:set': (p: { category: PrivacyCategory; visibility: Visibility }) => void;
  'memory:visibility': (p: { memoryId: ID; visibility: Visibility }) => void;
  /** delete a saved memory for real (her, or the Director) */
  'memory:delete': (p: { memoryId: ID }, ack: (r: { ok: true } | { error: string }) => void) => void;
  'model:set': (p: { key: ModelKey }) => void;
  /** Director only: hand the server an LLM API key at runtime. Tested first; kept in memory, or also in the server's .env with remember. Empty key clears it. */
  'model:apikey': (p: { provider: 'gemini' | 'anthropic' | 'openai'; key: string; remember?: boolean }, ack: (r: ApiKeyResult) => void) => void;
  'demo:proactive': (p: { kind?: ProactiveKind }) => void;
  'demo:report': () => void;
  'demo:reset': () => void;
  'demo:bots': (p: { enabled: boolean }) => void;
  'demo:closePoll': () => void;                                // force-close the open poll
  'demo:say': (p: { userId: ID; roomId: ID; text?: string; photoUrl?: string }) => void; // director speaks as any persona
  'demo:clock': (p: { time: string | null }) => void;
  /** memory brain (GBrain-style pages of her life): senior & Director see all; family a projection from shared memories; others nothing */
  'brain:index': (p: Record<string, never>, ack: (r: { rows: BrainPageRow[]; stats: BrainStats } | { error: string }) => void) => void;
  'brain:page': (p: { slug: string }, ack: (r: BrainPageView | { error: string }) => void) => void;
  /** the brain as GBrain-format markdown (zip): senior & Director all, family their projection; a one-time download link */
  'brain:export': (p: Record<string, never>, ack: (r: { url: string; name: string; scope: 'all' | 'family'; pages: number; links: number; bytes: number } | { error: string }) => void) => void;
  /** senior / Director: run the maintenance pass now (merge, cross-reference, recompile, report page) */
  'brain:dream': (p: Record<string, never>, ack: (r: DreamReport | { error: string }) => void) => void;
  'demo:invite': (p: { roomId: ID; contactId: ID }) => void;  // director invites a phonebook contact (demo beat for the invite flow)          // set the virtual clock to today HH:MM (null = real time); director only
}

export interface ServerToClientEvents {
  'message:new': (m: Message) => void;
  'message:update': (m: Message) => void;
  typing: (p: { roomId: ID; userId: ID }) => void;
  'room:upsert': (r: Room) => void;
  /** messenger read receipt */
  'room:read': (p: { roomId: ID; userId: ID; at: ISODate }) => void;
  'user:upsert': (u: User) => void;
  'contact:upsert': (c: Contact) => void;
  'memory:upsert': (m: Memory) => void;
  /** a memory was deleted (for real): drop it */
  'memory:remove': (p: { memoryId: ID }) => void;
  /** the whole graph for this viewer (after a deletion; deltas only ever add) */
  'graph:replace': (d: GraphDelta) => void;
  'graph:delta': (d: GraphDelta) => void;
  'artifact:upsert': (a: Artifact) => void;
  'poll:upsert': (p: Poll) => void;
  'trip:upsert': (t: Trip) => void;
  'privacy:update': (p: PrivacySettings) => void;
  'health:update': (h: HealthSummary | null) => void;
  'model:update': (m: ModelState) => void;
  'demo:update': (d: DemoState) => void;
  'presence:update': (p: Presence) => void;
  /** memory-brain pages changed (only slugs this viewer may see) */
  'brain:update': (p: { slugs: string[]; why: string }) => void;
  reset: () => void;                                           // clients re-run hello
  toast: (p: { text: string }) => void;
}
