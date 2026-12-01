// Embedding vectors of the household's working set (memories, brain pages), searched in memory.
// Stored int8-quantised: each component is round(v / max|v| · 127), with the scale kept beside it. Vectors are unit
// length, so a dot product is the cosine. A household's whole set (~20k × 768 bytes) scans in a few ms.
import type { WriteQueue } from './queue';

export type VectorKind = 'memory' | 'page';
export interface VectorRow { kind: VectorKind; ownerId: string; model: string; dims: number; hash: string; scale: number; vec: Int8Array; /** who may see what it was made from */ scope: string }
export interface VectorHit { ownerId: string; score: number }

const key = (kind: string, id: string) => `${kind}\u0000${id}`;

/** unit vector → int8 + scale */
export function quantize(v: Float32Array): { vec: Int8Array; scale: number } {
  let max = 0;
  for (const x of v) max = Math.max(max, Math.abs(x));
  const scale = max > 0 ? max / 127 : 1;
  const vec = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) vec[i] = Math.max(-127, Math.min(127, Math.round(v[i] / scale)));
  return { vec, scale };
}

export function normalize(v: ArrayLike<number>): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

export class VectorRepo {
  private rows = new Map<string, VectorRow>();
  constructor(private q: WriteQueue, private household: string, rows: VectorRow[] = []) { for (const r of rows) this.rows.set(key(r.kind, r.ownerId), r); }

  get(kind: VectorKind, ownerId: string): VectorRow | undefined { return this.rows.get(key(kind, ownerId)); }
  count(kind?: VectorKind): number { return kind ? [...this.rows.values()].filter(r => r.kind === kind).length : this.rows.size; }
  ids(kind: VectorKind): string[] { return [...this.rows.values()].filter(r => r.kind === kind).map(r => r.ownerId); }

  /** scope: a memory's vector is `memory:<id>`; a brain page's is senior_only (its text carries her conversation) */
  put(kind: VectorKind, ownerId: string, v: { model: string; hash: string; vec: Float32Array; scope?: string }): void {
    const unit = normalize(v.vec);
    const { vec, scale } = quantize(unit);
    const scope = v.scope ?? (kind === 'memory' ? `memory:${ownerId}` : 'senior_only');
    const row: VectorRow = { kind, ownerId, model: v.model, dims: vec.length, hash: v.hash, scale, vec, scope };
    this.rows.set(key(kind, ownerId), row);
    this.q.push(
      `insert into embeddings (household_id, kind, owner_id, model, dims, content_hash, scale, vec, scope, updated_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       on conflict (household_id, kind, owner_id) do update set model = excluded.model, dims = excluded.dims, content_hash = excluded.content_hash,
         scale = excluded.scale, vec = excluded.vec, scope = excluded.scope, updated_at = now()`,
      [this.household, kind, ownerId, v.model, vec.length, v.hash, scale, Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength), scope],
    );
  }

  delete(kind: VectorKind, ownerId: string): void {
    if (!this.rows.delete(key(kind, ownerId))) return;
    this.q.push('delete from embeddings where household_id = $1 and kind = $2 and owner_id = $3', [this.household, kind, ownerId]);
  }

  /** Cosine similarity of a unit query against stored vectors of one kind and model (optionally only these owners). */
  search(kind: VectorKind, query: Float32Array, o: { model: string; ids?: Set<string>; limit?: number; min?: number }): VectorHit[] {
    const q = normalize(query);
    const out: VectorHit[] = [];
    for (const r of this.rows.values()) {
      if (r.kind !== kind || r.model !== o.model || r.dims !== q.length || (o.ids && !o.ids.has(r.ownerId))) continue;
      let dot = 0;
      const v = r.vec;
      for (let i = 0; i < v.length; i++) dot += v[i] * q[i];
      const score = dot * r.scale;
      if (o.min === undefined || score >= o.min) out.push({ ownerId: r.ownerId, score });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, o.limit ?? 10);
  }

  clearMemory(): void { this.rows.clear(); }
}

/** bytea from PGLite (Uint8Array) or node-postgres (Buffer) → Int8Array view */
export function int8From(b: Uint8Array): Int8Array { return new Int8Array(b.buffer, b.byteOffset, b.byteLength).slice(); }
