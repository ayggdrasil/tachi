// Text → meaning vectors (gemini-embedding-001, 768 dims) through Gemini's OpenAI-compatible endpoint
// (POST {base}/embeddings, Authorization: Bearer). Used for memories and brain pages (documents) and for her question
// when keywords are not enough (query). Off unless a Gemini key is configured, or with TACHI_EMBEDDINGS=off.
// Never throws into a flow: callers get [] / undefined and fall back to keywords.
import { GEMINI_DEFAULT_BASE } from '../brain/providers/gemini';

export interface Embedder {
  readonly model: string;
  readonly dims: number;
  /** when a meaning hit counts, for THIS model's score range (recall.ts); omitted → the Gemini calibration */
  readonly calibration?: { floor: number; strong: number; lead: number; band: number };
  /** a key is configured and the provider is not cooling down after failures */
  available(): boolean;
  /** unit-length vectors, one per text (same order); throws on failure */
  embed(texts: string[], o?: { signal?: AbortSignal }): Promise<Float32Array[]>;
}

export const EMBED_MODEL = process.env.TACHI_EMBED_MODEL?.trim() || 'gemini-embedding-001';
export const EMBED_DIMS = Number(process.env.TACHI_EMBED_DIMS) || 768;
const BATCH = 96;
const TIMEOUT_MS = 10_000;
const COOLDOWN_MS = 60_000;

export function geminiEmbedder(): Embedder {
  let failures = 0;
  let openUntil = 0;
  const base = () => (process.env.GEMINI_BASE_URL || GEMINI_DEFAULT_BASE).replace(/\/$/, '');
  return {
    model: `${EMBED_MODEL}@${EMBED_DIMS}`,
    dims: EMBED_DIMS,
    available: () => !!process.env.GEMINI_API_KEY && process.env.TACHI_EMBEDDINGS !== 'off' && Date.now() >= openUntil,
    async embed(texts, o = {}) {
      const out: Float32Array[] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
        const onOuter = () => ctrl.abort();
        o.signal?.addEventListener('abort', onOuter, { once: true });
        try {
          const res = await fetch(`${base()}/embeddings`, {
            method: 'POST', signal: ctrl.signal,
            headers: { Authorization: `Bearer ${process.env.GEMINI_API_KEY ?? ''}`, 'content-type': 'application/json' },
            body: JSON.stringify({ model: EMBED_MODEL, input: texts.slice(i, i + BATCH), dimensions: EMBED_DIMS }),
          });
          if (!res.ok) throw new Error(`embeddings ${res.status}: ${(await res.text()).slice(0, 160)}`);
          const j = await res.json() as { data?: { embedding: number[]; index?: number }[] };
          const rows = [...(j.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
          if (rows.length !== Math.min(BATCH, texts.length - i)) throw new Error('embeddings: wrong number of vectors');
          for (const r of rows) out.push(unit(r.embedding));
          failures = 0;
        } catch (e) {
          if (++failures >= 2) { openUntil = Date.now() + COOLDOWN_MS; console.warn(`[embed] ${e instanceof Error ? e.message : e}; meaning search pauses for ${COOLDOWN_MS / 1000}s`); }
          throw e;
        } finally { clearTimeout(timer); o.signal?.removeEventListener('abort', onOuter); }
      }
      return out;
    },
  };
}

function unit(v: number[]): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return Float32Array.from(v, x => x / n);
}

/** A deterministic stand-in for tests: bag-of-character-bigrams hashed into `dims` (similar words → similar vectors). */
export function fakeEmbedder(dims = 64, synonyms: Record<string, string> = {}): Embedder & { calls: number } {
  const e = {
    model: `fake@${dims}`, dims, calls: 0,
    calibration: { floor: 0.2, strong: 0.95, lead: 0.05, band: 0.05 },
    available: () => true,
    async embed(texts: string[]) {
      e.calls++;
      return texts.map(t => {
        let s = t;
        for (const [a, b] of Object.entries(synonyms)) s = s.split(a).join(b);
        const v = new Float32Array(dims);
        const chars = [...s.replace(/\s+/g, '')];
        for (let i = 0; i < chars.length - 1; i++) {
          let h = 2166136261;
          for (const c of chars[i] + chars[i + 1]) { h ^= c.codePointAt(0)!; h = Math.imul(h, 16777619) >>> 0; }
          v[h % dims] += 1;
        }
        return unit([...v]);
      });
    },
  };
  return e;
}
