/**
 * Fees paid to an authority for a visit (authority design §2.6.4, AA-8, slice M12-4a).
 *
 * PRV: the paying company owns the row and the database shows it to nobody else, so no other
 * party learns that a fee exists, let alone how much it was.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { authorityInspections } from '../inspections/inspections.schema.js';

export const CHARGE_KINDS = ['inspection_fee', 'reinspection_fee', 'late_request_fee'] as const;

const scope = sql`tenant_id = ${currentTenantId} and project_id = ${currentProjectId}`;
const own = sql`owner_org_id = ${currentPartyOrgId}`;

export const authorityCharges = pgTable(
  'authority_charges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    inspectionId: uuid('inspection_id').notNull(),
    chargeKind: text('charge_kind').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    receiptNo: text('receipt_no'),
    paidOn: date('paid_on'),
    reimbursable: boolean('reimbursable').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    // Every unique index starts with the tenant and the owner (ADR-0005 Amendment 2, section 7).
    uniqueIndex('authority_charges_once_uq').on(
      table.tenantId,
      table.ownerOrgId,
      table.inspectionId,
      table.chargeKind,
    ),
    uniqueIndex('authority_charges_receipt_uq')
      .on(table.tenantId, table.ownerOrgId, table.receiptNo)
      .where(sql`${table.receiptNo} is not null`),
    foreignKey({
      name: 'authority_charges_inspection_fk',
      columns: [table.tenantId, table.projectId, table.inspectionId],
      foreignColumns: [
        authorityInspections.tenantId,
        authorityInspections.projectId,
        authorityInspections.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'authority_charges_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    check('authority_charges_kind_valid', inList(table.chargeKind, CHARGE_KINDS)),
    check('authority_charges_amount_positive', sql`${table.amountMinor} > 0`),
    check('authority_charges_currency', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: own,
      withCheck: own,
    }),
  ],
).enableRLS();
