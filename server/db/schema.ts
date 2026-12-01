// Schema of Tachi's single store. Versioned, forward-only migrations; every table is scoped by household_id
// (one senior and their family). Typed columns exist where we filter, sort or join; the full object is `data`.
import type { Sql } from './sql';

/** Document collections of the app (records): table → extra indexed columns. */
export const DOC_TABLES = ['users', 'contacts', 'rooms', 'memories', 'trips', 'artifacts', 'polls', 'sessions', 'reminders'] as const;
export type DocTable = typeof DOC_TABLES[number];

const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
create extension if not exists pg_trgm;

create table households (
  id         text primary key,
  created_at timestamptz not null default now()
);

-- ── records (the app's ledger) ──
create table users     (household_id text not null, id text not null, seq bigint not null, role text, data jsonb not null, primary key (household_id, id));
create table contacts  (household_id text not null, id text not null, seq bigint not null, data jsonb not null, primary key (household_id, id));
create table rooms     (household_id text not null, id text not null, seq bigint not null, type text, data jsonb not null, primary key (household_id, id));
create table memories  (household_id text not null, id text not null, seq bigint not null, owner_id text, status text, visibility text, year int,
                        created_at timestamptz, data jsonb not null, primary key (household_id, id));
create table trips     (household_id text not null, id text not null, seq bigint not null, memory_id text, status text, data jsonb not null, primary key (household_id, id));
create table artifacts (household_id text not null, id text not null, seq bigint not null, room_id text, data jsonb not null, primary key (household_id, id));
create table polls     (household_id text not null, id text not null, seq bigint not null, data jsonb not null, primary key (household_id, id));
create table sessions  (household_id text not null, id text not null, seq bigint not null, data jsonb not null, primary key (household_id, id));
create table reminders (household_id text not null, id text not null, seq bigint not null, data jsonb not null, primary key (household_id, id));
create index memories_owner on memories (household_id, owner_id, status);

create table messages (
  household_id text not null, id text not null, seq bigint not null,
  room_id text not null, created_at timestamptz not null, sender_id text,
  data jsonb not null,
  primary key (household_id, id)
);
create index messages_room on messages (household_id, room_id, created_at, seq);
create index messages_text on messages using gin ((data->>'text') gin_trgm_ops);

create table kv (household_id text not null, key text not null, data jsonb not null, primary key (household_id, key));

-- ── memory brain (GBrain model): pages = compiled truth, evidence = append-only timeline, typed links ──
create table brain_pages (
  household_id text not null, slug text not null, type text not null, title text not null,
  merged_into text, data jsonb not null,
  primary key (household_id, slug)
);
create table brain_evidence (
  household_id text not null, id bigint not null, page_slug text not null,
  told_at timestamptz not null, source_type text not null, source_id text not null,
  claim_key text, claim_value text, life_year int, memory_id text, corrects boolean not null default false,
  data jsonb not null,
  primary key (household_id, id)
);
create index brain_evidence_page   on brain_evidence (household_id, page_slug, id);
create index brain_evidence_memory on brain_evidence (household_id, memory_id);
create index brain_evidence_source on brain_evidence (household_id, source_type, source_id);
create table brain_links (
  household_id text not null, id bigint not null,
  from_slug text not null, to_slug text not null, type text not null, source text,
  data jsonb not null,
  primary key (household_id, from_slug, to_slug, type)
);
create index brain_links_to on brain_links (household_id, to_slug);
`,
  },
  {
    version: 2,
    sql: `
-- ── embeddings (meaning search): one vector per memory / brain page, int8-quantised (768 dims → 768 bytes + scale).
-- Searched in memory over the household's working set (a household holds ~20k vectors in five years), so no vector
-- extension is required; content_hash says when the owner's text changed and the vector must be redone.
create table embeddings (
  household_id text not null, kind text not null, owner_id text not null,
  model text not null, dims int not null, content_hash text not null,
  scale real not null, vec bytea not null, updated_at timestamptz not null default now(),
  primary key (household_id, kind, owner_id)
);
`,
  },
];

export const SCHEMA_VERSION = MIGRATIONS.at(-1)!.version;

/** Apply pending migrations (each in its own transaction). Safe to call on every boot. */
export async function migrate(sql: Sql): Promise<number> {
  await sql.exec('create table if not exists schema_version (version int primary key, applied_at timestamptz not null default now())');
  const rows = await sql.query<{ v: number | null }>('select max(version) as v from schema_version');
  const current = Number(rows[0]?.v ?? 0);
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    await sql.transaction(async tx => {
      for (const stmt of splitStatements(m.sql)) await tx.query(stmt);
      await tx.query('insert into schema_version (version) values ($1)', [m.version]);
    });
  }
  return SCHEMA_VERSION;
}

/** Statements separated by ';' at line ends (the migrations contain no functions or quoted semicolons). */
function splitStatements(sql: string): string[] {
  return sql.split(/;\s*(?:\n|$)/).map(s => s.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
}
