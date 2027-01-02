import type pg from 'pg';
import { loadContext } from './catalogue.js';
import { OWNER_ROLE } from './isolation-fitness.js';

/**
 * Tables that name workers (L-061, `docs/design/named-people-privacy.md`):
 * - `unreadable`: no running process may SELECT a person column;
 * - `owner-only`: rows are visible to the organisation that holds them, by row security;
 * - `grant-guarded`: a GRT table no running role writes, whose grants a trigger refuses to a
 *   developer or consultant that does not hold the worker.
 */
export type NamedPersonProtection = 'unreadable' | 'owner-only' | 'grant-guarded';

export const NAMED_PERSON_TABLES: Readonly<Record<string, NamedPersonProtection>> = {
  'public.attendance_device_worker_map': 'owner-only',
  'public.attendance_event': 'grant-guarded',
  'public.attendance_ingest': 'unreadable',
  'public.attendance_ingest_rejected': 'unreadable',
  'public.person_data_key': 'owner-only',
  'public.person_document': 'owner-only',
  'public.person_record': 'owner-only',
  'public.project_person': 'owner-only',
  'public.worker': 'owner-only',
};

/**
 * Columns the pattern finds that do not name a worker, as `schema.table.column`, with why.
 * Signed-in staff (`users`) are not workers: parties see whom they work with.
 */
export const NAMED_PERSON_EXEMPT: Readonly<Record<string, string>> = {
  'public.users.mobile': "a signed-in user's own contact number, not a worker's record",
  'public.meeting_minute_attendees.person_name':
    'a signed-in user invited to a meeting, never a worker: issued minutes name who attended',
  'public.grt_signature_event.subject_id':
    'the id of the grt_signed_subject row, the record that was signed, not of a person',
  'public.signature_event.subject_id':
    'the id of the signed_subject row (foreign key), the record that was signed, not of a person',
  'public.drawing_pins.subject_id': 'the id of the record pinned on a drawing, not of a person',
  'public.progress_alert.subject_id':
    'the id of the late activity, the milestone or the project (CHECK on subject_type), not of a person',
  'public.position_holder.contact_work_phone':
    "the work number of a named contact on a seat of the organisation chart (seats refuse worker roles), shown as the holder's contact visibility allows",
};

/** A column that names a worker or carries their contact or identity data. */
const PERSON_COLUMN = [
  '^([a-z_]*_)?(worker|person|project_person|person_record|employee|labourer|subject)_(ref|id|name)$',
  '^full_name(_[a-z]{2})?$',
  '^([a-z_]*_)?(mobile|phone)(_(number|no))?$',
  'date_of_birth|birth_date|emirates_id|passport|labour_card',
].join('|');

/** The one holder predicate, as `pg_get_expr` prints it. Anything wider, `OR true` say, differs. */
const HOLDER_PREDICATE =
  "(owner_org_id = (NULLIF(current_setting('app.party_org_id'::text, true), ''::text))::uuid)";

/**
 * The roles running processes log in as. The rule reads the logins from the database, so this
 * list only names the roles the privacy test grants to by mistake; that test compares the two.
 */
export const RUNNING_ROLES = [
  'pm_app',
  'pm_attachment_sweeper',
  'pm_auditor',
  'pm_relay',
  'pm_timer',
] as const;

export interface NamedPersonViolation {
  readonly table: string;
  readonly rule:
    'unregistered' | 'readable' | 'no-owner-policy' | 'no-grant-guard' | 'stale-registration';
  readonly detail: string;
}

interface PersonColumnRow {
  table: string;
  column: string;
  readers: string[];
  owner_policy: boolean;
  grant_guard: boolean;
}

/** The holder policy counts only if it binds every running role that can read the column. */
const PERSON_COLUMNS = `
  select n.nspname || '.' || c.relname as "table", a.attname as "column", reading.readers,
    c.relrowsecurity and exists (
      select 1 from pg_policy p
      where p.polrelid = c.oid and p.polname = 'prv_owner_org' and not p.polpermissive
        and p.polcmd in ('r', '*')
        and pg_get_expr(p.polqual, p.polrelid) = $3
        -- Without a WITH CHECK of its own, a FOR ALL policy checks writes with USING.
        and coalesce(pg_get_expr(p.polwithcheck, p.polrelid), $3) = $3
        and not exists (
          select 1 from unnest(reading.readers) r
          where not (0 = any(p.polroles) or r::regrole = any(p.polroles))
        )
    ) as owner_policy,
    exists (
      select 1 from pg_policy p
      where p.polrelid = c.oid and p.polname = 'grt_record_grant' and not p.polpermissive
    )
    and not exists (
      select 1 from unnest($2::text[]) r
      where has_table_privilege(r, c.oid, 'INSERT, UPDATE, DELETE')
    )
    and exists (
      select 1 from pg_trigger t
      where t.tgrelid = 'public.record_party_grant'::regclass
        and t.tgname = 'record_party_grant_named_person_guard' and t.tgenabled <> 'D'
        and position(quote_literal(c.relname) in pg_get_triggerdef(t.oid)) > 0
    ) as grant_guard
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  cross join lateral (
    select array(
      select r::text from unnest($2::text[]) r
      where has_column_privilege(r, c.oid, a.attnum, 'SELECT')
    ) as readers
  ) reading
  where c.relkind in ('r', 'p', 'v', 'm', 'f')
    and n.nspname not in ('pg_catalog', 'information_schema')
    and a.attname ~ $1
  order by 1, 2
`;

const violation = (
  table: string,
  rule: NamedPersonViolation['rule'],
  detail: string,
): NamedPersonViolation => ({ table, rule, detail });

/** What one person column breaks, given how its table says it is protected. */
function violationsOf(
  { table, column, readers, owner_policy: ownerPolicy, grant_guard: grantGuard }: PersonColumnRow,
  protection: NamedPersonProtection | undefined,
): NamedPersonViolation[] {
  if (protection === undefined) {
    return [violation(table, 'unregistered', `${column} names a person`)];
  }
  if (protection === 'unreadable' && readers.length > 0) {
    return [violation(table, 'readable', `${column}: ${readers.join(', ')}`)];
  }
  if (protection === 'owner-only' && !ownerPolicy) {
    return [violation(table, 'no-owner-policy', `${column} needs prv_owner_org`)];
  }
  if (protection === 'grant-guarded' && !grantGuard) {
    return [violation(table, 'no-grant-guard', `${column} needs the grant guard`)];
  }
  return [];
}

/** Every login of the cluster but the schema owner's, found as the isolation fitness test does. */
export async function runningLogins(db: pg.Pool | pg.PoolClient): Promise<readonly string[]> {
  const context = await loadContext(db as pg.Pool, {
    ownerRole: OWNER_ROLE,
    runtimeRoles: RUNNING_ROLES,
  });
  return context.runtimeRoles;
}

export async function findNamedPersonViolations(
  db: pg.Pool | pg.PoolClient,
  registry: Readonly<Record<string, NamedPersonProtection>> = NAMED_PERSON_TABLES,
  exempt: Readonly<Record<string, string>> = NAMED_PERSON_EXEMPT,
): Promise<NamedPersonViolation[]> {
  const { rows } = await db.query<PersonColumnRow>(PERSON_COLUMNS, [
    PERSON_COLUMN,
    await runningLogins(db),
    HOLDER_PREDICATE,
  ]);
  const columns = new Set(rows.map((row) => `${row.table}.${row.column}`));
  const named = rows.filter((row) => !Object.hasOwn(exempt, `${row.table}.${row.column}`));
  const found = named.flatMap((row) => violationsOf(row, registry[row.table]));
  const present = new Set(named.map((row) => row.table));
  const stale = [
    ...Object.keys(registry)
      .filter((table) => !present.has(table))
      .map((table) => violation(table, 'stale-registration', 'no person column found')),
    ...Object.keys(exempt)
      .filter((column) => !columns.has(column))
      .map((column) => violation(column, 'stale-registration', 'the exempt column is gone')),
  ];
  return [...found, ...stale];
}
