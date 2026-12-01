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
   * After migrations: this session belongs to one household (RLS reads tachi.household) and, where the roles exist,
   * runs as tachi_app (no superuser bypass). Returns whether the role switch is in effect.
   */
  bind(household: string, o: { roles: boolean }): Promise<{ roles: boolean }>;
  /** A read for the family: one transaction as tachi_family, which can read the family_* views and nothing else. */
  familyRead<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T>;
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
  let roles = false;
  return {
    kind: 'pglite',
    query,
    exec: async text => { await db.exec(text); },
    transaction: async fn => {
      await db.transaction(async tx => { await fn({ query: async <T>(text: string, params?: unknown[]) => (await tx.query<T>(text, params ?? [])).rows }); });
    },
    bind: async (household, o) => {
      await db.query("select set_config('tachi.household', $1, false)", [household]);
      roles = false;
      if (o.roles) { try { await db.query('set role tachi_app'); roles = true; } catch { /* stays the session user: RLS still applies to non-superusers */ } }
      return { roles };
    },
    familyRead: async <T>(fn: (tx: SqlTx) => Promise<T>) => {
      let out!: T;
      await db.transaction(async tx => {
        if (roles) await tx.query('set local role tachi_family');
        out = await fn({ query: async <R>(text: string, params?: unknown[]) => (await tx.query<R>(text, params ?? [])).rows });
      });
      return out;
    },
    lockHousehold: async () => true,
    close: async () => { await db.close(); },
  };
}

async function openPostgres(url: string): Promise<Sql> {
  const { default: pg } = await import('pg');
  const max = Number(process.env.TACHI_PG_POOL || 8);
  let pool = new pg.Pool({ connectionString: url, max });
  let lockClient: import('pg').PoolClient | undefined; // advisory locks live on one session: keep it open
  let roles = false;
  const query = async <T>(text: string, params?: unknown[]) => (await pool.query(text, params)).rows as T[];
  const inTx = async <T>(fn: (c: import('pg').PoolClient) => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      const out = await fn(c);
      await c.query('commit');
      return out;
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally { c.release(); }
  };
  return {
    kind: 'postgres',
    query,
    exec: async text => { await pool.query(text); },
    transaction: async fn => { await inTx(c => fn({ query: async <T>(text: string, params?: unknown[]) => (await c.query(text, params)).rows as T[] })); },
    bind: async (household, o) => {
      // a fresh pool whose every connection is bound to the household (and runs as tachi_app where possible)
      const probe = new pg.Client({ connectionString: url });
      await probe.connect();
      let canRole = false;
      if (o.roles) { try { await probe.query('set role tachi_app'); canRole = true; } catch { /* RLS still applies (forced on owners) */ } }
      await probe.end();
      const next = new pg.Pool({ connectionString: url, max });
      next.on('connect', c => {
        void c.query("select set_config('tachi.household', $1, false)", [household]).then(() => (canRole ? c.query('set role tachi_app') : undefined)).catch(() => undefined);
      });
      const old = pool;
      pool = next;
      await old.end();
      roles = canRole;
      return { roles };
    },
    familyRead: async <T>(fn: (tx: SqlTx) => Promise<T>) => inTx(async c => {
      if (roles) await c.query('set local role tachi_family');
      return fn({ query: async <R>(text: string, params?: unknown[]) => (await c.query(text, params)).rows as R[] });
    }),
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

/** A store that keeps nothing (unit tests of in-memory logic). */
export function nullSql(kind: Sql['kind'] = 'pglite'): Sql {
  const tx: SqlTx = { query: async () => [] };
  return {
    kind, query: async () => [], exec: async () => undefined, transaction: async fn => fn(tx),
    bind: async () => ({ roles: false }), familyRead: async fn => fn(tx), lockHousehold: async () => true, close: async () => undefined,
  };
}
