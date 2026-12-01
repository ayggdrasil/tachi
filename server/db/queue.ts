// Ordered write-behind queue: the household's working set changes in memory at once (reads stay synchronous), and
// every change is written to Postgres in the same order. Writes made in one tick commit together in one transaction.
//   · connection trouble → the batch is retried as a whole, with backoff (nothing is reordered or lost)
//   · a statement that can never succeed → isolated, logged loudly and dropped, so one bad row cannot stall the rest
//   · flush() resolves when everything queued so far is durable (shutdown, reset, tests)
import { transientSqlError, type Sql } from './sql';

interface Op { text: string; params: unknown[] }
const BATCH = 500;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export class WriteQueue {
  private ops: Op[] = [];
  private draining: Promise<void> | null = null;
  private scheduled = false;
  private closed = false;
  /** durable writes so far (observability) */
  written = 0;
  dropped = 0;
  lastError?: string;

  constructor(private sql: Sql, private log: (msg: string) => void = m => console.warn(m)) {}

  get pending(): number { return this.ops.length; }

  private tableVersions = new Map<string, number>();
  /** writes queued so far to these tables (family reads cache on it) */
  version(tables: readonly string[]): number { return tables.reduce((n, t) => n + (this.tableVersions.get(t) ?? 0), 0); }

  push(text: string, params: unknown[]): void {
    if (this.closed) throw new Error('store is closed');
    const table = /^\s*(?:insert\s+into|delete\s+from|update)\s+(\w+)/i.exec(text)?.[1];
    if (table) this.tableVersions.set(table, (this.tableVersions.get(table) ?? 0) + 1);
    this.ops.push({ text, params });
    if (!this.scheduled && !this.draining) {
      this.scheduled = true;
      setImmediate(() => { this.scheduled = false; void this.drain(); });
    }
  }

  /** Resolves once every write queued before the call (and any queued meanwhile) is committed. */
  async flush(): Promise<void> {
    while (this.ops.length || this.draining) await (this.draining ?? this.drain());
  }

  async close(): Promise<void> { await this.flush(); this.closed = true; }

  private drain(): Promise<void> {
    if (this.draining) return this.draining;
    this.draining = (async () => {
      let backoff = 100;
      while (this.ops.length) {
        const batch = this.ops.slice(0, BATCH);
        try {
          await this.sql.transaction(async tx => { for (const o of batch) await tx.query(o.text, o.params); });
          this.ops.splice(0, batch.length);
          this.written += batch.length;
          backoff = 100;
        } catch (e) {
          this.lastError = e instanceof Error ? e.message : String(e);
          if (transientSqlError(e)) { // keep order: retry the same batch
            this.log(`[db] write batch failed (${this.lastError}); retrying in ${backoff} ms`);
            await sleep(backoff);
            backoff = Math.min(backoff * 2, 5000);
            continue;
          }
          await this.isolate(batch);
        }
      }
    })().finally(() => { this.draining = null; });
    return this.draining;
  }

  /** A batch failed for a non-transient reason: commit statements one by one and drop only the bad one(s). */
  private async isolate(batch: Op[]): Promise<void> {
    for (const op of batch) {
      try {
        await this.sql.query(op.text, op.params);
        this.written++;
      } catch (e) {
        if (transientSqlError(e)) return; // this op and the rest stay queued; drain() retries from here
        this.dropped++;
        this.log(`[db] dropped a write that cannot succeed: ${e instanceof Error ? e.message : e} — ${op.text.slice(0, 120)}`);
      }
      this.ops.shift();
    }
  }
}
