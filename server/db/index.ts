// SQLite persistence (better-sqlite3, WAL). Simple JSON-document tables + indexed columns where we query.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { Artifact, Contact, Memory, Message, Poll, Room, SessionLog, Trip, User } from '../../shared/types';
import type { Reminder } from '../tools/types';

type Stmt = Database.Statement;

class Doc<T extends { id: string }> {
  private cache = new Map<string, Stmt>();
  constructor(protected db: Database.Database, protected table: string) {}
  protected stmt(sql: string): Stmt {
    let s = this.cache.get(sql);
    if (!s) { s = this.db.prepare(sql); this.cache.set(sql, s); }
    return s;
  }
  get(id: string): T | undefined {
    const row = this.stmt(`SELECT data FROM ${this.table} WHERE id = ?`).get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as T) : undefined;
  }
  all(): T[] {
    return (this.stmt(`SELECT data FROM ${this.table} ORDER BY rowid`).all() as { data: string }[]).map(r => JSON.parse(r.data) as T);
  }
  put(obj: T): T {
    this.stmt(`INSERT INTO ${this.table}(id, data) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`).run(obj.id, JSON.stringify(obj));
    return obj;
  }
  delete(id: string): void { this.stmt(`DELETE FROM ${this.table} WHERE id = ?`).run(id); }
  find(pred: (x: T) => boolean): T | undefined { return this.all().find(pred); }
  filter(pred: (x: T) => boolean): T[] { return this.all().filter(pred); }
}

class MessageRepo {
  constructor(private db: Database.Database) {}
  insert(m: Message): Message {
    this.db.prepare(
      `INSERT INTO messages(id, room_id, created_at, data) VALUES(?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
    ).run(m.id, m.roomId, m.createdAt, JSON.stringify(m));
    return m;
  }
  update(m: Message): Message { return this.insert(m); }
  get(id: string): Message | undefined {
    const row = this.db.prepare('SELECT data FROM messages WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Message) : undefined;
  }
  /** messages strictly older than `before` (oldest first) */
  byRoomBefore(roomId: string, before: string, limit: number): Message[] {
    const rows = this.db.prepare(
      `SELECT data FROM (SELECT data, created_at AS c, rowid AS r FROM messages WHERE room_id = ? AND created_at < ? ORDER BY c DESC, r DESC LIMIT ?)
       ORDER BY c, r`,
    ).all(roomId, before, limit) as { data: string }[];
    return rows.map(r => JSON.parse(r.data) as Message);
  }
  /** raw text search inside the given rooms, newest first (callers must re-check the projected text) */
  search(roomIds: string[], q: string, limit: number): Message[] {
    if (!roomIds.length || !q) return [];
    const rows = this.db.prepare(
      `SELECT data FROM messages WHERE room_id IN (${roomIds.map(() => '?').join(',')})
       AND instr(lower(json_extract(data, '$.text')), lower(?)) > 0 ORDER BY created_at DESC LIMIT ?`,
    ).all(...roomIds, q, limit) as { data: string }[];
    return rows.map(r => JSON.parse(r.data) as Message);
  }
  byRoom(roomId: string, limit = 200): Message[] {
    const rows = this.db.prepare(
      `SELECT data FROM (SELECT data, created_at AS c, rowid AS r FROM messages WHERE room_id = ? ORDER BY c DESC, r DESC LIMIT ?)
       ORDER BY c, r`,
    ).all(roomId, limit) as { data: string }[];
    return rows.map(r => JSON.parse(r.data) as Message);
  }
}

class KV {
  constructor(private db: Database.Database) {}
  get<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT data FROM kv WHERE key = ?').get(key) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as T) : undefined;
  }
  set<T>(key: string, value: T): T {
    this.db.prepare('INSERT INTO kv(key, data) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data').run(key, JSON.stringify(value));
    return value;
  }
  del(key: string): void { this.db.prepare('DELETE FROM kv WHERE key = ?').run(key); }
}

const DOC_TABLES = ['users', 'contacts', 'rooms', 'memories', 'trips', 'artifacts', 'polls', 'sessions', 'reminders'] as const;

export interface Db {
  raw: Database.Database;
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
  wipe(): void;
  close(): void;
}

export function openDb(dataDir: string): Db {
  fs.mkdirSync(dataDir, { recursive: true });
  const raw = new Database(path.join(dataDir, 'tachi.db'));
  raw.pragma('journal_mode = WAL');
  raw.pragma('synchronous = NORMAL');
  for (const t of DOC_TABLES) raw.exec(`CREATE TABLE IF NOT EXISTS ${t}(id TEXT PRIMARY KEY, data TEXT NOT NULL)`);
  raw.exec(`CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, room_id TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL)`);
  raw.exec(`CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id, created_at)`);
  raw.exec(`CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, data TEXT NOT NULL)`);
  // memory brain (server/memory): GBrain-style pages, an append-only timeline, typed links
  raw.exec(`CREATE TABLE IF NOT EXISTS mb_pages(slug TEXT PRIMARY KEY, type TEXT NOT NULL, data TEXT NOT NULL)`);
  raw.exec(`CREATE TABLE IF NOT EXISTS mb_timeline(id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, told_at TEXT NOT NULL, data TEXT NOT NULL)`);
  raw.exec(`CREATE INDEX IF NOT EXISTS idx_mb_timeline_slug ON mb_timeline(slug, id)`);
  raw.exec(`CREATE TABLE IF NOT EXISTS mb_links(id INTEGER PRIMARY KEY AUTOINCREMENT, from_slug TEXT NOT NULL, to_slug TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(from_slug, to_slug, type))`);
  const db: Db = {
    raw,
    users: new Doc<User>(raw, 'users'),
    contacts: new Doc<Contact>(raw, 'contacts'),
    rooms: new Doc<Room>(raw, 'rooms'),
    messages: new MessageRepo(raw),
    memories: new Doc<Memory>(raw, 'memories'),
    trips: new Doc<Trip>(raw, 'trips'),
    artifacts: new Doc<Artifact>(raw, 'artifacts'),
    polls: new Doc<Poll>(raw, 'polls'),
    sessions: new Doc<SessionLog>(raw, 'sessions'),
    reminders: new Doc<Reminder>(raw, 'reminders'),
    kv: new KV(raw),
    wipe() {
      raw.transaction(() => {
        for (const t of DOC_TABLES) raw.exec(`DELETE FROM ${t}`);
        raw.exec('DELETE FROM messages');
        raw.exec('DELETE FROM kv');
        raw.exec('DELETE FROM mb_pages'); raw.exec('DELETE FROM mb_timeline'); raw.exec('DELETE FROM mb_links'); raw.exec(`DELETE FROM sqlite_sequence WHERE name IN ('mb_timeline', 'mb_links')`);
      })();
    },
    close() { raw.close(); },
  };
  return db;
}
