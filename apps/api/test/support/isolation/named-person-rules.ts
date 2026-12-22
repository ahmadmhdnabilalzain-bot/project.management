import type pg from 'pg';

/**
 * Tables that name workers (L-061, `docs/design/named-people-privacy.md`):
 * - `unreadable`: no running process may SELECT a person column;
 * - `owner-only`: rows are visible to the organisation that holds them, by row security.
 */
export type NamedPersonProtection = 'unreadable' | 'owner-only';

export const NAMED_PERSON_TABLES: Readonly<Record<string, NamedPersonProtection>> = {
  'public.attendance_ingest': 'unreadable',
};

/** A column that names a worker. Signed-in staff (`users.display_name`) are not workers. */
const PERSON_COLUMN =
  '^((worker|person|project_person|person_record)_(ref|id)|full_name)$|emirates_id|passport|labour_card';

/** The roles running processes log in as; `pm_timer` gets its login with the tick. */
export const RUNNING_ROLES = ['pm_app', 'pm_relay', 'pm_timer'] as const;

export interface NamedPersonViolation {
  readonly table: string;
  readonly rule: 'unregistered' | 'readable' | 'no-owner-policy' | 'stale-registration';
  readonly detail: string;
}

interface PersonColumnRow {
  table: string;
  column: string;
  readers: string[];
  owner_policy: boolean;
}

const PERSON_COLUMNS = `
  select n.nspname || '.' || c.relname as "table", a.attname as "column",
    array(
      select r::text from unnest($2::text[]) r
      where has_column_privilege(r, c.oid, a.attnum, 'SELECT')
    ) as readers,
    c.relrowsecurity and exists (
      select 1 from pg_policy p
      where p.polrelid = c.oid and p.polname = 'prv_owner_org' and not p.polpermissive
        and p.polcmd in ('r', '*')
        and pg_get_expr(p.polqual, p.polrelid) like '%owner_org_id%app.party_org_id%'
    ) as owner_policy
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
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
  { table, column, readers, owner_policy: ownerPolicy }: PersonColumnRow,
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
  return [];
}

export async function findNamedPersonViolations(
  db: pg.Pool | pg.PoolClient,
  registry: Readonly<Record<string, NamedPersonProtection>> = NAMED_PERSON_TABLES,
): Promise<NamedPersonViolation[]> {
  const { rows } = await db.query<PersonColumnRow>(PERSON_COLUMNS, [PERSON_COLUMN, RUNNING_ROLES]);
  const found = rows.flatMap((row) => violationsOf(row, registry[row.table]));
  const present = new Set(rows.map((row) => row.table));
  const stale = Object.keys(registry)
    .filter((table) => !present.has(table))
    .map((table) => violation(table, 'stale-registration', 'no person column found'));
  return [...found, ...stale];
}
