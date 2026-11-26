// Memory Book persistence: its own SQLite file (data/book.db), so a demo reset can never touch customer data.
// JSON documents + the indexed columns we query by. Schema versioned with PRAGMA user_version.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BookLetter, BookMember, BookPhoto, BookProject, BookQuestion, BookSession, BookStory, FunnelEvent, OutboxItem,
} from '../../shared/book';

type Stmt = Database.Statement;
const SCHEMA_VERSION = 1;

class Repo<T extends { id: string; projectId: string }> {
  private cache = new Map<string, Stmt>();
  constructor(protected db: Database.Database, protected table: string, private cols: Record<string, (x: T) => unknown> = {}) {}
  protected stmt(sql: string): Stmt {
    let s = this.cache.get(sql);
    if (!s) { s = this.db.prepare(sql); this.cache.set(sql, s); }
    return s;
  }
  get(id: string): T | undefined {
    const row = this.stmt(`SELECT data FROM ${this.table} WHERE id = ?`).get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as T) : undefined;
  }
  byProject(projectId: string): T[] {
    return (this.stmt(`SELECT data FROM ${this.table} WHERE project_id = ? ORDER BY rowid`).all(projectId) as { data: string }[])
      .map(r => JSON.parse(r.data) as T);
  }
  all(): T[] {
    return (this.stmt(`SELECT data FROM ${this.table} ORDER BY rowid`).all() as { data: string }[]).map(r => JSON.parse(r.data) as T);
  }
  put(obj: T): T {
    const names = Object.keys(this.cols);
    const sql = `INSERT INTO ${this.table}(id, project_id, data${names.map(n => `, ${n}`).join('')}) VALUES(?, ?, ?${names.map(() => ', ?').join('')})
      ON CONFLICT(id) DO UPDATE SET data = excluded.data${names.map(n => `, ${n} = excluded.${n}`).join('')}`;
    this.stmt(sql).run(obj.id, obj.projectId, JSON.stringify(obj), ...names.map(n => this.cols[n](obj) ?? null));
    return obj;
  }
  delete(id: string): void { this.stmt(`DELETE FROM ${this.table} WHERE id = ?`).run(id); }
  deleteProject(projectId: string): void { this.stmt(`DELETE FROM ${this.table} WHERE project_id = ?`).run(projectId); }
}

class MemberRepo extends Repo<BookMember> {
  setToken(memberId: string, tokenHash: string, tokenEnc: string): void {
    this.stmt(`UPDATE members SET token_hash = ?, token_enc = ? WHERE id = ?`).run(tokenHash, tokenEnc, memberId);
  }
  tokenEnc(memberId: string): string | undefined {
    const row = this.stmt(`SELECT token_enc FROM members WHERE id = ?`).get(memberId) as { token_enc: string | null } | undefined;
    return row?.token_enc ?? undefined;
  }
  byTokenHash(hash: string): BookMember | undefined {
    const row = this.stmt(`SELECT data FROM members WHERE token_hash = ?`).get(hash) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as BookMember) : undefined;
  }
}

class ProjectRepo {
  constructor(private db: Database.Database) {}
  get(id: string): BookProject | undefined {
    const row = this.db.prepare('SELECT data FROM projects WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as BookProject) : undefined;
  }
  byCode(code: string): BookProject | undefined {
    const row = this.db.prepare('SELECT data FROM projects WHERE code = ?').get(code) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as BookProject) : undefined;
  }
  byReferral(code: string): BookProject | undefined {
    const row = this.db.prepare('SELECT data FROM projects WHERE referral_code = ?').get(code) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as BookProject) : undefined;
  }
  byOrderId(orderId: string): BookProject | undefined {
    const row = this.db.prepare('SELECT data FROM projects WHERE order_id = ?').get(orderId) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as BookProject) : undefined;
  }
  all(): BookProject[] {
    return (this.db.prepare('SELECT data FROM projects ORDER BY created_at DESC').all() as { data: string }[]).map(r => JSON.parse(r.data) as BookProject);
  }
  inStages(stages: string[]): BookProject[] {
    if (!stages.length) return [];
    return (this.db.prepare(`SELECT data FROM projects WHERE stage IN (${stages.map(() => '?').join(',')}) ORDER BY created_at`).all(...stages) as { data: string }[])
      .map(r => JSON.parse(r.data) as BookProject);
  }
  put(p: BookProject): BookProject {
    this.db.prepare(
      `INSERT INTO projects(id, code, stage, referral_code, order_id, created_at, data) VALUES(?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET stage = excluded.stage, referral_code = excluded.referral_code, order_id = excluded.order_id, data = excluded.data`,
    ).run(p.id, p.code, p.stage, p.referralCode, p.payment.orderId, p.createdAt, JSON.stringify(p));
    return p;
  }
  delete(id: string): void { this.db.prepare('DELETE FROM projects WHERE id = ?').run(id); }
}

export interface EventRow { id: number; projectId?: string; type: FunnelEvent; at: string; anonId?: string; data?: Record<string, unknown> }
class EventRepo {
  constructor(private db: Database.Database) {}
  add(e: Omit<EventRow, 'id'>): void {
    this.db.prepare('INSERT INTO events(project_id, type, at, anon_id, data) VALUES(?, ?, ?, ?, ?)')
      .run(e.projectId ?? null, e.type, e.at, e.anonId ?? null, e.data ? JSON.stringify(e.data) : null);
  }
  all(): EventRow[] {
    return (this.db.prepare('SELECT id, project_id, type, at, anon_id, data FROM events ORDER BY id').all() as {
      id: number; project_id: string | null; type: FunnelEvent; at: string; anon_id: string | null; data: string | null;
    }[]).map(r => ({ id: r.id, projectId: r.project_id ?? undefined, type: r.type, at: r.at, anonId: r.anon_id ?? undefined, data: r.data ? JSON.parse(r.data) : undefined }));
  }
  byProject(projectId: string): EventRow[] { return this.all().filter(e => e.projectId === projectId); }
  has(projectId: string, type: FunnelEvent): boolean {
    return !!this.db.prepare('SELECT 1 FROM events WHERE project_id = ? AND type = ? LIMIT 1').get(projectId, type);
  }
  deleteProject(projectId: string): void { this.db.prepare('DELETE FROM events WHERE project_id = ?').run(projectId); }
}

export interface AuditRow { at: string; actor: string; action: string; data?: Record<string, unknown> }
class AuditRepo {
  constructor(private db: Database.Database) {}
  add(projectId: string, actor: string, action: string, data?: Record<string, unknown>, at = new Date().toISOString()): void {
    this.db.prepare('INSERT INTO audit(project_id, at, actor, action, data) VALUES(?, ?, ?, ?, ?)').run(projectId, at, actor, action, data ? JSON.stringify(data) : null);
  }
  byProject(projectId: string): AuditRow[] {
    return (this.db.prepare('SELECT at, actor, action, data FROM audit WHERE project_id = ? ORDER BY id').all(projectId) as { at: string; actor: string; action: string; data: string | null }[])
      .map(r => ({ at: r.at, actor: r.actor, action: r.action, data: r.data ? JSON.parse(r.data) : undefined }));
  }
  deleteProject(projectId: string): void { this.db.prepare('DELETE FROM audit WHERE project_id = ?').run(projectId); }
}

class OutboxRepo extends Repo<OutboxItem> {
  hasKey(key: string): boolean { return !!this.stmt('SELECT 1 FROM outbox WHERE dedupe_key = ?').get(key); }
  byStatus(status: OutboxItem['status']): OutboxItem[] {
    return (this.stmt('SELECT data FROM outbox WHERE status = ? ORDER BY due_at').all(status) as { data: string }[]).map(r => JSON.parse(r.data) as OutboxItem);
  }
}

export interface Lead { id: string; name: string; contact: string; occasion?: string; occasionDate?: string; message?: string; createdAt: string; anonId?: string }
class LeadRepo {
  constructor(private db: Database.Database) {}
  add(l: Lead): Lead { this.db.prepare('INSERT INTO leads(id, created_at, data) VALUES(?, ?, ?)').run(l.id, l.createdAt, JSON.stringify(l)); return l; }
  all(): Lead[] { return (this.db.prepare('SELECT data FROM leads ORDER BY created_at DESC').all() as { data: string }[]).map(r => JSON.parse(r.data) as Lead); }
}

class KV {
  constructor(private db: Database.Database) {}
  get<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT data FROM kv WHERE key = ?').get(key) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as T) : undefined;
  }
  set<T>(key: string, value: T): void {
    this.db.prepare('INSERT INTO kv(key, data) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data').run(key, JSON.stringify(value));
  }
}

export interface BookDb {
  raw: Database.Database;
  projects: ProjectRepo;
  members: MemberRepo;
  questions: Repo<BookQuestion>;
  photos: Repo<BookPhoto>;
  sessions: Repo<BookSession>;
  stories: Repo<BookStory>;
  letters: Repo<BookLetter>;
  outbox: OutboxRepo;
  events: EventRepo;
  audit: AuditRepo;
  leads: LeadRepo;
  kv: KV;
  tx<T>(fn: () => T): T;
  /** hard-delete everything a project owns (data deletion request) */
  purgeProject(projectId: string): void;
  close(): void;
}

export function openBookDb(dataDir: string, file = 'book.db'): BookDb {
  fs.mkdirSync(dataDir, { recursive: true });
  const raw = new Database(path.join(dataDir, file));
  raw.pragma('journal_mode = WAL');
  raw.pragma('synchronous = NORMAL');
  raw.pragma('foreign_keys = ON');
  const version = raw.pragma('user_version', { simple: true }) as number;
  if (version < 1) {
    raw.exec(`
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, stage TEXT NOT NULL, referral_code TEXT UNIQUE,
        order_id TEXT UNIQUE, created_at TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, role TEXT, token_hash TEXT UNIQUE, token_enc TEXT, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_members_project ON members(project_id);
      CREATE TABLE IF NOT EXISTS questions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, status TEXT, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_questions_project ON questions(project_id);
      CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_photos_project ON photos(project_id);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, status TEXT, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id);
      CREATE TABLE IF NOT EXISTS stories(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_stories_project ON stories(project_id);
      CREATE TABLE IF NOT EXISTS letters(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_letters_project ON letters(project_id);
      CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, status TEXT, due_at TEXT, dedupe_key TEXT UNIQUE, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_outbox_status ON outbox(status, due_at);
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, type TEXT NOT NULL, at TEXT NOT NULL, anon_id TEXT, data TEXT);
      CREATE INDEX IF NOT EXISTS idx_events_type ON events(type, at);
      CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, data TEXT);
      CREATE INDEX IF NOT EXISTS idx_audit_project ON audit(project_id);
      CREATE TABLE IF NOT EXISTS leads(id TEXT PRIMARY KEY, created_at TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, data TEXT NOT NULL);
    `);
    raw.pragma(`user_version = ${SCHEMA_VERSION}`);
  }
  const members = new MemberRepo(raw, 'members', { role: m => m.role });
  const questions = new Repo<BookQuestion>(raw, 'questions', { status: q => q.status });
  const photos = new Repo<BookPhoto>(raw, 'photos');
  const sessions = new Repo<BookSession>(raw, 'sessions', { status: s => s.status });
  const stories = new Repo<BookStory>(raw, 'stories');
  const letters = new Repo<BookLetter>(raw, 'letters');
  const outbox = new OutboxRepo(raw, 'outbox', { status: o => o.status, due_at: o => o.dueAt, dedupe_key: o => o.dedupeKey });
  const events = new EventRepo(raw);
  const audit = new AuditRepo(raw);
  const projects = new ProjectRepo(raw);
  const db: BookDb = {
    raw, projects, members, questions, photos, sessions, stories, letters, outbox, events, audit,
    leads: new LeadRepo(raw), kv: new KV(raw),
    tx: <T>(fn: () => T): T => raw.transaction(fn)(),
    purgeProject(projectId: string) {
      raw.transaction(() => {
        for (const r of [members, questions, photos, sessions, stories, letters, outbox]) r.deleteProject(projectId);
        events.deleteProject(projectId);
        audit.deleteProject(projectId);
        projects.delete(projectId);
      })();
    },
    close() { raw.close(); },
  };
  return db;
}
