/**
 * The columns, checks and policies that every evidence table is made of, whatever the class of the
 * record it belongs to. `signature-evidence.schema.ts` and `signature-detail.schema.ts` build on it.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  customType,
  foreignKey,
  type PgPolicy,
  pgPolicy,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { projects } from '../../platform/database/schema/projects.js';
import { tenants } from '../../platform/database/schema/tenants.js';
import { APP_ROLE } from '../../platform/grants/grant-roles.js';
import { SEALED_COLUMNS } from './domain/sealed-columns.js';

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** The keys every table here has: its own, its scope and the record it belongs to. */
export const scopeColumns = () => ({
  id: uuid('id').notNull(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
});

export const instant = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
export const isSha256 = (column: AnyPgColumn) => sql`${column} ~ '^[0-9a-f]{64}$'`;

interface ScopeTable {
  readonly id: AnyPgColumn;
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly recordType: AnyPgColumn;
  readonly recordId: AnyPgColumn;
}

/** The stored bytes hash to the stored digest, so neither can change alone. */
export const bytesMatch = (bytes: AnyPgColumn, digest: AnyPgColumn) =>
  sql`encode(sha256(${bytes}), 'hex') = ${digest}`;

const sealedForm = (column: AnyPgColumn, form: 'value' | 'instant') =>
  form === 'instant'
    ? sql`to_jsonb(to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`
    : sql`coalesce(to_jsonb(${column}), 'null'::jsonb)`;

/**
 * One CHECK per readable column, named after it: it says what its sealed field says. A missing key
 * gives SQL null, which `is not distinct from` never equals to a value or to a JSON null.
 */
export const sealedChecks = (name: string, table: Record<string, AnyPgColumn>) =>
  SEALED_COLUMNS.map(({ column, document, path, form }) => {
    const stored = table[column];
    const source = table[document];
    if (stored === undefined || source === undefined) {
      throw new Error(`${name} has no column for the sealed field ${column}`);
    }
    const sealed = sql`convert_from(${source}, 'UTF8')::jsonb #> ${sql.raw(`'{${path.join(',')}}'`)}`;
    return check(
      `${name}_says_${column.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`,
      sql`(${sealed}) is not distinct from ${sealedForm(stored, form)}`,
    );
  });

/** On top of the grant: a company writes a row only in its own name. */
export const ownNameOnInsert = (column: AnyPgColumn) =>
  pgPolicy('signature_own_company_insert', {
    as: 'restrictive',
    for: 'insert',
    to: APP_ROLE,
    withCheck: sql`${column} = ${currentPartyOrgId}`,
  });

/** On top of the grant: a row only its own company reads and changes. */
export const privateTo = (column: AnyPgColumn) =>
  (['select', 'update'] as const).map((command) =>
    pgPolicy(`signature_own_company_${command}`, {
      as: 'restrictive',
      for: command,
      to: APP_ROLE,
      using: sql`${column} = ${currentPartyOrgId}`,
    }),
  );

/**
 * On top of the grant: a company marks only its own signature as replaced, and only by another of
 * its own. That the two are for the same step or role (design 6) is the commit service's check.
 */
export const ownSignaturesOnly = (
  events: string,
  tenant: AnyPgColumn,
  replaced: AnyPgColumn,
  replacement: AnyPgColumn,
) => {
  const isOwn = (event: AnyPgColumn) =>
    sql`exists (select 1 from ${sql.raw(events)} e where e.tenant_id = ${tenant} and e.id = ${event} and e.signer_org_id = ${currentPartyOrgId})`;
  return pgPolicy('signature_own_company_insert', {
    as: 'restrictive',
    for: 'insert',
    to: APP_ROLE,
    withCheck: sql`${isOwn(replaced)} and ${isOwn(replacement)}`,
  });
};

export type RowPolicies = (table: ScopeTable) => PgPolicy[];

/** Only a participant that may still act writes evidence, whoever may read it. */
const callerMayWrite = sql`(select public.grt_caller_may_write())`;

/** The class WSH: the database holds tenant and project, the record's module who reads. */
export const projectPolicies: RowPolicies = (table) => {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  return [
    pgPolicy('tenant_project_scope', {
      as: 'permissive',
      for: 'all',
      to: APP_ROLE,
      using: scope,
      withCheck: scope,
    }),
    pgPolicy('signature_writer_insert', {
      as: 'restrictive',
      for: 'insert',
      to: APP_ROLE,
      withCheck: callerMayWrite,
    }),
    pgPolicy('signature_writer_update', {
      as: 'restrictive',
      for: 'update',
      to: APP_ROLE,
      using: sql`true`,
      withCheck: callerMayWrite,
    }),
  ];
};

export const scopeConstraints = (name: string, table: ScopeTable, rowPolicies: RowPolicies) => [
  primaryKey({ name: `${name}_pk`, columns: [table.tenantId, table.id] }),
  foreignKey({
    name: `${name}_project_fk`,
    columns: [table.tenantId, table.projectId],
    foreignColumns: [projects.tenantId, projects.id],
  }).onDelete('restrict'),
  ...rowPolicies(table),
];
