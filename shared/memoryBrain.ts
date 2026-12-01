// Tachi Memory Brain (기억 뇌) — the senior's memories structured the GBrain way.
// One page per subject (the senior herself, each person, place, era, event, memory). Every page has
//   · compiled truth (above the line): the current best understanding, REWRITTEN whenever new evidence arrives
//   · timeline (below the line): an APPEND-ONLY evidence log; each entry names its source and when Tachi learned it
// plus typed links between pages and open threads (what Tachi still wants to ask, gently, later).
// Shared by server/memory/* and the /brain explorer.

export type BrainPageType = 'self' | 'person' | 'place' | 'era' | 'event' | 'memory' | 'topic' | 'source';
export const BRAIN_DIRS: Record<BrainPageType, string> = {
  self: 'self', person: 'people', place: 'places', era: 'eras', event: 'events', memory: 'memories', topic: 'topics', source: 'sources',
};

/** Where a piece of evidence came from. `ref` is a stable id (memory id, message id, user id, report date). */
export interface EvidenceSource {
  kind: 'memory' | 'chat' | 'family' | 'seed' | 'maintenance';
  ref: string;
  /** who said it (user id; 'tachi' for maintenance) */
  by: string;
}

/**
 * Who may see a piece of evidence, a link or a vector (ARCHITECTURE §6). Stored as a column; the family's database views
 * filter on it, so a family read cannot reach anything else.
 *   senior_only  her conversation with Tachi, Tachi's tidy-ups
 *   memory:<id>  visible to the family only while that memory is shared with them
 *   household    family facts and her profile
 */
export type Scope = 'senior_only' | 'household' | `memory:${string}`;
export function entryScope(e: { memoryId?: string; source: { kind: string } }): Scope {
  if (e.memoryId) return `memory:${e.memoryId}`;
  return e.source.kind === 'seed' || e.source.kind === 'family' ? 'household' : 'senior_only';
}
export function linkScope(source: string | undefined, isMemory: (id: string) => boolean): Scope {
  if (!source || source.startsWith('chat:')) return 'senior_only';
  return isMemory(source) ? `memory:${source}` : 'household';
}

/** When the thing itself happened in her life (not when she told it). */
export interface LifeTime { year?: number; era?: string; season?: string }

/** A structured claim on a page, used to merge, compare and detect contradictions (e.g. year=1984, hometown=경주). */
export interface Claim { key: ClaimKey; value: string }
export type ClaimKey = 'year' | 'place' | 'relation' | 'hometown' | 'likes' | 'job' | 'born' | 'passed' | 'lives' | 'name' | 'trait';

export interface TimelineEntry {
  id: number;
  slug: string;
  /** when Tachi learned it (ISO). The log is ordered by this and never rewritten. */
  toldAt: string;
  source: EvidenceSource;
  /** one line: what was learned */
  summary: string;
  /** her own words, verbatim (if any) */
  quote?: string;
  when?: LifeTime;
  claim?: Claim;
  /** provenance for privacy: the memory this evidence belongs to (family may see it only while that memory is shared) */
  memoryId?: string;
  /** she corrected an earlier value, or answered Tachi's question: this claim wins over older ones (no contradiction) */
  corrects?: boolean;
  /** found by the LLM pass after the reply (its quote was checked against her words); absent = the rules found it */
  method?: 'llm';
  /** who may see it (set when it is written; see Scope) */
  scope?: Scope;
}

/** A page told in a few sentences by the LLM, every sentence citing the timeline entries it rests on (server-checked). */
export interface PageNarrative {
  sentences: { text: string; cites: number[] }[];
  /** newest timeline entry it was written from: newer evidence → rewritten; a newer correction → hidden until then */
  basedOn: number;
  at: string;
  model: string;
}

export type BrainLinkType = 'appears_in' | 'took_place_at' | 'in_era' | 'about' | 'family_of' | 'knows' | 'mentions' | 'supersedes';
export interface BrainLink { from: string; to: string; type: BrainLinkType; context: string; source: string; at: string; /** who may see it */ scope?: Scope }

export type ThreadKind = 'missing_when' | 'missing_where' | 'missing_who' | 'missing_relation' | 'untold' | 'contradiction';
export interface OpenThread {
  /** stable: the same gap keeps the same id across recompiles */
  id: string;
  slug: string;
  kind: ThreadKind;
  /** the gentle question Tachi may ask her (해요체 / plain English) */
  question: string;
  note: string;
  createdAt: string;
  resolvedAt?: string;
  /** asked at least once (Tachi does not nag) */
  askedAt?: string;
}

/** One rewritten line of compiled truth, with the timeline entries that support it (and the page it is about, if any). */
export interface CompiledLine { text: string; cites: number[]; ref?: string }
export interface CompiledSection { heading: string; lines: CompiledLine[] }

export interface BrainPage {
  slug: string;
  type: BrainPageType;
  title: string;
  /** other names she uses for the same subject ('영감', '그이', '애들 아빠' → 박영수) */
  aliases: string[];
  /** which message taught each alias (forgetting that message forgets the alias) */
  aliasFrom?: Record<string, string>;
  /** people: relation to the senior */
  relation?: string;
  /** executive summary (the blockquote at the top of a GBrain page) */
  summary: string;
  compiled: CompiledSection[];
  threads: OpenThread[];
  /** merged into another page (dream cycle); the old slug redirects */
  mergedInto?: string;
  createdAt: string;
  updatedAt: string;
  compiledAt: string;
  /** toldAt of the newest timeline entry (stale when newer than compiledAt) */
  lastEvidenceAt: string;
  /** memory pages: the Memory record they describe */
  memoryId?: string;
  entryCount: number;
  /** the LLM's short telling for her and the Director (from all evidence) */
  narrative?: PageNarrative;
  /** the same for family, written ONLY from evidence family may see (never derived from `narrative`) */
  narrativeKin?: PageNarrative;
}

/** Explorer list row. */
export interface BrainPageRow { slug: string; type: BrainPageType; title: string; summary: string; entryCount: number; threads: number; updatedAt: string; relation?: string }

/** A page as one viewer may see it (family: compiled only from family-visible evidence). */
export interface BrainPageView {
  page: BrainPage;
  timeline: TimelineEntry[];
  links: { out: (BrainLink & { title: string })[]; in: (BrainLink & { title: string })[] };
  /** GBrain markdown of the page (compiled truth, the --- line, timeline) */
  markdown: string;
  /** true when this view was compiled from a subset of the evidence (family projection) */
  projected: boolean;
}

export interface BrainStats {
  pages: Record<BrainPageType, number>;
  entries: number;
  links: number;
  openThreads: number;
  lastDreamAt?: string;
}

export interface DreamReport {
  at: string;
  merged: { from: string; into: string; reason: string }[];
  recompiled: number;
  linksAdded: number;
  orphans: string[];
  contradictions: number;
  staleThreads: number;
  threadsOpen: number;
  slug: string;
}
