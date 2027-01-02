import { PROJECT_STAGES } from '@pm/policy';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from './common.js';
import { currentTenantId } from './current-tenant.js';
import { tenants } from './tenants.js';

/** Absent, or a line that says something. */
const within = (column: AnyPgColumn) =>
  sql`coalesce(length(btrim(${column})), 1) between 1 and 100`;

/** A construction project, hosted by exactly one tenant (ADR-0005). */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    /**
     * Short project code used in record numbers (`WIR-DXB123-0042`, spec 01 §4.3). Nullable
     * for now: projects created before the tenant-onboarding slice have none, and
     * `NumberingService` refuses to number a record of a project without one (no silent
     * default). That slice makes it required (expand now, contract later, Standards §8).
     */
    code: text('code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Where the project is (tender design section 2.1). Read by the policy guard; moved only by a
     * row in `project_stage_transitions`, never by an update of this column.
     */
    stage: text('stage', { enum: PROJECT_STAGES }).notNull().default('appointment'),
    /** What an authority calls the project; null until the host writes it (M04-9a). */
    plotNumber: text('plot_number'),
    area: text('area'),
    permitReference: text('permit_reference'),
    registrationReference: text('registration_reference'),
    referencesVersion: integer('references_version').notNull().default(1),
  },
  (table) => [
    // Target of same-tenant composite foreign keys (tenant_id, project_id): a plain FK to id
    // alone would let a row of tenant A name tenant B's project, because FK checks bypass RLS.
    unique('projects_tenant_id_id_unique').on(table.tenantId, table.id),
    index('projects_tenant_id_idx').on(table.tenantId),
    check('projects_stage_valid', inList(table.stage, PROJECT_STAGES)),
    check('projects_name_not_blank', sql`length(btrim(${table.name})) > 0`),
    check('projects_code_valid', sql`${table.code} is null or ${table.code} ~ '^[A-Z0-9]{2,16}$'`),
    check(
      'projects_references_length',
      sql`${within(table.plotNumber)} and ${within(table.area)} and ${within(table.permitReference)} and ${within(table.registrationReference)}`,
    ),
    // One code per tenant (upper-case, so `dxb1` and `DXB1` are one code). Partial: legacy rows have none.
    uniqueIndex('projects_tenant_code_uq')
      .on(table.tenantId, table.code)
      .where(sql`${table.code} is not null`),
    pgPolicy('tenant_isolation', {
      for: 'all',
      using: sql`${table.tenantId} = ${currentTenantId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId}`,
    }),
  ],
).enableRLS();
