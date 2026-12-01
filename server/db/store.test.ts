// Tachi's store (PostgreSQL via PGLite here): durability across restarts, the ordering contract the app relies on,
// copies on read, wipe, the one-time import from the old SQLite file, and the write queue's failure handling.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import type { Message, User } from '../../shared/types';
import { openDb } from './index';
import { WriteQueue } from './queue';
import type { Sql, SqlTx } from './sql';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tachi-store-'));
let hh = 0;
/** a fresh household per test, so the suite also runs against one shared Postgres (DATABASE_URL=… npx tsx --test …) */
const fresh = () => `t${process.pid}-${Date.now()}-${++hh}`;
const user = (id: string, name: string): User => ({ id, name, role: 'family' } as User);
const msg = (id: string, roomId: string, createdAt: string, text: string): Message =>
  ({ id, roomId, senderId: 'mom', kind: 'text', text, createdAt } as Message);

test('everything written survives a restart, in the same order', async () => {
  const dir = tmp(); const household = fresh();
  let db = await openDb(dir, { household });
  db.users.put(user('u2', 'B')); db.users.put(user('u1', 'A')); db.users.put(user('u3', 'C'));
  db.users.put({ ...user('u2', 'B'), name: 'B2' }); // an update keeps its place
  db.users.delete('u3');
  db.messages.insert(msg('m1', 'r', '2026-11-01T10:00:00.000Z', 'first'));
  db.messages.insert(msg('m2', 'r', '2026-11-01T09:00:00.000Z', 'earlier'));
  db.kv.set('demo', { step: 3 });
  db.brain.putPage({ slug: 'mom', type: 'person', title: 'Mom' } as never);
  db.brain.append({ slug: 'mom', toldAt: '2026-11-01T10:00:00.000Z', summary: 's', source: { kind: 'chat', ref: 'm1' } } as never);
  db.brain.link({ from: 'mom', to: 'busan', type: 'visited', source: 'chat:m1', at: '2026-11-01T10:00:00.000Z' } as never);
  await db.close();

  db = await openDb(dir, { household });
  assert.deepEqual(db.users.all().map(u => `${u.id}:${u.name}`), ['u2:B2', 'u1:A']);
  assert.deepEqual(db.messages.byRoom('r').map(m => m.id), ['m2', 'm1'], 'messages ordered by time');
  assert.deepEqual(db.kv.get('demo'), { step: 3 });
  assert.deepEqual(db.brain.counts(), { pages: 1, entries: 1, links: 1 });
  assert.equal(db.brain.append({ slug: 'mom', toldAt: '2026-11-02T00:00:00.000Z', summary: 't', source: { kind: 'chat', ref: 'm2' } } as never).id, 2, 'evidence ids continue');
  assert.equal(db.writeStats().dropped, 0);
  // new rows after a restart still go after the old ones
  db.users.put(user('u4', 'D'));
  await db.close();
  db = await openDb(dir, { household });
  assert.deepEqual(db.users.all().map(u => u.id), ['u2', 'u1', 'u4']);
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('message history: windows, before-cursor, search, upsert keeps its place', async () => {
  const dir = tmp(); const household = fresh();
  const db = await openDb(dir, { household });
  for (let i = 0; i < 10; i++) db.messages.insert(msg(`m${i}`, 'r', `2026-11-01T10:0${i}:00.000Z`, i % 2 ? `Busan ${i}` : `other ${i}`));
  db.messages.insert(msg('same-a', 'r2', '2026-11-01T10:00:00.000Z', 'tie a'));
  db.messages.insert(msg('same-b', 'r2', '2026-11-01T10:00:00.000Z', 'tie b'));
  assert.deepEqual(db.messages.byRoom('r', 3).map(m => m.id), ['m7', 'm8', 'm9']);
  assert.deepEqual(db.messages.byRoomBefore('r', '2026-11-01T10:05:00.000Z', 2).map(m => m.id), ['m3', 'm4']);
  assert.deepEqual(db.messages.search(['r'], 'busan', 2).map(m => m.id), ['m9', 'm7'], 'newest first, case-insensitive');
  assert.deepEqual(db.messages.search(['r2'], 'tie', 5).map(m => m.id), ['same-b', 'same-a']);
  assert.deepEqual(db.messages.byRoom('r2').map(m => m.id), ['same-a', 'same-b'], 'ties keep insertion order');
  db.messages.update({ ...db.messages.get('m3')!, text: 'edited', edited: true } as Message);
  assert.deepEqual(db.messages.byRoom('r', 10).map(m => m.id).indexOf('m3'), 3);
  assert.equal(db.messages.get('m3')!.text, 'edited');
  await db.flush();
  const rows = await db.sql.query<{ n: number }>("select count(*)::int as n from messages where data->>'text' ilike $1", ['%busan%']);
  assert.equal(rows[0].n, 4, 'rows are queryable in Postgres (m3 was edited away)');
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('readers get copies: mutating a result never changes the store', async () => {
  const dir = tmp(); const household = fresh();
  const db = await openDb(dir, { household });
  const u = user('u1', 'A');
  db.users.put(u);
  u.name = 'changed after put';
  const got = db.users.get('u1')!;
  got.name = 'changed after get';
  db.users.all()[0].name = 'changed in all';
  assert.equal(db.users.get('u1')!.name, 'A');
  db.kv.set('k', { a: 1 });
  (db.kv.get<{ a: number }>('k')!).a = 2;
  assert.deepEqual(db.kv.get('k'), { a: 1 });
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wipe empties the household durably; brain ids restart at 1', async () => {
  const dir = tmp(); const household = fresh();
  let db = await openDb(dir, { household });
  db.users.put(user('u1', 'A'));
  db.messages.insert(msg('m1', 'r', '2026-11-01T10:00:00.000Z', 'x'));
  db.kv.set('k', 1);
  db.brain.append({ slug: 'mom', toldAt: '2026-11-01T10:00:00.000Z', summary: 's', source: { kind: 'chat', ref: 'm1' } } as never);
  db.wipe();
  db.users.put(user('u9', 'Z')); // writes after a wipe land after the deletes
  assert.equal(db.brain.append({ slug: 'mom', toldAt: '2026-11-01T10:00:00.000Z', summary: 's', source: { kind: 'chat', ref: 'm1' } } as never).id, 1);
  await db.close();
  db = await openDb(dir, { household });
  assert.deepEqual(db.users.all().map(u => u.id), ['u9']);
  assert.equal(db.messages.byRoom('r').length, 0);
  assert.equal(db.kv.get('k'), undefined);
  assert.deepEqual(db.brain.counts(), { pages: 0, entries: 1, links: 0 });
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('values Postgres would reject (NUL, bad timestamps, fractional years) are still stored, never dropped', async () => {
  const dir = tmp(); const household = fresh();
  let db = await openDb(dir, { household });
  db.messages.insert(msg('nul', 'r', 'not a date', 'a\u0000b'));
  db.memories.put({ id: 'mem', ownerId: 'mom', status: 'saved', year: 1988.5, createdAt: 'sometime' } as never);
  db.brain.append({ slug: 'mom', toldAt: 'yesterday', summary: 'x\u0000', when: { year: '1988' }, source: { kind: 'chat', ref: 'nul' } } as never);
  await db.flush();
  assert.equal(db.writeStats().dropped, 0, db.writeStats().lastError ?? '');
  await db.close();
  db = await openDb(dir, { household });
  assert.equal(db.messages.get('nul')!.text, 'ab');
  assert.equal(db.memories.get('mem')!.year, 1988.5, 'data keeps the object; only the typed column is null');
  assert.equal(db.brain.allEntries()[0].summary, 'x');
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('households are separate', async () => {
  const dir = tmp(); const kim = fresh(); const lee = fresh();
  let a = await openDb(dir, { household: kim });
  a.users.put(user('u1', 'Kim'));
  await a.close();
  const b = await openDb(dir, { household: lee });
  assert.equal(b.users.all().length, 0);
  b.users.put(user('u1', 'Lee'));
  await b.close();
  a = await openDb(dir, { household: kim });
  assert.equal(a.users.get('u1')!.name, 'Kim');
  await a.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the database enforces privacy: one household cannot see or write another; the family role reads only its views', async () => {
  const dir = tmp(); const kim = fresh(); const lee = fresh();
  const a = await openDb(dir, { household: kim });
  a.users.put(user('u1', 'Kim'));
  a.memories.put({ id: 'm-shared', ownerId: 'mom', status: 'saved', visibility: 'family', title: 't', story: 's', summary: 's', people: [], emotions: [], tags: [], createdAt: '2026-11-01T00:00:00.000Z' } as never);
  a.memories.put({ id: 'm-private', ownerId: 'mom', status: 'saved', visibility: 'private', title: 't', story: 's', summary: 's', people: [], emotions: [], tags: [], createdAt: '2026-11-01T00:00:00.000Z' } as never);
  a.kv.set('privacy', { memory: 'family' });
  a.brain.append({ slug: 'memories/m-shared', toldAt: '2026-11-01T00:00:00.000Z', summary: 'shared', source: { kind: 'memory', ref: 'm-shared', by: 'mom' }, memoryId: 'm-shared' } as never);
  a.brain.append({ slug: 'memories/m-private', toldAt: '2026-11-01T00:00:00.000Z', summary: 'private', source: { kind: 'memory', ref: 'm-private', by: 'mom' }, memoryId: 'm-private' } as never);
  a.brain.append({ slug: 'self/me', toldAt: '2026-11-01T00:00:00.000Z', summary: 'chat', source: { kind: 'chat', ref: 'c1', by: 'mom' } } as never);
  a.brain.append({ slug: 'people/jieun', toldAt: '2026-11-01T00:00:00.000Z', summary: 'daughter', source: { kind: 'seed', ref: 'user:jieun', by: 'tachi' } } as never);
  await a.flush();
  assert.equal(a.guard.rls, true);
  // what the family role can read: the views, filtered by scope and share state; no table at all
  const fam = await a.kinRows();
  assert.deepEqual(fam.evidence.map(e => e.summary).sort(), ['daughter', 'shared'], 'household facts and the shared memory only');
  assert.deepEqual(fam.memories.map(m => m.id), ['m-shared']);
  if (a.guard.roles) {
    await assert.rejects(a.sql.familyRead(tx => tx.query('select * from brain_evidence')), /permission denied/);
    await assert.rejects(a.sql.familyRead(tx => tx.query('select * from memories')), /permission denied/);
    await assert.rejects(a.sql.familyRead(tx => tx.query('select * from messages')), /permission denied/);
  }
  a.kv.set('privacy', { memory: 'private' });
  assert.deepEqual((await a.kinRows()).memories, [], 'memories made private for the family: the view follows at once');
  await a.close();
  const b = await openDb(dir, { household: lee });
  const rows = await b.sql.query<{ household_id: string }>('select household_id from users union all select household_id from brain_evidence union all select household_id from memories');
  assert.ok(rows.every(r => r.household_id === lee), 'a query with no household filter still sees only this household (RLS)');
  await assert.rejects(b.sql.query("insert into users (household_id, id, seq, data) values ($1, 'x', 1, '{}')", [kim]), /row-level security/);
  assert.deepEqual((await b.kinRows()).evidence, []);
  await b.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an existing SQLite tachi.db is imported once into an empty household', async () => {
  const dir = tmp(); const household = fresh();
  const old = new Database(path.join(dir, 'tachi.db'));
  for (const t of ['users', 'contacts', 'rooms', 'memories', 'trips', 'artifacts', 'polls', 'sessions', 'reminders']) old.exec(`CREATE TABLE ${t}(id TEXT PRIMARY KEY, data TEXT NOT NULL)`);
  old.exec('CREATE TABLE messages(id TEXT PRIMARY KEY, room_id TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL)');
  old.exec('CREATE TABLE kv(key TEXT PRIMARY KEY, data TEXT NOT NULL)');
  old.exec('CREATE TABLE mb_pages(slug TEXT PRIMARY KEY, type TEXT NOT NULL, data TEXT NOT NULL)');
  old.exec('CREATE TABLE mb_timeline(id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, told_at TEXT NOT NULL, data TEXT NOT NULL)');
  old.exec('CREATE TABLE mb_links(id INTEGER PRIMARY KEY AUTOINCREMENT, from_slug TEXT NOT NULL, to_slug TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(from_slug, to_slug, type))');
  const put = (t: string, o: { id: string }) => old.prepare(`INSERT INTO ${t}(id, data) VALUES(?, ?)`).run(o.id, JSON.stringify(o));
  put('users', user('mom', 'Mom')); put('users', user('jieun', 'Jieun'));
  put('memories', { id: 'mem1', ownerId: 'mom', status: 'saved', year: 1988, createdAt: '2026-11-01T00:00:00.000Z' } as never);
  for (const m of [msg('a', 'r', '2026-11-01T10:00:00.000Z', 'hi'), msg('b', 'r', '2026-11-01T11:00:00.000Z', 'there')]) {
    old.prepare('INSERT INTO messages(id, room_id, created_at, data) VALUES(?, ?, ?, ?)').run(m.id, m.roomId, m.createdAt, JSON.stringify(m));
  }
  old.prepare('INSERT INTO kv(key, data) VALUES(?, ?)').run('locale', JSON.stringify('ko'));
  old.prepare('INSERT INTO mb_pages(slug, type, data) VALUES(?, ?, ?)').run('mom', 'person', JSON.stringify({ slug: 'mom', type: 'person', title: 'Mom' }));
  for (const s of ['one', 'two']) old.prepare('INSERT INTO mb_timeline(slug, told_at, data) VALUES(?, ?, ?)').run('mom', '2026-11-01T10:00:00.000Z',
    JSON.stringify({ slug: 'mom', toldAt: '2026-11-01T10:00:00.000Z', summary: s, source: { kind: 'chat', ref: 'a' } }));
  old.prepare('INSERT INTO mb_links(from_slug, to_slug, type, data) VALUES(?, ?, ?, ?)').run('mom', 'busan', 'visited', JSON.stringify({ from: 'mom', to: 'busan', type: 'visited' }));
  old.close();

  let db = await openDb(dir, { household });
  assert.deepEqual(db.users.all().map(u => u.id), ['mom', 'jieun']);
  assert.equal(db.memories.get('mem1')!.year, 1988);
  assert.deepEqual(db.messages.byRoom('r').map(m => m.text), ['hi', 'there']);
  assert.equal(db.kv.get('locale'), 'ko');
  assert.deepEqual(db.brain.timeline('mom').map(e => [e.id, e.summary]), [[1, 'one'], [2, 'two']]);
  assert.equal(db.brain.linksFrom('mom').length, 1);
  assert.equal((db.kv.get<{ rows: number }>('legacy-sqlite-imported'))!.rows, 10);
  db.users.delete('jieun');
  await db.close();
  db = await openDb(dir, { household }); // not imported again
  assert.deepEqual(db.users.all().map(u => u.id), ['mom']);
  await db.close();
  assert.ok(fs.existsSync(path.join(dir, 'tachi.db')), 'the old file is left in place');
  fs.rmSync(dir, { recursive: true, force: true });
});

/** a fake Postgres: records committed statements, fails on demand */
function fakeSql(fail: (text: string, attempt: number) => Error | undefined) {
  const committed: string[] = [];
  let attempt = 0;
  const run = async (text: string, sink: string[]) => {
    const e = fail(text, ++attempt);
    if (e) throw e;
    sink.push(text);
    return [];
  };
  const sql: Sql = {
    kind: 'postgres',
    query: async text => run(text, committed) as never,
    exec: async () => undefined,
    transaction: async (fn: (tx: SqlTx) => Promise<void>) => {
      const staged: string[] = [];
      await fn({ query: async text => run(text, staged) as never });
      committed.push(...staged);
    },
    bind: async () => ({ roles: false }),
    familyRead: async fn => fn({ query: async () => [] as never }),
    lockHousehold: async () => true,
    close: async () => undefined,
  };
  return { sql, committed };
}

test('one process owns a household: a second opener is refused until the first closes', { skip: !process.env.DATABASE_URL && 'needs DATABASE_URL (PGLite is single-process by construction)' }, async () => {
  const dir = tmp(); const household = fresh();
  const a = await openDb(dir, { household });
  await assert.rejects(openDb(dir, { household }), /owned by another Tachi process/);
  await a.close();
  const b = await openDb(dir, { household });
  await b.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('write queue: a connection blip is retried in order; a bad statement is dropped alone', async () => {
  const blip = fakeSql((text, n) => (n === 2 ? Object.assign(new Error('Connection terminated unexpectedly'), {}) : undefined));
  const q1 = new WriteQueue(blip.sql, () => undefined);
  for (const s of ['a', 'b', 'c']) q1.push(s, []);
  await q1.flush();
  assert.deepEqual(blip.committed, ['a', 'b', 'c']);
  assert.equal(q1.dropped, 0);

  const poison = fakeSql(text => (text === 'bad' ? Object.assign(new Error('invalid input syntax'), { code: '22P02' }) : undefined));
  const logs: string[] = [];
  const q2 = new WriteQueue(poison.sql, m => logs.push(m));
  for (const s of ['a', 'bad', 'c']) q2.push(s, []);
  await q2.flush();
  q2.push('d', []);
  await q2.close();
  assert.deepEqual(poison.committed, ['a', 'c', 'd']);
  assert.equal(q2.dropped, 1);
  assert.match(logs.join('\n'), /dropped a write/);
  assert.throws(() => q2.push('e', []), /closed/);
});
