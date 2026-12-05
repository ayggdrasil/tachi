// One-way sync to a family's own GBrain (ARCHITECTURE §7). What it writes is the family projection — exactly what the
// family sees in /brain — as GBrain pages and typed links under `<prefix>/`. Tachi never reads anything back (no recall,
// no merge): that brain belongs to the family, and Tachi's database stays the only source of truth.
//   · driven by brain page changes (debounced), and reconciled in full on start, after a reset and after a privacy change
//   · a page that leaves the projection (a memory made private or deleted, a forgotten conversation) is purged there too
//   · a page is written only when its content or links changed (hashes kept in kv), so her private conversation — which
//     never changes the projection — causes no write at all, not even a timestamp
//   · nothing here blocks or fails a Tachi flow: one background queue; errors go to the log and /api/status, then retry
import { createHash } from 'node:crypto';
import { GbrainClient, GbrainError, type GbrainOptions } from './client';
import { brainLinkType, cleanPrefix, fullSlug, type GbrainPage } from './format';

/** Where the pages come from: the family projection (server/memory: gbrainPagesAs / gbrainPagesFor with level 'kin'). */
export interface SyncSource {
  all(linkPrefix: string): Promise<GbrainPage[]>;
  some(slugs: string[], linkPrefix: string): Promise<Map<string, GbrainPage | null>>;
}

/** What was last written, per full slug: a hash of content + links, and the links (to, GBrain type, context). */
interface Written { h: string; l: string[] }
export interface SyncMemo { url: string; prefix: string; pages: Record<string, Written> }
export interface SyncStore { get(): SyncMemo | undefined; set(v: SyncMemo): void }

export interface SyncStatus {
  engine: 'gbrain';
  state: 'starting' | 'ok' | 'error';
  /** pages written there (the family projection, as last synced) */
  pages: number;
  /** changes waiting for the next batch */
  pending: number;
  lastError?: string;
  lastOkAt?: string;
}

export interface SyncOptions {
  /** wait this long after a change for more changes before writing (default 1500 ms) */
  debounceMs?: number;
  /** first retry after a failure (doubles up to 5 minutes; default 30 s) */
  retryMs?: number;
  client?: GbrainClient;
}

const WARN_EVERY_MS = 60_000;
const linkKey = (to: string, type: string, context: string) => `${to}\t${type}\t${context}`;
const linkOf = (key: string) => { const [to, type, context] = key.split('\t'); return { to, type, context }; };

export class GbrainSync {
  readonly prefix: string;
  readonly url: string;
  private client: GbrainClient;
  private timeoutMs: number;
  private written = new Map<string, Written>();
  private dirty = new Set<string>();
  private full = false;
  private chain: Promise<void> = Promise.resolve();
  private timer?: NodeJS.Timeout;
  private retryTimer?: NodeJS.Timeout;
  private retryMs: number;
  private nextRetry: number;
  private warnedAt = 0;
  private st: { state: SyncStatus['state']; lastError?: string; lastOkAt?: string } = { state: 'starting' };

  constructor(opts: GbrainOptions, private src: SyncSource, private store: SyncStore, private o: SyncOptions = {}) {
    this.url = opts.url;
    this.prefix = cleanPrefix(opts.prefix ?? 'tachi') || 'tachi';
    this.client = o.client ?? new GbrainClient(opts.url, opts.token);
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.retryMs = this.nextRetry = o.retryMs ?? 30_000;
    const memo = store.get();
    if (memo && memo.url === this.url && memo.prefix === this.prefix) for (const [k, v] of Object.entries(memo.pages)) this.written.set(k, v);
  }

  /** Bring the family's brain in line with the projection (background). */
  start(): void {
    console.log(`[gbrain] one-way family sync on: ${this.url} (pages under ${this.prefix}/)`);
    this.reconcile();
  }

  /** Pages that may have changed (any audience): the ones the family sees are rewritten if they differ. */
  changed(slugs: string[]): void {
    for (const s of slugs) this.dirty.add(s);
    if (slugs.length) this.schedule(this.o.debounceMs ?? 1500);
  }

  /** Compare everything (start, after a reset, after a privacy change): write what differs, purge what left. */
  reconcile(): void {
    this.full = true;
    this.schedule(0);
  }

  /** Resolves when everything scheduled so far has been attempted. */
  async flush(): Promise<void> {
    for (let i = 0; i < 5; i++) {
      if (this.timer) { clearTimeout(this.timer); this.timer = undefined; this.enqueue(); }
      await this.chain;
      if (!this.timer) return;
    }
  }

  /** Stop scheduling and wait for the write in progress (shutdown). What is left is caught up at the next start. */
  async drain(): Promise<void> {
    this.stop();
    await this.chain;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.timer = this.retryTimer = undefined;
  }

  status(): SyncStatus {
    return { engine: 'gbrain', pages: this.written.size, pending: this.dirty.size + (this.full ? 1 : 0), ...this.st };
  }

  // ── internals ──

  private schedule(ms: number): void {
    if (this.timer) { if (ms > 0) return; clearTimeout(this.timer); }
    this.timer = setTimeout(() => { this.timer = undefined; this.enqueue(); }, ms);
    this.timer.unref?.();
  }

  private enqueue(): void {
    const run = () => this.run();
    this.chain = this.chain.then(run, run);
  }

  private async run(): Promise<void> {
    const full = this.full;
    const slugs = [...this.dirty];
    if (!full && !slugs.length) return;
    this.full = false;
    this.dirty.clear();
    try {
      if (full) await this.reconcileNow();
      else await this.batch(slugs);
      this.st = { state: 'ok', lastOkAt: new Date().toISOString() };
      this.nextRetry = this.retryMs;
    } catch (e) {
      this.fail(e);
      // whatever was not written is caught up by a full pass once the brain answers again
      if (!this.retryTimer) {
        this.retryTimer = setTimeout(() => { this.retryTimer = undefined; this.reconcile(); }, this.nextRetry);
        this.retryTimer.unref?.();
        this.nextRetry = Math.min(this.nextRetry * 2, 5 * 60_000);
      }
    } finally {
      this.store.set({ url: this.url, prefix: this.prefix, pages: Object.fromEntries(this.written) });
    }
  }

  private async batch(slugs: string[]): Promise<void> {
    const got = await this.src.some(slugs, this.prefix);
    const put: GbrainPage[] = [];
    const del = new Set<string>();
    for (const [asked, page] of got) {
      const full = fullSlug(this.prefix, asked);
      if (!page) { if (this.written.has(full)) del.add(full); continue; }
      if (fullSlug(this.prefix, page.slug) !== full && this.written.has(full)) del.add(full); // merged into another page
      put.push(page);
    }
    await this.write(put, del);
  }

  private async reconcileNow(): Promise<void> {
    const remote = await this.listRemote();
    const pages = await this.src.all(this.prefix);
    const want = new Set(pages.map(p => fullSlug(this.prefix, p.slug)));
    for (const s of [...this.written.keys()]) if (!remote.has(s)) this.written.delete(s); // removed there by hand: write it again
    await this.write(pages, new Set([...remote].filter(s => !want.has(s))));
  }

  /**
   * Pages first (a link never points at a page that is not there), then their new links, then the purges. A page whose
   * links shrank is started over (links cannot be removed one by one), and the links into it are added back.
   */
  private async write(pages: GbrainPage[], del: Set<string>): Promise<void> {
    try { await this.writeAll(pages, del); }
    catch (e) {
      // stopped half way (the brain went away): forget what we think is there, so the next full pass rewrites it all
      if (this.mutated && !(e instanceof LinksRefused)) this.written.clear();
      throw e;
    } finally { this.mutated = false; }
  }

  private mutated = false;

  private async writeAll(pages: GbrainPage[], del: Set<string>): Promise<void> {
    const byFull = new Map(pages.map(p => [fullSlug(this.prefix, p.slug), p]));
    // a link target the family can see but that is not there yet comes along
    const absent = new Set<string>();
    for (const p of byFull.values()) for (const l of p.links) { const t = fullSlug(this.prefix, l.to); if (!byFull.has(t) && !this.written.has(t)) absent.add(l.to); }
    if (absent.size) for (const p of (await this.src.some([...absent], this.prefix)).values()) if (p) byFull.set(fullSlug(this.prefix, p.slug), p);

    const adds = new Map<string, Set<string>>(); // from → link keys to add
    const need = (from: string, k: string) => { let a = adds.get(from); if (!a) adds.set(from, (a = new Set())); a.add(k); };
    const restarted = new Set<string>();
    for (const [full, p] of byFull) {
      const keys = [...new Set(p.links.map(l => linkKey(fullSlug(this.prefix, l.to), brainLinkType(l.type, l.context), l.context || l.type)))].sort();
      const h = createHash('sha1').update(p.content).update('\0').update(keys.join('\n')).digest('base64url');
      const prev = this.written.get(full);
      if (prev?.h === h) continue;
      const stale = prev ? prev.l.filter(k => { const t = linkOf(k).to; return !keys.includes(k) && !del.has(t) && this.written.has(t); }) : [];
      if (stale.length) { await this.call('delete_page', { slug: full, force: true, purge: true }); restarted.add(full); }
      await this.call('put_page', { slug: full, content: p.content, force: true, reason: 'tachi: family sync' });
      for (const k of keys) if (stale.length || !prev?.l.includes(k)) need(full, k);
      this.written.set(full, { h, l: keys });
    }
    // links into a page that was started over (add_link is idempotent)
    if (restarted.size) for (const [from, w] of this.written) for (const k of w.l) if (restarted.has(linkOf(k).to)) need(from, k);

    let refused: unknown;
    for (const [from, add] of adds) {
      for (const k of add) {
        const l = linkOf(k);
        if (del.has(l.to)) continue;
        try { await this.call('add_link', { from, to: l.to, link_type: l.type, link_source: 'tachi', context: l.context }); }
        catch (e) {
          if (transport(e)) throw e;
          refused = e;
          const w = this.written.get(from); // try this page again on the next full pass
          if (w) this.written.set(from, { h: '', l: w.l.filter(x => x !== k) });
        }
      }
    }
    for (const slug of del) {
      await this.call('delete_page', { slug, force: true, purge: true });
      this.written.delete(slug);
    }
    if (refused) throw new LinksRefused(refused); // everything else is written; the refusal shows in the status
  }

  /** Every page under <prefix>/ there (lowercase full slugs). */
  private async listRemote(): Promise<Set<string>> {
    const out = new Set<string>();
    const pre = `${this.prefix}/`;
    for (let offset = 0, round = 0; round < 1000; round++) {
      const rows = await this.call<{ slug?: unknown }[]>('list_pages', { slug_prefix: pre, limit: 100, offset });
      const list = Array.isArray(rows) ? rows : [];
      for (const r of list) if (typeof r?.slug === 'string' && r.slug.startsWith(pre)) out.add(r.slug);
      if (list.length < 100) break;
      offset += list.length;
    }
    return out;
  }

  private call<T = unknown>(tool: string, args: Record<string, unknown>): Promise<T> {
    if (tool !== 'list_pages') this.mutated = true; // even a call that fails may have landed
    return this.client.call<T>(tool, args, this.timeoutMs);
  }

  private fail(e: unknown): void {
    const msg = e instanceof Error ? e.message : String(e);
    this.st = { ...this.st, state: 'error', lastError: msg };
    if (Date.now() - this.warnedAt > WARN_EVERY_MS) {
      this.warnedAt = Date.now();
      console.warn(`[gbrain] family sync failed (Tachi unaffected, will retry): ${msg}`);
    }
  }
}

/** Some links were refused (an undeclared type, say): the pages are written, those links are retried later. */
class LinksRefused extends Error {
  constructor(cause: unknown) { super(cause instanceof Error ? cause.message : String(cause)); }
}

const transport = (e: unknown) => e instanceof GbrainError && (e.code === 'timeout' || e.code === 'unreachable' || e.code === 'unauthorized' || e.code.startsWith('http_'));
