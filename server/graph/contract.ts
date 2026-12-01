// Memory graph + GBrain mirror contracts.
//   · MemoryGraph: a view of the memory brain (server/memory/graph.ts). It stores nothing; there is no graph database.
//   · Mirror: the optional GBrain mirror (server/graph/mirror.ts), off unless TACHI_GBRAIN_URL + TACHI_GBRAIN_TOKEN are set.
import type { GraphDelta, GraphEdge, GraphNode, GraphPath, Memory } from '../../shared/types';

export interface GraphSearchHit {
  memoryId: string;
  score: number;
  matched: string[];             // entity names / keywords that matched
  path: GraphPath;               // the explanation: the entity that matched → the memory
  query: string;                 // the lookup that found it (brain page + link, or the GBrain query) — shown small in the UI
  /** What found it: names in the memory graph (default), meaning (embeddings), or the optional GBrain deep-recall mirror. */
  via?: 'graph' | 'semantic' | 'gbrain';
}

export interface MemoryGraph {
  readonly engine: 'brain';
  /** Keyword recall over entity names (her aliases too, unless level is 'kin'), memory titles and stories. */
  search(keywords: string[], opts?: { visibleMemoryIds?: string[]; limit?: number; level?: 'all' | 'kin' }): Promise<GraphSearchHit[]>;
  /** The graph around these memories (all saved memories, her node and the family links when omitted). */
  subgraph(memoryIds?: string[]): GraphDelta;
  /** What one saved memory contributes (pushed to screens when it is saved or corrected). */
  memoryDelta(memory: Memory): GraphDelta;
  /** Saved memories connected to these brain pages (link expansion). */
  memoriesFor(slugs: string[], o?: { visibleMemoryIds?: string[] }): { memoryId: string; via: GraphNode; edge: GraphEdge; count: number }[];
  /** The graph node for a memory. */
  memoryNode(m: Memory): GraphNode;
  /** Every entity name and alias (intent keyword spotting). */
  nodeNames(): string[];
  stats(): { nodes: number; edges: number; engine: 'brain' };
}

/** Health of the optional GBrain mirror (null from status() when it is not configured). */
export interface MirrorStatus {
  engine: 'gbrain';
  url: string;
  prefix: string;
  state: 'starting' | 'ok' | 'error';
  pending: number;               // queued writes not yet attempted
  lastError?: string;
  lastOkAt?: string;
}

/** A memory-brain page for the mirror (server/memory renders it; slug and link targets are relative to the prefix). */
export interface MirrorPage { slug: string; content: string; links: { to: string; type: string; context: string }[] }

export interface Mirror {
  start(): void;
  /** Mirror a saved memory (queued, never throws, never blocks). */
  upsertMemory(memory: Memory): void;
  linkFamily(personName: string, relation: string, seniorName: string): void;
  /** Reset the mirror's pages (demo reset), queued ahead of the re-seed. */
  clear(): void;
  /** A memory was deleted: its page leaves the mirror too (queued, never throws). */
  deleteMemory(memoryId: string): void;
  /** Free-text recall over the mirror (hybrid/semantic search), resolved against the record. [] when off or failing. */
  deepRecall(query: string, opts?: { visibleMemoryIds?: string[]; limit?: number }): Promise<GraphSearchHit[]>;
  /** Copy existing memories into an empty mirror once (first boot with GBrain on an existing database). */
  backfill(memories: Memory[], seniorName: string): Promise<void>;
  /** Resolves when every queued mirror write has been attempted. */
  flush(): Promise<void>;
  status(): MirrorStatus | null;
  /** Folder prefix the mirror writes under ('tachi'), undefined when off. */
  prefix(): string | undefined;
  /** Write memory-brain pages (GBrain format: compiled truth, ---, timeline) and their typed links. Queued, never throws. */
  putPages(pages: MirrorPage[]): void;
  /** Where the brain has a richer page for a slug, the mirror writes that instead of its plain memory page. */
  setPageSource(fn: (slug: string) => string | undefined): void;
}
