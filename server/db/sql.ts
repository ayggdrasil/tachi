// SQL client for Tachi's single store (docs/memory/ARCHITECTURE.md): PostgreSQL everywhere.
//   · DATABASE_URL set  → node-postgres pool (production, managed Postgres)
//   · otherwise         → PGLite, embedded Postgres in WASM, files under <dataDir>/pg (local dev, single server)
// Same SQL on both. Callers never see which one runs.
import fs from 'node:fs';

export interface SqlTx {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Sql extends SqlTx {
  readonly kind: 'pglite' | 'postgres';
  /** several statements, no parameters (migrations) */
  exec(text: string): Promise<void>;
  transaction(fn: (tx: SqlTx) => Promise<void>): Promise<void>;
  /**
   * Session-level ownership of a household: exactly one server process holds its working set and writes it
   * (Postgres advisory lock). PGLite is single-process by construction, so it always succeeds.
   */
  lockHousehold(id: string): Promise<boolean>;
  close(): Promise<void>;
}

export interface SqlOptions { url?: string; dir?: string }

export async function openSql(o: SqlOptions): Promise<Sql> {
  if (o.url) return openPostgres(o.url);
  if (!o.dir) throw new Error('openSql: a PGLite directory or a DATABASE_URL is required');
  return openPglite(o.dir);
}

async function openPglite(dir: string): Promise<Sql> {
  fs.mkdirSync(dir, { recursive: true });
  const { PGlite } = await import('@electric-sql/pglite');
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
  const db = await PGlite.create(dir, { extensions: { pg_trgm } });
  const query = async <T>(text: string, params?: unknown[]) => (await db.query<T>(text, params ?? [])).rows;
  return {
    kind: 'pglite',
    query,
    exec: async text => { await db.exec(text); },
    transaction: async fn => {
      await db.transaction(async tx => { await fn({ query: async <T>(text: string, params?: unknown[]) => (await tx.query<T>(text, params ?? [])).rows }); });
    },
    lockHousehold: async () => true,
    close: async () => { await db.close(); },
  };
}

async function openPostgres(url: string): Promise<Sql> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.TACHI_PG_POOL || 8) });
  let lockClient: import('pg').PoolClient | undefined; // advisory locks live on one session: keep it open
  const query = async <T>(text: string, params?: unknown[]) => (await pool.query(text, params)).rows as T[];
  return {
    kind: 'postgres',
    query,
    exec: async text => { await pool.query(text); },
    transaction: async fn => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await fn({ query: async <T>(text: string, params?: unknown[]) => (await c.query(text, params)).rows as T[] });
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally { c.release(); }
    },
    lockHousehold: async id => {
      lockClient ??= await pool.connect();
      const r = await lockClient.query('select pg_try_advisory_lock(hashtext($1)) as ok', [`tachi:household:${id}`]);
      return !!r.rows[0]?.ok;
    },
    close: async () => { lockClient?.release(true); await pool.end(); }, // destroying the session frees its advisory lock
  };
}

/** Errors worth retrying as-is (connection trouble), as opposed to a statement that will never succeed. */
export function transientSqlError(e: unknown): boolean {
  const err = e as { code?: string; message?: string };
  if (typeof err?.code === 'string' && /^(08|53|57P0|40001|40P01)/.test(err.code)) return true;
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|Connection terminated|socket hang up/i.test(err?.message ?? '');
}
