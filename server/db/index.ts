// Tachi's store: PostgreSQL (PGLite locally, DATABASE_URL in production) — see docs/memory/ARCHITECTURE.md.
//
// One server process owns a household (advisory lock) and holds its working set in memory, so the hundreds of
// read sites stay synchronous and fast. Every write updates the working set at once and is queued, in order, to
// Postgres (queue.ts); writes in one tick commit together. Readers get copies: mutating a returned object never
// changes the store until it is put back (the same contract the old SQLite JSON tables had).
import fs from 'node:fs';
import path from 'node:path';
import type { Artifact, Contact, Memory, Message, Poll, Room, SessionLog, Trip, User } from '../../shared/types';
import { linkScope, type TimelineEntry, type BrainLink, type BrainPage } from '../../shared/memoryBrain';
import type { Reminder } from '../tools/types';
import { BrainStore, evidenceParams } from '../memory/store';
import { DOC_TABLES, migrate, secure, type DocTable } from './schema';
import { openSql, type Sql } from './sql';
import { WriteQueue } from './queue';
import { int, json, str, ts } from './cols';
import { VectorRepo, int8From, type VectorKind } from './vectors';

const clone = <T>(x: T): T => structuredClone(x);

/** Extra indexed columns per collection (everything else lives in `data`). */
const COLUMNS: Record<DocTable, (o: Record<string, unknown>) => Record<string, unknown>> = {
  users: o => ({ role: str(o.role) }),
  contacts: () => ({}),
  rooms: o => ({ type: str(o.type) }),
  memories: o => ({ owner_id: str(o.ownerId), status: str(o.status), visibility: str(o.visibility), year: int(o.year), created_at: ts(o.createdAt) }),
  trips: o => ({ memory_id: str(o.memoryId), status: str(o.status) }),
  artifacts: o => ({ room_id: str(o.roomId) }),
  polls: () => ({}),
  sessions: () => ({}),
  reminders: () => ({}),
};

const EPOCH = '1970-01-01T00:00:00.000Z';

class Seq { constructor(public n = 0) {} next(): number { return ++this.n; } }

export class Doc<T extends { id: string }> {
  private map = new Map<string, T>();
  constructor(private q: WriteQueue, private household: string, private table: DocTable, private seq: Seq, rows: T[]) {
    for (const r of rows) this.map.set(r.id, r);
  }
  get(id: string): T | undefined { const v = this.map.get(id); return v ? clone(v) : undefined; }
  all(): T[] { return [...this.map.values()].map(clone); }
  put(obj: T): T {
    const isNew = !this.map.has(obj.id);
    this.map.set(obj.id, clone(obj));
    const cols = COLUMNS[this.table](obj as unknown as Record<string, unknown>);
    const names = Object.keys(cols);
    const values = names.map(n => cols[n]);
    const base = ['household_id', 'id', 'seq', ...names, 'data'];
    const ph = base.map((_, i) => (i === base.length - 1 ? `$${i + 1}::jsonb` : `$${i + 1}`));
    // seq keeps the insertion order (the old rowid): set on insert only, kept on update
    this.q.push(
      `insert into ${this.table} (${base.join(', ')}) values (${ph.join(', ')})
       on conflict (household_id, id) do update set ${[...names, 'data'].map(n => `${n} = excluded.${n}`).join(', ')}`,
      [this.household, obj.id, isNew ? this.seq.next() : this.seq.n, ...values, json(obj)],
    );
    return obj;
  }
  delete(id: string): void {
    if (!this.map.delete(id)) return;
    this.q.push(`delete from ${this.table} where household_id = $1 and id = $2`, [this.household, id]);
  }
  find(pred: (x: T) => boolean): T | undefined { const v = [...this.map.values()].find(pred); return v ? clone(v) : undefined; }
  filter(pred: (x: T) => boolean): T[] { return [...this.map.values()].filter(pred).map(clone); }
  /** wipe helper: forget everything in memory (the caller queues the delete) */
  clearMemory(): void { this.map.clear(); }
}

interface Slot { id: string; createdAt: string; seq: number }

export class MessageRepo {
  private byId = new Map<string, Message>();
  private rooms = new Map<string, Slot[]>(); // per room, ordered by (created_at, seq) like the old index
  private seqOf = new Map<string, number>();
  constructor(private q: WriteQueue, private household: string, private seq: Seq, rows: (Message & { _seq: number })[]) {
    for (const r of rows) { const { _seq, ...m } = r; this.place(m as Message, _seq); }
  }
  private place(m: Message, seq: number): void {
    this.byId.set(m.id, m);
    this.seqOf.set(m.id, seq);
    const list = this.rooms.get(m.roomId) ?? [];
    const slot = { id: m.id, createdAt: m.createdAt, seq };
    let i = list.length;
    while (i > 0 && (list[i - 1].createdAt > slot.createdAt || (list[i - 1].createdAt === slot.createdAt && list[i - 1].seq > slot.seq))) i--;
    list.splice(i, 0, slot);
    this.rooms.set(m.roomId, list);
  }
  insert(m: Message): Message {
    const existing = this.byId.has(m.id);
    if (existing) this.byId.set(m.id, clone(m)); // keeps its place (created_at is not updated on conflict)
    else this.place(clone(m), this.seq.next());
    this.q.push(
      `insert into messages (household_id, id, seq, room_id, created_at, sender_id, data) values ($1, $2, $3, $4, $5, $6, $7::jsonb)
       on conflict (household_id, id) do update set data = excluded.data`,
      [this.household, m.id, this.seqOf.get(m.id)!, m.roomId, ts(m.createdAt) ?? EPOCH, str(m.senderId), json(m)],
    );
    return m;
  }
  update(m: Message): Message { return this.insert(m); }
  get(id: string): Message | undefined { const v = this.byId.get(id); return v ? clone(v) : undefined; }
  /** messages strictly older than `before` (oldest first) */
  byRoomBefore(roomId: string, before: string, limit: number): Message[] {
    const list = (this.rooms.get(roomId) ?? []).filter(s => s.createdAt < before);
    return list.slice(-limit).map(s => clone(this.byId.get(s.id)!));
  }
  /** raw text search inside the given rooms, newest first (callers must re-check the projected text) */
  search(roomIds: string[], q: string, limit: number): Message[] {
    if (!roomIds.length || !q) return [];
    const needle = q.toLowerCase();
    const hits: Slot[] = [];
    for (const r of roomIds) for (const s of this.rooms.get(r) ?? []) if ((this.byId.get(s.id)?.text ?? '').toLowerCase().includes(needle)) hits.push(s);
    hits.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.seq - a.seq));
    return hits.slice(0, limit).map(s => clone(this.byId.get(s.id)!));
  }
  byRoom(roomId: string, limit = 200): Message[] {
    return (this.rooms.get(roomId) ?? []).slice(-limit).map(s => clone(this.byId.get(s.id)!));
  }
  clearMemory(): void { this.byId.clear(); this.rooms.clear(); this.seqOf.clear(); }
}

export class KV {
  private map = new Map<string, unknown>();
  constructor(private q: WriteQueue, private household: string, rows: { key: string; data: unknown }[]) { for (const r of rows) this.map.set(r.key, r.data); }
  get<T>(key: string): T | undefined { return this.map.has(key) ? clone(this.map.get(key) as T) : undefined; }
  set<T>(key: string, value: T): T {
    this.map.set(key, clone(value));
    this.q.push(`insert into kv (household_id, key, data) values ($1, $2, $3::jsonb) on conflict (household_id, key) do update set data = excluded.data`,
      [this.household, key, json(value)]);
    return value;
  }
  del(key: string): void {
    if (!this.map.delete(key)) return;
    this.q.push('delete from kv where household_id = $1 and key = $2', [this.household, key]);
  }
  clearMemory(): void { this.map.clear(); }
}

export interface Db {
  /** the household this process owns */
  household: string;
  sql: Sql;
  users: Doc<User>;
  contacts: Doc<Contact>;
  rooms: Doc<Room>;
  messages: MessageRepo;
  memories: Doc<Memory>;
  trips: Doc<Trip>;
  artifacts: Doc<Artifact>;
  polls: Doc<Poll>;
  sessions: Doc<SessionLog>;
  reminders: Doc<Reminder>;
  kv: KV;
  /** the memory brain's pages, evidence and links */
  brain: BrainStore;
  /**
   * Everything the family may know, read through the family_* views as the tachi_family role (ARCHITECTURE §6): their
   * brain pages are compiled from this and nothing else. Cached until one of the tables behind it changes.
   */
  kinRows(): Promise<KinRows>;
  /** who deleted or forgot what (ids and counts only) */
  audit: { add(e: { actor: string; action: string; target: string; counts?: Record<string, number> }): void; list(limit?: number): Promise<AuditRow[]> };
  /** how privacy is enforced in this database: roles (family role can only read the views) or RLS only */
  guard: { roles: boolean; rls: true };
  /** embedding vectors of memories and brain pages (meaning search) */
  vectors: VectorRepo;
  /** everything queued so far is durable in Postgres */
  flush(): Promise<void>;
  /** queue health (writes committed, pending, dropped) */
  writeStats(): { written: number; pending: number; dropped: number; lastError?: string };
  wipe(): void;
  close(): Promise<void>;
}

export interface KinRows {
  pages: { slug: string; type: string; title: string; mergedInto?: string; memoryId?: string; narrative?: unknown; createdAt?: string; updatedAt?: string }[];
  evidence: TimelineEntry[];
  links: BrainLink[];
  memories: Memory[];
}
export interface AuditRow { id: number; at: string; actor: string; action: string; target: string; counts: Record<string, number> }
const KIN_TABLES = ['memories', 'kv', 'brain_pages', 'brain_evidence', 'brain_links'] as const;

export interface OpenDbOptions {
  /** production Postgres; default process.env.DATABASE_URL. Without it, PGLite under <dataDir>/pg */
  url?: string;
  /** default process.env.TACHI_HOUSEHOLD_ID or 'default' */
  household?: string;
}

export async function openDb(dataDir: string, opts: OpenDbOptions = {}): Promise<Db> {
  fs.mkdirSync(dataDir, { recursive: true });
  const url = opts.url ?? (process.env.DATABASE_URL?.trim() || undefined);
  const sql = await openSql(url ? { url } : { dir: path.join(dataDir, 'pg') });
  await migrate(sql);
  const household = opts.household ?? (process.env.TACHI_HOUSEHOLD_ID?.trim() || 'default');
  // from here on this session only sees its household's rows (RLS) and runs as tachi_app where the roles exist
  const guard = await sql.bind(household, await secure(sql));
  if (!(await sql.lockHousehold(household))) {
    await sql.close();
    throw new Error(`household "${household}" is owned by another Tachi process (Postgres advisory lock)`);
  }
  await sql.query('insert into households (id) values ($1) on conflict (id) do nothing', [household]);
  await importLegacySqlite(sql, household, dataDir);

  // load the working set
  const seq = new Seq();
  const q = new WriteQueue(sql);
  const docs = {} as Record<DocTable, Doc<{ id: string }>>;
  for (const t of DOC_TABLES) {
    const rows = await sql.query<{ data: { id: string }; seq: string | number }>(`select data, seq from ${t} where household_id = $1 order by seq`, [household]);
    for (const r of rows) seq.n = Math.max(seq.n, Number(r.seq));
    docs[t] = new Doc(q, household, t, seq, rows.map(r => r.data));
  }
  const msgRows = await sql.query<{ data: Message; seq: string | number }>('select data, seq from messages where household_id = $1 order by seq', [household]);
  for (const r of msgRows) seq.n = Math.max(seq.n, Number(r.seq));
  const messages = new MessageRepo(q, household, seq, msgRows.map(r => ({ ...r.data, _seq: Number(r.seq) })));
  const kv = new KV(q, household, await sql.query<{ key: string; data: unknown }>('select key, data from kv where household_id = $1', [household]));
  const brain = new BrainStore(q, household, {
    pages: (await sql.query<{ data: BrainPage }>('select data from brain_pages where household_id = $1', [household])).map(r => r.data),
    entries: (await sql.query<{ id: string | number; data: TimelineEntry }>('select id, data from brain_evidence where household_id = $1 order by id', [household]))
      .map(r => ({ ...r.data, id: Number(r.id) })),
    links: (await sql.query<{ id: string | number; data: BrainLink }>('select id, data from brain_links where household_id = $1 order by id', [household]))
      .map(r => ({ ...r.data, id: Number(r.id) })),
  });

  const vectors = new VectorRepo(q, household, (await sql.query<{ kind: VectorKind; owner_id: string; model: string; dims: number; content_hash: string; scale: number; vec: Uint8Array; scope: string }>(
    'select kind, owner_id, model, dims, content_hash, scale, vec, scope from embeddings where household_id = $1', [household]))
    .map(r => ({ kind: r.kind, ownerId: r.owner_id, model: r.model, dims: Number(r.dims), hash: r.content_hash, scale: Number(r.scale), vec: int8From(r.vec), scope: r.scope })));

  let kinCache: { v: number; rows: KinRows } | undefined;
  const kinRows = async (): Promise<KinRows> => {
    const v = q.version(KIN_TABLES);
    if (kinCache?.v === v) return kinCache.rows;
    await Promise.race([q.flush(), new Promise(r => setTimeout(r, 3000))]); // what the family reads is what is committed
    const rows = await sql.familyRead(async tx => ({
      pages: (await tx.query<{ slug: string; type: string; title: string; merged_into: string | null; memory_id: string | null; narrative: unknown; created_at: string | null; updated_at: string | null }>(
        'select slug, type, title, merged_into, memory_id, narrative, created_at, updated_at from family_pages')).map(r => ({
        slug: r.slug, type: r.type, title: r.title, ...(r.merged_into ? { mergedInto: r.merged_into } : {}), ...(r.memory_id ? { memoryId: r.memory_id } : {}),
        ...(r.narrative ? { narrative: r.narrative } : {}), createdAt: r.created_at ?? undefined, updatedAt: r.updated_at ?? undefined,
      })),
      evidence: (await tx.query<{ id: string | number; data: TimelineEntry }>('select id, data from family_evidence order by id')).map(r => ({ ...r.data, id: Number(r.id) })),
      links: (await tx.query<{ data: BrainLink }>('select data from family_links order by id')).map(r => r.data),
      memories: (await tx.query<{ data: Memory }>('select data from family_memories')).map(r => r.data),
    }));
    kinCache = { v, rows };
    return rows;
  };
  const audit: Db['audit'] = {
    add: e => q.push('insert into audit_log (household_id, actor, action, target, counts) values ($1, $2, $3, $4, $5::jsonb)', [household, e.actor, e.action, e.target, json(e.counts ?? {})]),
    list: async (limit = 100) => {
      await q.flush();
      return (await sql.query<{ id: string | number; at: string | Date; actor: string; action: string; target: string; counts: Record<string, number> }>(
        'select id, at, actor, action, target, counts from audit_log where household_id = $1 order by id desc limit $2', [household, limit]))
        .map(r => ({ id: Number(r.id), at: new Date(r.at).toISOString(), actor: r.actor, action: r.action, target: r.target, counts: r.counts }));
    },
  };

  const db: Db = {
    household, sql, kinRows, audit, guard: { roles: guard.roles, rls: true },
    users: docs.users as unknown as Doc<User>,
    contacts: docs.contacts as unknown as Doc<Contact>,
    rooms: docs.rooms as unknown as Doc<Room>,
    messages,
    memories: docs.memories as unknown as Doc<Memory>,
    trips: docs.trips as unknown as Doc<Trip>,
    artifacts: docs.artifacts as unknown as Doc<Artifact>,
    polls: docs.polls as unknown as Doc<Poll>,
    sessions: docs.sessions as unknown as Doc<SessionLog>,
    reminders: docs.reminders as unknown as Doc<Reminder>,
    kv,
    brain,
    vectors,
    flush: () => q.flush(),
    writeStats: () => ({ written: q.written, pending: q.pending, dropped: q.dropped, lastError: q.lastError }),
    wipe() {
      for (const t of DOC_TABLES) { docs[t].clearMemory(); q.push(`delete from ${t} where household_id = $1`, [household]); }
      messages.clearMemory(); q.push('delete from messages where household_id = $1', [household]);
      kv.clearMemory(); q.push('delete from kv where household_id = $1', [household]);
      brain.wipe();
      vectors.clearMemory(); q.push('delete from embeddings where household_id = $1', [household]);
    },
    async close() { await q.close(); await sql.close(); },
  };
  return db;
}

/**
 * One-time move from the old SQLite file (data/tachi.db) into an empty household. The file is left in place
 * (renamed nothing, deleted nothing); a kv marker records the import.
 */
async function importLegacySqlite(sql: Sql, household: string, dataDir: string): Promise<void> {
  const file = path.join(dataDir, 'tachi.db');
  if (!fs.existsSync(file)) return;
  const has = await sql.query<{ n: number }>('select count(*)::int as n from users where household_id = $1', [household]);
  if (Number(has[0]?.n) > 0) return;
  const { default: Database } = await import('better-sqlite3');
  const old = new Database(file, { readonly: true, fileMustExist: true });
  const tables = new Set((old.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]).map(r => r.name));
  let n = 0;
  const memoryIds = new Set(tables.has('memories') ? (old.prepare('select id from memories').all() as { id: string }[]).map(r => r.id) : []);
  await sql.transaction(async tx => {
    let s = 0;
    for (const t of DOC_TABLES) {
      if (!tables.has(t)) continue;
      for (const r of old.prepare(`select data from ${t} order by rowid`).all() as { data: string }[]) {
        const obj = JSON.parse(r.data) as Record<string, unknown> & { id: string };
        const cols = COLUMNS[t](obj);
        const names = Object.keys(cols);
        const base = ['household_id', 'id', 'seq', ...names, 'data'];
        await tx.query(`insert into ${t} (${base.join(', ')}) values (${base.map((_, i) => (i === base.length - 1 ? `$${i + 1}::jsonb` : `$${i + 1}`)).join(', ')}) on conflict do nothing`,
          [household, obj.id, ++s, ...names.map(k => cols[k]), json(obj)]);
        n++;
      }
    }
    if (tables.has('messages')) {
      for (const r of old.prepare('select data from messages order by created_at, rowid').all() as { data: string }[]) {
        const m = JSON.parse(r.data) as Message;
        await tx.query('insert into messages (household_id, id, seq, room_id, created_at, sender_id, data) values ($1, $2, $3, $4, $5, $6, $7::jsonb) on conflict do nothing',
          [household, m.id, ++s, m.roomId, ts(m.createdAt) ?? EPOCH, str(m.senderId), json(m)]);
        n++;
      }
    }
    if (tables.has('kv')) for (const r of old.prepare('select key, data from kv').all() as { key: string; data: string }[]) {
      await tx.query('insert into kv (household_id, key, data) values ($1, $2, $3::jsonb) on conflict do nothing', [household, r.key, json(JSON.parse(r.data))]); n++;
    }
    if (tables.has('mb_pages')) for (const r of old.prepare('select data from mb_pages').all() as { data: string }[]) {
      const p = JSON.parse(r.data) as BrainPage;
      await tx.query('insert into brain_pages (household_id, slug, type, title, merged_into, data) values ($1, $2, $3, $4, $5, $6::jsonb) on conflict do nothing',
        [household, p.slug, str(p.type) ?? 'topic', str(p.title) ?? p.slug, str(p.mergedInto), json(p)]); n++;
    }
    if (tables.has('mb_timeline')) for (const r of old.prepare('select id, data from mb_timeline order by id').all() as { id: number; data: string }[]) {
      const e = { ...(JSON.parse(r.data) as TimelineEntry), id: r.id };
      await tx.query(`insert into brain_evidence (household_id, id, page_slug, told_at, source_type, source_id, claim_key, claim_value, life_year, memory_id, corrects, data, scope)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13) on conflict do nothing`, evidenceParams(household, e)); n++;
    }
    if (tables.has('mb_links')) for (const r of old.prepare('select id, data from mb_links order by id').all() as { id: number; data: string }[]) {
      const l = JSON.parse(r.data) as BrainLink;
      const scope = linkScope(l.source, id => memoryIds.has(id));
      await tx.query('insert into brain_links (household_id, id, from_slug, to_slug, type, source, data, scope) values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8) on conflict do nothing',
        [household, r.id, l.from, l.to, l.type, str(l.source), json({ ...l, scope }), scope]); n++;
    }
    await tx.query('insert into kv (household_id, key, data) values ($1, $2, $3::jsonb) on conflict (household_id, key) do update set data = excluded.data',
      [household, 'legacy-sqlite-imported', json({ at: new Date().toISOString(), rows: n, file: 'tachi.db' })]);
  });
  old.close();
  console.log(`[db] imported ${n} rows from the old SQLite file ${file} into household "${household}"`);
}
