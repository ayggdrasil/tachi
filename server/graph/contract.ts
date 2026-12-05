// Memory graph contract: a view of the memory brain (server/memory/graph.ts). It stores nothing; there is no graph
// database, and no second memory store (GBrain is an export / one-way sync target: server/gbrain).
import type { GraphDelta, GraphEdge, GraphNode, GraphPath, Memory } from '../../shared/types';

export interface GraphSearchHit {
  memoryId: string;
  score: number;
  matched: string[];             // entity names / keywords that matched
  path: GraphPath;               // the explanation: the entity that matched → the memory
  query: string;                 // the lookup that found it (brain page + link, or the embedding match) — shown small in the UI
  /** What found it: names in the memory graph (default) or meaning (embeddings). */
  via?: 'graph' | 'semantic';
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
