// Values bound to typed columns and jsonb. Postgres is stricter than the old SQLite JSON tables: a malformed timestamp,
// a fractional year or a NUL character would make an insert fail forever (and the write queue would have to drop it).
// Typed columns are only indexes over `data`, so a value that does not fit becomes NULL there; `data` keeps the object.

/** ISO timestamp or null */
export const ts = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);
/** integer or null */
export const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 2 ** 31 ? v : null);
/** text or null */
export const str = (v: unknown): string | null => (typeof v === 'string' ? v.replaceAll('\u0000', '') : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null);

/** jsonb text: Postgres jsonb rejects \u0000 inside strings, so NUL characters are removed (never meaningful here) */
export function json(v: unknown): string {
  const s = JSON.stringify(v ?? null);
  return s.includes('\\u0000') ? JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' ? x.replaceAll('\u0000', '') : x)) : s;
}
