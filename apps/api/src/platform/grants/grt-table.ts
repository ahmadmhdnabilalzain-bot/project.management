import { type SQL, sql } from 'drizzle-orm';
import { type AnyPgColumn, type PgPolicy, pgPolicy } from 'drizzle-orm/pg-core';
import { currentPartyOrgId, currentProjectId } from '../database/schema/current-scope.js';
import { currentTenantId } from '../database/schema/current-tenant.js';
import {
  APP_ROLE,
  COPY_HIDDEN_STEP_KEYS,
  COPY_READS_ONLY_POLICY_NAMES,
  GRANT_DEFINER_ROLE,
  GRT_POLICY_NAMES,
  GRT_RECORD_TYPE_PATTERN,
  GRT_WRITE_POLICY_NAMES,
} from './grant-roles.js';
import { recordPartyGrant } from './record-party-grant.schema.js';

/** The columns every GRT table has and the policies read. */
export interface GrtTableColumns {
  readonly id: AnyPgColumn;
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

/** A record type is a constant of the module; a malformed one is a programming error. */
function assertRecordType(recordType: string): void {
  if (!GRT_RECORD_TYPE_PATTERN.test(recordType)) {
    throw new RangeError(
      `"${recordType}" is not a valid GRT record type: lowercase snake_case, at most 63 characters.`,
    );
  }
}

/**
 * The restrictive USING predicate of a GRT table (ADR-0005 Amendment 2 section 4): the row is in
 * the transaction's tenant and project, and the calling organisation holds a grant on this record.
 * It uses only plain equality on columns, which is leakproof, and the semi-join is served by the
 * index `record_party_grant_org_idx`. With no party bound `app.party_org_id` is NULL and no grant
 * matches, so it fails closed.
 */
export function grtRestrictiveUsing(table: GrtTableColumns, recordType: string): SQL {
  assertRecordType(recordType);
  return sql`${table.tenantId} = ${currentTenantId}
    and ${table.projectId} = ${currentProjectId}
    and exists (
      select 1 from ${recordPartyGrant}
      where ${recordPartyGrant.tenantId} = ${table.tenantId}
        and ${recordPartyGrant.projectId} = ${table.projectId}
        and ${recordPartyGrant.recordType} = ${sql.raw(`'${recordType}'`)}
        and ${recordPartyGrant.recordId} = ${table.id}
        and ${recordPartyGrant.orgId} = ${currentPartyOrgId}
    )`;
}

/** Evaluated once per statement, because the sub-select reads no column of the row. */
const callerMayWrite = sql`(select public.grt_caller_may_write())`;

/**
 * Only an `active` participant with a login, or a system writer, writes GRT rows; a suspended party
 * keeps reading. UPDATE lets the row be found (`USING true`, so `SELECT ... FOR UPDATE` still works)
 * and refuses the new row, so the refusal is an error and never a silent "0 rows".
 */
export function grtWritePolicies(): PgPolicy[] {
  const policy = { as: 'restrictive', to: APP_ROLE } as const;
  return [
    pgPolicy(GRT_WRITE_POLICY_NAMES.insert, {
      ...policy,
      for: 'insert',
      withCheck: callerMayWrite,
    }),
    pgPolicy(GRT_WRITE_POLICY_NAMES.update, {
      ...policy,
      for: 'update',
      using: sql`true`,
      withCheck: callerMayWrite,
    }),
    pgPolicy(GRT_WRITE_POLICY_NAMES.delete, { ...policy, for: 'delete', using: callerMayWrite }),
  ];
}

/** The record a row belongs to: its type (a literal or a column) and its id column. */
export interface GrantedRecord {
  readonly type: string | AnyPgColumn;
  readonly id: AnyPgColumn;
}

function holdsNoCopy(table: Omit<GrtTableColumns, 'id'>, record: GrantedRecord): SQL {
  if (typeof record.type === 'string') assertRecordType(record.type);
  const type = typeof record.type === 'string' ? sql.raw(`'${record.type}'`) : record.type;
  return sql`not exists (
    select 1 from ${recordPartyGrant}
    where ${recordPartyGrant.tenantId} = ${table.tenantId}
      and ${recordPartyGrant.projectId} = ${table.projectId}
      and ${recordPartyGrant.recordType} = ${type}
      and ${recordPartyGrant.recordId} = ${record.id}
      and ${recordPartyGrant.orgId} = ${currentPartyOrgId}
      and ${recordPartyGrant.grantRole} = 'copy'
  )`;
}

/**
 * A company whose grant on the record is `copy` reads the row and writes nothing: insert, update
 * and delete. A company holds one grant on a record, so the other three roles pass. `onInsert` names
 * the record to test for a new row, where the row's own record has no grant yet (a revision is
 * tested on its submittal). UPDATE lets the row be found and refuses the new row, as
 * `grtWritePolicies` does.
 */
export function grtCopyReadsOnlyPolicies(
  table: Omit<GrtTableColumns, 'id'>,
  record: GrantedRecord,
  onInsert: GrantedRecord = record,
): PgPolicy[] {
  const policy = { as: 'restrictive', to: APP_ROLE } as const;
  const writes = holdsNoCopy(table, record);
  return [
    pgPolicy(COPY_READS_ONLY_POLICY_NAMES.insert, {
      ...policy,
      for: 'insert',
      withCheck: holdsNoCopy(table, onInsert),
    }),
    pgPolicy(COPY_READS_ONLY_POLICY_NAMES.update, {
      ...policy,
      for: 'update',
      using: sql`true`,
      withCheck: writes,
    }),
    pgPolicy(COPY_READS_ONLY_POLICY_NAMES.delete, { ...policy, for: 'delete', using: writes }),
  ];
}

/**
 * A company whose grant on the record is `copy` does not read the decision of a step in
 * `COPY_HIDDEN_STEP_KEYS`, comment included. Every other company reads as before.
 */
export function grtInternalDecisionPolicy(
  table: Omit<GrtTableColumns, 'id'> & { readonly stepKey: AnyPgColumn },
  record: GrantedRecord,
): PgPolicy {
  const hidden = sql.raw(COPY_HIDDEN_STEP_KEYS.map((key) => `'${key}'`).join(', '));
  return pgPolicy('internal_decision_read', {
    as: 'restrictive',
    for: 'select',
    to: APP_ROLE,
    using: sql`not (${table.stepKey} in (${hidden}) and not ${holdsNoCopy(table, record)})`,
  });
}

/** `grt_definer_scope`: lets the grant functions read a row by tenant and project only. */
export function grtDefinerPolicy(table: Omit<GrtTableColumns, 'id'>): PgPolicy {
  return pgPolicy(GRT_POLICY_NAMES.definer, {
    as: 'permissive',
    for: 'select',
    to: GRANT_DEFINER_ROLE,
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
  });
}

/** The columns a part of a GRT record has: its own keys and the id of the record it belongs to. */
export interface GrtChildColumns extends GrtTableColumns {
  readonly parentId: AnyPgColumn;
}

/**
 * The policies of a table whose rows are parts of one GRT record (design 02 D-2): visible and
 * writable to the organisations holding a grant on the parent, with no grant of its own. Insert
 * the parent and its originator grant before the first part.
 *
 *     pgTable('lines', {...}, (t) => [
 *       ...grtChildPolicies({ ...t, parentId: t.noteId }, 'note'),
 *     ]).enableRLS()
 *
 * The migration adds a foreign key (tenant_id, project_id, parent) to the parent's
 * (tenant_id, project_id, id) and declares the table (`grtChildDeclarationSql`).
 */
export function grtChildPolicies(table: GrtChildColumns, parentType: string): PgPolicy[] {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const granted = grtRestrictiveUsing({ ...table, id: table.parentId }, parentType);
  return [
    pgPolicy(GRT_POLICY_NAMES.scope, {
      as: 'permissive',
      for: 'all',
      to: APP_ROLE,
      using: scope,
      withCheck: scope,
    }),
    pgPolicy(GRT_POLICY_NAMES.restrictive, {
      as: 'restrictive',
      for: 'all',
      to: APP_ROLE,
      using: granted,
      withCheck: granted,
    }),
    ...grtWritePolicies(),
  ];
}

/** A table or column name that goes into migration SQL. */
function assertIdentifier(name: string): void {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) {
    throw new RangeError(`"${name}" is not a valid identifier.`);
  }
}

/** The migration statements that finish a part table of the record type `parentType`. */
export function grtChildDeclarationSql(
  tableName: string,
  parentType: string,
  parentColumn: string,
): string {
  assertRecordType(parentType);
  assertIdentifier(tableName);
  assertIdentifier(parentColumn);
  return [
    `ALTER TABLE "${tableName}" FORCE ROW LEVEL SECURITY;`,
    `SELECT public.grt_declare_child_table('${tableName}'::regclass, '${parentType}', '${parentColumn}');`,
  ].join('\n--> statement-breakpoint\n');
}

/**
 * The migration statement saying that records of `recordType` are parts of a `parentType` record
 * (a revision of a submittal). Both are declared first. The approval of the parent may then show
 * the part to the company of an open step.
 */
export function grtRecordParentSql(
  recordType: string,
  parentType: string,
  parentColumn: string,
): string {
  assertRecordType(recordType);
  assertRecordType(parentType);
  assertIdentifier(parentColumn);
  return `SELECT public.grt_declare_record_parent('${recordType}', '${parentType}', '${parentColumn}');`;
}

/**
 * The policies every GRT record table carries, so no module writes GRT policy SQL by hand:
 *
 * 1. `tenant_project_scope`, PERMISSIVE TO pm_app: the tenant and the project (the one permissive
 *    policy of every project-scoped class);
 * 2. `grt_record_grant`, RESTRICTIVE FOR ALL TO pm_app: the grant check above. `WITH CHECK` tests
 *    tenant and project only, because the originator grant does not exist when the row is
 *    inserted. The deferred trigger that `grt_declare_table` installs closes that gap at commit;
 * 3. `grt_definer_scope`, PERMISSIVE FOR SELECT TO pm_grant_definer: lets the grant functions
 *    check that a record exists, by tenant and project only and with no grant check;
 * 4. the three write policies of `grtWritePolicies`.
 *
 * Spread the result into the table's extra config and enable row-level security:
 *
 *     pgTable('submittals', {...}, (t) => [...grtPolicies(t, 'submittal')]).enableRLS()
 *
 * The migration then forces row-level security and declares the table (`grtDeclarationSql`).
 */
export function grtPolicies(table: GrtTableColumns, recordType: string): PgPolicy[] {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  return [
    pgPolicy(GRT_POLICY_NAMES.scope, {
      as: 'permissive',
      for: 'all',
      to: APP_ROLE,
      using: scope,
      withCheck: scope,
    }),
    pgPolicy(GRT_POLICY_NAMES.restrictive, {
      as: 'restrictive',
      for: 'all',
      to: APP_ROLE,
      using: grtRestrictiveUsing(table, recordType),
      withCheck: scope,
    }),
    grtDefinerPolicy(table),
    ...grtWritePolicies(),
  ];
}

/**
 * The migration statements that finish a GRT table, to paste after the generated `CREATE TABLE`
 * and `CREATE POLICY` statements. `grt_declare_table` verifies the table has the shape the grant
 * functions rely on (and fails the migration if not), gives the definer role its column-level
 * read, and installs the deferred originator trigger that registers the record type.
 */
export function grtDeclarationSql(tableName: string, recordType: string): string {
  assertRecordType(recordType);
  assertIdentifier(tableName);
  return [
    `ALTER TABLE "${tableName}" FORCE ROW LEVEL SECURITY;`,
    `SELECT public.grt_declare_table('${tableName}'::regclass, '${recordType}');`,
  ].join('\n--> statement-breakpoint\n');
}

/** The columns of a row that belongs to a record of any type and names it itself. */
export interface GrtSatelliteColumns {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly recordType: AnyPgColumn;
  readonly recordId: AnyPgColumn;
}

/**
 * The policies of a GRT satellite table: each row names the record it belongs to, of whatever
 * type, and is visible and writable to the organisations holding a grant on that record. A table
 * using them is listed in `GRT_SATELLITE_TABLES` of the fitness tests.
 */
export function grtSatellitePolicies(table: GrtSatelliteColumns): PgPolicy[] {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const granted = sql`exists (select 1 from record_party_grant g where g.tenant_id = ${table.tenantId} and g.record_type = ${table.recordType} and g.record_id = ${table.recordId} and g.org_id = ${currentPartyOrgId})`;
  return [
    pgPolicy(GRT_POLICY_NAMES.scope, {
      as: 'permissive',
      for: 'all',
      to: APP_ROLE,
      using: scope,
      withCheck: scope,
    }),
    pgPolicy(GRT_POLICY_NAMES.restrictive, {
      as: 'restrictive',
      for: 'all',
      to: APP_ROLE,
      using: granted,
      withCheck: granted,
    }),
    ...grtWritePolicies(),
  ];
}
