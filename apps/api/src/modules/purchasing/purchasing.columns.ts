/** Columns, row security and the second-person check that every purchasing table shares. */
import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  numeric,
  pgPolicy,
  pgRole,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn } from '../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';

const pmApp = pgRole('pm_app').existing();

interface Scoped {
  readonly tenantId: unknown;
  readonly projectId: unknown;
  readonly ownerOrgId: unknown;
}

export const scopePolicies = (table: Scoped) => {
  const inProject = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const ownRows = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
  return [
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: pmApp,
      using: inProject,
      withCheck: inProject,
    }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: pmApp,
      using: ownRows,
      withCheck: ownRows,
    }),
  ];
};

export const scopeColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

export const record = () => ({
  ...scopeColumns(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by').notNull(),
  updatedBy: uuid('updated_by').notNull(),
  rowVersion: integer('row_version').notNull().default(1),
});

/** Who wrote, sent and decided a record that a second person approves (PU-4). */
export const approval = () => ({
  preparedBy: uuid('prepared_by').notNull(),
  /**
   * Everyone who ever wrote or sent the record, kept by the database and never by the application:
   * none of them approves it (PU-4).
   */
  authoredBy: uuid('authored_by')
    .array()
    .notNull()
    .default(sql`'{}'::uuid[]`),
  submittedBy: uuid('submitted_by'),
  approvedBy: uuid('approved_by'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  /** Why it was sent back or cancelled. */
  decisionNote: text('decision_note'),
});

export const quantity = () => numeric('quantity', { precision: 18, scale: 3 }).notNull();

interface Approved extends Scoped {
  readonly approvedBy: unknown;
  readonly authoredBy: unknown;
}

export const secondPerson = (name: string, table: Approved) =>
  check(
    `${name}_second_person`,
    sql`${table.approvedBy} is null or not (${table.approvedBy} = any(${table.authoredBy}))`,
  );
