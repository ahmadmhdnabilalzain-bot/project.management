/**
 * Penalties of an authority (authority design §2.6.4, L-061, slice L61-FINE).
 *
 * `authority_penalties` is WSH: every member of the project reads that a penalty exists, and it
 * holds no amount. `authority_penalty_amounts` is GRT: the database shows a row only to the
 * organisations it was granted to, so a consultant cannot read it by any route.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from '../../../platform/database/schema/common.js';
import { currentProjectId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { grtPolicies } from '../../../platform/grants/grt-table.js';
import { authorityInspections } from '../inspections/inspections.schema.js';

export const PENALTY_KINDS = [
  'violation_notice',
  'fine',
  'suspension',
  'stop_work',
  'permit_block',
  'registry_action',
  'other',
] as const;
export const PENALTY_STATUSES = ['notified', 'under_appeal', 'resolved', 'rescinded'] as const;
export const PENALTY_AMOUNT_RECORD_TYPE = 'authority_penalty_amount';

const head = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

const tail = () => ({
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').notNull(),
  rowVersion: integer('row_version').notNull().default(1),
});

export const authorityPenalties = pgTable(
  'authority_penalties',
  {
    ...head(),
    ref: text('ref').notNull(),
    seq: integer('seq').notNull(),
    inspectionId: uuid('inspection_id').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('notified'),
    statusReason: text('status_reason'),
    issuedOn: date('issued_on').notNull(),
    issuedToOrgId: uuid('issued_to_org_id').notNull(),
    responsibleOrgId: uuid('responsible_org_id').notNull(),
    cause: text('cause').notNull(),
    legalBasisText: text('legal_basis_text'),
    effectFrom: date('effect_from'),
    effectTo: date('effect_to'),
    noticeAttachmentId: uuid('notice_attachment_id').notNull(),
    amountRecorded: boolean('amount_recorded').notNull().default(false),
    ...tail(),
  },
  (table) => [
    check('authority_penalties_kind_valid', inList(table.kind, PENALTY_KINDS)),
    check('authority_penalties_status_valid', inList(table.status, PENALTY_STATUSES)),
    check(
      'authority_penalties_period_ordered',
      sql`${table.effectTo} is null or (${table.effectFrom} is not null and ${table.effectTo} >= ${table.effectFrom})`,
    ),
    unique('authority_penalties_tenant_project_id_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
    ),
    unique('authority_penalties_seq_uq').on(table.tenantId, table.projectId, table.seq),
    foreignKey({
      name: 'authority_penalties_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_penalties_inspection_fk',
      columns: [table.tenantId, table.projectId, table.inspectionId],
      foreignColumns: [
        authorityInspections.tenantId,
        authorityInspections.projectId,
        authorityInspections.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_penalties_issued_to_fk',
      columns: [table.tenantId, table.issuedToOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_penalties_responsible_fk',
      columns: [table.tenantId, table.responsibleOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    index('authority_penalties_inspection_idx').on(
      table.tenantId,
      table.projectId,
      table.inspectionId,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();

export const authorityPenaltyAmounts = pgTable(
  'authority_penalty_amounts',
  {
    ...head(),
    penaltyId: uuid('penalty_id').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    receiptNo: text('receipt_no'),
    paidOn: date('paid_on'),
    ...tail(),
  },
  (table) => [
    check('authority_penalty_amounts_positive', sql`${table.amountMinor} > 0`),
    check('authority_penalty_amounts_currency_valid', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    unique('authority_penalty_amounts_tenant_project_id_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
    ),
    unique('authority_penalty_amounts_penalty_uq').on(
      table.tenantId,
      table.projectId,
      table.penaltyId,
    ),
    foreignKey({
      name: 'authority_penalty_amounts_penalty_fk',
      columns: [table.tenantId, table.projectId, table.penaltyId],
      foreignColumns: [
        authorityPenalties.tenantId,
        authorityPenalties.projectId,
        authorityPenalties.id,
      ],
    }).onDelete('restrict'),
    ...grtPolicies(table, PENALTY_AMOUNT_RECORD_TYPE),
  ],
).enableRLS();
