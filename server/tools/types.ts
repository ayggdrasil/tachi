// Tool registry types. Tools are plain typed functions with a JSON schema; privacy is enforced inside `execute`, never by prompt.
import type { PrivacyCategory, PrivacySettings, User } from '../../shared/types';
import type { Db } from '../db';
import type { MemoryGraph } from '../graph/contract';
import type { Recall } from '../memory/recall';
import type { JSONSchema } from './validate';

export type ToolAudience = 'senior' | 'family';

// ── reminders ───────────────────────────────────────────────────────────────
export interface Reminder {
  id: string;
  userId: string;                // who gets reminded
  text: string;
  dueAt: string;                 // ISO (next due time)
  repeat: 'none' | 'daily';
  status: 'scheduled' | 'delivered' | 'cancelled';
  /** privacy category for family-facing listings ('health' for medicine / clinic reminders) */
  category: PrivacyCategory;
  createdBy: string;
  createdAt: string;
  deliveredAt?: string;
}

// ── execution ───────────────────────────────────────────────────────────────
/** Side effects a tool asks the orchestrator to surface (system notes etc.). Tools never talk to sockets directly. */
export type ToolNotice =
  | { kind: 'reminder_created'; reminder: Reminder };

export interface ToolContext {
  audience: ToolAudience;
  callerId: string;
  seniorId: string;
  now: () => Date;
  db: Db;
  graph: MemoryGraph;
  /** hybrid recall (names, resolved pages, time, meaning); the tool falls back to graph search without it */
  recall?: Recall;
  privacy: () => PrivacySettings;
  /** live check of the per-memory visibility rule (status saved + family visibility + memory category public) */
  memoryVisibleToFamily: (memoryId: string) => boolean;
  users: () => User[];
  notify?: (n: ToolNotice) => void;
}

export interface ToolOutput {
  data: unknown;                 // JSON returned to the model
  summary: string;               // one Korean line for logs / the step transcript
  provenance?: { memoryIds?: string[]; categories?: PrivacyCategory[] };
}

/** Thrown by a tool for an expected refusal / bad request: reported to the model as an error result (not a crash). */
export class ToolError extends Error {
  constructor(public code: 'invalid' | 'forbidden' | 'not_found' | 'conflict' | 'unavailable', message: string) { super(message); this.name = 'ToolError'; }
}

export interface Tool<A = Record<string, unknown>> {
  name: string;
  /** short Korean label for the UI ("타치가 확인한 것" / "Tachi checked") */
  label: string;
  /** the same label in English (the default product language) */
  labelEn?: string;
  /** Korean + English description shown to the model */
  description: string;
  inputSchema: JSONSchema;
  audiences: ToolAudience[];
  /** creates or changes state (reminders) */
  mutates?: boolean;
  execute(args: A, ctx: ToolContext): Promise<ToolOutput> | ToolOutput;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = Tool<any>;
