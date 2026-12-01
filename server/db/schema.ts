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
  {
    version: 3,
    sql: `
-- ── privacy by structure (ARCHITECTURE §6) ──
-- every piece of evidence, link and vector says who may see it:
--   senior_only   her conversation with Tachi (and Tachi's own tidy-up)
--   memory:<id>   visible to the family only while that memory is shared
--   household     family facts (who is whose daughter), her profile
alter table brain_evidence add column scope text;
update brain_evidence set scope = case when memory_id is not null then 'memory:' || memory_id when source_type in ('seed', 'family') then 'household' else 'senior_only' end;
alter table brain_evidence alter column scope set not null;
create index brain_evidence_scope on brain_evidence (household_id, scope);
alter table brain_links add column scope text;
update brain_links l set scope = case when l.source like 'chat:%' then 'senior_only' when exists (select 1 from memories m where m.household_id = l.household_id and m.id = l.source) then 'memory:' || l.source else 'household' end;
alter table brain_links alter column scope set not null;
alter table embeddings add column scope text;
update embeddings set scope = case when kind = 'memory' then 'memory:' || owner_id else 'senior_only' end;
alter table embeddings alter column scope set not null;

-- who deleted or forgot what, when: ids and counts only, never content
create table audit_log (
  household_id text not null, id bigint generated always as identity, at timestamptz not null default now(),
  actor text not null, action text not null, target text not null, counts jsonb not null default '{}',
  primary key (household_id, id)
);

-- one household per database session: rows of any other household do not exist for this process (RLS, forced on owners too)
alter table households enable row level security;
alter table households force row level security;
create policy household_only on households using (id = current_setting('tachi.household', true)) with check (id = current_setting('tachi.household', true));
${['users', 'contacts', 'rooms', 'memories', 'trips', 'artifacts', 'polls', 'sessions', 'reminders', 'messages', 'kv', 'brain_pages', 'brain_evidence', 'brain_links', 'embeddings', 'audit_log']
  .map(t => `alter table ${t} enable row level security;
alter table ${t} force row level security;
create policy household_only on ${t} using (household_id = current_setting('tachi.household', true)) with check (household_id = current_setting('tachi.household', true));`).join('\n')}

-- what the family may read: projections only (security barrier views; the family role has no right on any table)
create view family_memories with (security_barrier) as
  select m.id, m.data from memories m
  where m.household_id = current_setting('tachi.household', true) and m.status = 'saved' and m.visibility = 'family'
    and exists (select 1 from kv k where k.household_id = m.household_id and k.key = 'privacy' and k.data->>'memory' = 'family');
create view family_evidence with (security_barrier) as
  select e.id, e.page_slug, e.data from brain_evidence e
  where e.household_id = current_setting('tachi.household', true)
    and (e.scope = 'household' or (e.scope like 'memory:%' and substr(e.scope, 8) in (select id from family_memories)));
create view family_pages with (security_barrier) as
  with recursive vis(slug) as (
    select page_slug from family_evidence
    union select p.slug from brain_pages p where p.household_id = current_setting('tachi.household', true) and (p.type = 'self' or p.data->>'memoryId' in (select id from family_memories))
    union select p.merged_into from brain_pages p join vis v on p.slug = v.slug where p.household_id = current_setting('tachi.household', true) and p.merged_into is not null
  )
  select p.slug, p.type, p.title, p.merged_into, p.data->>'memoryId' as memory_id, p.data->'narrativeKin' as narrative,
         p.data->>'createdAt' as created_at, p.data->>'updatedAt' as updated_at
  from brain_pages p where p.household_id = current_setting('tachi.household', true) and p.slug in (select slug from vis);
create view family_links with (security_barrier) as
  select l.id, l.data from brain_links l
  where l.household_id = current_setting('tachi.household', true)
    and (l.scope = 'household' or (l.scope like 'memory:%' and substr(l.scope, 8) in (select id from family_memories)))
    and l.from_slug in (select slug from family_pages) and l.to_slug in (select slug from family_pages);
`,
  },
];

/** Tables a household's rows live in (every one carries household_id and is under RLS). */
export const HOUSEHOLD_TABLES = ['users', 'contacts', 'rooms', 'memories', 'trips', 'artifacts', 'polls', 'sessions', 'reminders', 'messages', 'kv', 'brain_pages', 'brain_evidence', 'brain_links', 'embeddings', 'audit_log'] as const;
export const FAMILY_VIEWS = ['family_memories', 'family_evidence', 'family_pages', 'family_links'] as const;

/**
 * Database roles (every boot, idempotent; best effort where the user may not create roles):
 *   tachi_app     what the server runs as: every table, but only its household's rows (RLS)
 *   tachi_family  what family-facing reads run as: the family_* views only, no table at all
 * Returns whether the roles exist and this session may switch to them.
 */
export async function secure(sql: Sql): Promise<{ roles: boolean }> {
  const tryExec = async (text: string) => { try { await sql.exec(text); return true; } catch { return false; } };
  await tryExec(`do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'tachi_app') then create role tachi_app nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'tachi_family') then create role tachi_family nologin; end if;
  end $$`);
  const have = await sql.query<{ n: number }>("select count(*)::int as n from pg_roles where rolname in ('tachi_app', 'tachi_family')");
  if (Number(have[0]?.n) < 2) return { roles: false };
  let ok = await tryExec('grant usage on schema public to tachi_app, tachi_family');
  ok = (await tryExec(`grant select, insert, update, delete on households, ${HOUSEHOLD_TABLES.join(', ')} to tachi_app`)) && ok;
  ok = (await tryExec('grant usage, select on all sequences in schema public to tachi_app')) && ok;
  ok = (await tryExec(`grant select on ${FAMILY_VIEWS.join(', ')} to tachi_family`)) && ok;
  await tryExec(`revoke all on households, ${HOUSEHOLD_TABLES.join(', ')} from tachi_family`);
  await tryExec('grant tachi_app, tachi_family to current_user'); // a superuser needs no membership; others do
  return { roles: ok };
}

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

/** Statements separated by ';' at line ends, never inside a $$ … $$ body. */
function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let cur = '';
  let dollar = false;
  for (const line of sql.split('\n')) {
    if (!dollar && /^\s*--/.test(line)) continue;
    cur += `${line}\n`;
    if ((line.match(/\$\$/g) ?? []).length % 2 === 1) dollar = !dollar;
    if (!dollar && /;\s*$/.test(line)) { out.push(cur.trim().replace(/;$/, '')); cur = ''; }
  }
  if (cur.trim()) out.push(cur.trim().replace(/;$/, ''));
  return out.filter(Boolean);
}
