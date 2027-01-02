/**
 * Payment certificates of a main contract (`docs/design/commercial.md`, C-7). Both tables are PRV,
 * owned by the contractor that raises the certificate: every figure on them is derived from its
 * claim, which the client and the consultants never see (L-062). No other company reads a row,
 * whatever its role.
 */
import { CERTIFICATE_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { boqBill } from '../../boq/persistence/schema.js';
import { contract } from '../../contracts/persistence/schema.js';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';

const scope = sql`tenant_id = ${currentTenantId} and project_id = ${currentProjectId}`;
const own = sql`owner_org_id = ${currentPartyOrgId}`;

const ownerOnly = () => [
  pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
  pgPolicy('prv_owner_org', {
    as: 'restrictive',
    for: 'all',
    to: 'pm_app',
    using: own,
    withCheck: own,
  }),
];

const minor = (name: string) =>
  bigint(name, { mode: 'bigint' })
    .notNull()
    .default(sql`0`);

export const paymentCertificate = pgTable(
  'payment_certificate',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    billId: uuid('bill_id').notNull(),
    certificateNo: integer('certificate_no').notNull(),
    periodEnd: date('period_end').notNull(),
    status: text('status').notNull().default('draft'),
    currency: text('currency').notNull(),
    approvedVariationsMinor: minor('approved_variations_minor'),
    variationsValuedMinor: minor('variations_valued_minor'),
    materialsInvoicesMinor: minor('materials_invoices_minor'),
    materialsRateBp: integer('materials_rate_bp').notNull().default(0),
    otherAdditionsMinor: minor('other_additions_minor'),
    advancePaidMinor: minor('advance_paid_minor'),
    backChargesMinor: minor('back_charges_minor'),
    otherDeductionsMinor: minor('other_deductions_minor'),
    contractSumMinor: minor('contract_sum_minor'),
    retentionBp: integer('retention_bp'),
    retentionCapBp: integer('retention_cap_bp'),
    adjustedSumMinor: minor('adjusted_sum_minor'),
    measuredMinor: minor('measured_minor'),
    materialsMinor: minor('materials_minor'),
    grossMinor: minor('gross_minor'),
    retentionMinor: minor('retention_minor'),
    advanceRecoveredMinor: minor('advance_recovered_minor'),
    netValuationMinor: minor('net_valuation_minor'),
    previouslyCertifiedMinor: minor('previously_certified_minor'),
    netThisPeriodMinor: minor('net_this_period_minor'),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    issuedBy: uuid('issued_by'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
  },
  (table) => [
    unique('payment_certificate_no_uq').on(
      table.tenantId,
      table.ownerOrgId,
      table.contractId,
      table.certificateNo,
    ),
    unique('payment_certificate_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
      table.ownerOrgId,
    ),
    uniqueIndex('payment_certificate_one_draft_uq')
      .on(table.tenantId, table.ownerOrgId, table.contractId)
      .where(sql`${table.status} = 'draft'`),
    index('payment_certificate_list_idx').on(table.tenantId, table.projectId, table.createdAt),
    foreignKey({
      name: 'payment_certificate_contract_fk',
      columns: [table.tenantId, table.projectId, table.contractId],
      foreignColumns: [contract.tenantId, contract.projectId, contract.id],
    }).onDelete('restrict'),
    // The owner is tied to the bill's, so a company certifies only from a bill of its own.
    foreignKey({
      name: 'payment_certificate_bill_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.ownerOrgId],
      foreignColumns: [boqBill.tenantId, boqBill.projectId, boqBill.id, boqBill.ownerOrgId],
    }).onDelete('restrict'),
    check('payment_certificate_status_valid', inList(table.status, CERTIFICATE_STATUSES)),
    check(
      'payment_certificate_issue_recorded',
      sql`(${table.status} = 'issued') = (${table.issuedAt} is not null) and (${table.issuedAt} is null) = (${table.issuedBy} is null)`,
    ),
    check('payment_certificate_no_positive', sql`${table.certificateNo} >= 1`),
    check('payment_certificate_currency', sql`${table.currency} = 'AED'`),
    ...ownerOnly(),
  ],
).enableRLS();

export const paymentCertificateLine = pgTable(
  'payment_certificate_line',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    certificateId: uuid('certificate_id').notNull(),
    itemId: uuid('item_id').notNull(),
    /** The same item across revisions of the bill: progress is carried by it. */
    lineageId: uuid('lineage_id').notNull(),
    sortNo: integer('sort_no').notNull(),
    itemNo: text('item_no').notNull(),
    descriptionEn: text('description_en').notNull(),
    descriptionAr: text('description_ar').notNull(),
    unit: text('unit').notNull(),
    quantity: numeric('quantity', { precision: 18, scale: 4 }).notNull(),
    measured: boolean('measured').notNull(),
    priceMinor: bigint('price_minor', { mode: 'bigint' }),
    doneQuantity: numeric('done_quantity', { precision: 18, scale: 4 }),
    completeBp: integer('complete_bp'),
    valueMinor: minor('value_minor'),
  },
  (table) => [
    unique('payment_certificate_line_item_uq').on(
      table.tenantId,
      table.certificateId,
      table.itemId,
    ),
    foreignKey({
      name: 'payment_certificate_line_certificate_fk',
      columns: [table.tenantId, table.projectId, table.certificateId, table.ownerOrgId],
      foreignColumns: ownerKey(),
    }).onDelete('restrict'),
    check(
      'payment_certificate_line_progress_of_its_kind',
      sql`case when ${table.measured} then ${table.completeBp} is null else ${table.doneQuantity} is null end`,
    ),
    check('payment_certificate_line_quantity_range', sql`${table.doneQuantity} >= 0`),
    check('payment_certificate_line_share_range', sql`${table.completeBp} between 0 and 10000`),
    ...ownerOnly(),
  ],
).enableRLS();

function ownerKey(): [AnyPgColumn, AnyPgColumn, AnyPgColumn, AnyPgColumn] {
  return [
    paymentCertificate.tenantId,
    paymentCertificate.projectId,
    paymentCertificate.id,
    paymentCertificate.ownerOrgId,
  ];
}
