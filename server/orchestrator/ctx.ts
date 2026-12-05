// Shared server context (singleton). Filled by createApp() or the reset script.
import type { Server, Socket } from 'socket.io';
import type { Brain } from '../brain/contract';
import type { MemoryGraph } from '../graph/contract';
import type { GbrainSync } from '../gbrain/sync';
import type { MemoryBrain } from '../memory/index';
import type { Embedder } from '../memory/embedder';
import type { EmbeddingWorker } from '../memory/embedIndex';
import type { Recall } from '../memory/recall';
import type { Db } from '../db';
import type { ClientToServerEvents, ID, ServerToClientEvents } from '../../shared/types';

export interface SocketData { userId?: ID }
export type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
export type Sock = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

export interface Ctx {
  io: IO;
  db: Db;
  /** the memory graph: a view of the memory brain + the record (nothing stored) */
  graph: MemoryGraph;
  /** one-way sync of the family projection to the family's own GBrain (only with TACHI_GBRAIN_URL / TACHI_GBRAIN_TOKEN) */
  sync?: GbrainSync;
  /** meaning vectors: the provider, the background worker that keeps memories and pages embedded, hybrid recall */
  embedder: Embedder;
  embeddings: EmbeddingWorker;
  recall: Recall;
  /** the senior's memory brain (GBrain-style pages: compiled truth + timeline), rebuilt from the record on seed */
  memory: MemoryBrain;
  brain: Brain;
  dataDir: string;
  rootDir: string;
  /** natural typing pause before Tachi replies (ms, >= 700 in production) */
  paceMs: number;
  /** bumps on reset; delayed callbacks from an older generation are dropped */
  gen: number;
  /** true while the demo is being wiped and reseeded: mutations are refused */
  resetting: boolean;
  /** userId -> socket ids that claimed that persona */
  claims: Map<ID, Set<string>>;
  /** socket ids that connected from the Director stage (embedded phones) */
  assisted: Set<string>;
  queues: Map<string, Promise<void>>;
  lanUrls: string[];
}

export const ctx = { gen: 0, resetting: false, claims: new Map(), assisted: new Set(), queues: new Map(), lanUrls: [], paceMs: 800 } as unknown as Ctx;
