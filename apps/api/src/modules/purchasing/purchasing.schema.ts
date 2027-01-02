import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { projects } from '../../platform/database/schema/projects.js';
import {
  DEFAULT_CURRENCY,
  ORDER_STATUSES,
  REQUISITION_STATUSES,
  SUPPLIER_STATUSES,
} from './vocabulary.js';

/**
 * Purchasing (design `docs/design/purchasing.md`). Every table is class PRV: the buying company
 * (`owner_org_id`) reads and writes its rows and nobody else does (PU-1). Lines are fixed once
 * their header has left draft; a trigger in the migration holds that.
 */

const pmApp = pgRole('pm_app').existing();

interface Scoped {
  readonly tenantId: unknown;
  readonly projectId: unknown;
  readonly ownerOrgId: unknown;
}

const scopePolicies = (table: Scoped) => {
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

const scopeColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

const record = () => ({
  ...scopeColumns(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by').notNull(),
  updatedBy: uuid('updated_by').notNull(),
  rowVersion: integer('row_version').notNull().default(1),
});

/** Who wrote, sent and decided a record that a second person approves (PU-4). */
const approval = () => ({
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

const quantity = () => numeric('quantity', { precision: 18, scale: 3 }).notNull();

interface Approved extends Scoped {
  readonly approvedBy: unknown;
  readonly authoredBy: unknown;
}

const secondPerson = (name: string, table: Approved) =>
  check(
    `${name}_second_person`,
    sql`${table.approvedBy} is null or not (${table.approvedBy} = any(${table.authoredBy}))`,
  );

export const purchaseSuppliers = pgTable(
  'purchase_supplier',
  {
    ...record(),
    name: text('name').notNull(),
    tradeLicenceNumber: text('trade_licence_number'),
    licenceExpiresOn: date('licence_expires_on'),
    taxNumber: text('tax_number'),
    status: text('status').notNull().default('proposed'),
    /** The approver's limit or condition, shown when an order is raised (R-21). */
    approvalNote: text('approval_note'),
    /** Everyone who ever wrote its details, kept by the database: none of them approves it. */
    /** Set by the database when a suspension begins: that person never lifts it. */
    suspendedBy: uuid('suspended_by'),
    authoredBy: uuid('authored_by')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
  },
  (table) => [
    unique('purchase_supplier_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.id,
    ),
    index('purchase_supplier_list_idx').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: 'purchase_supplier_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    check('purchase_supplier_status_valid', inList(table.status, SUPPLIER_STATUSES)),
    check(
      'purchase_supplier_note_valid',
      sql`length(btrim(${table.approvalNote})) between 1 and 500`,
    ),
    check('purchase_supplier_name_valid', sql`length(btrim(${table.name})) between 1 and 200`),
    ...scopePolicies(table),
  ],
).enableRLS();

export const purchaseRequisitions = pgTable(
  'purchase_requisition',
  {
    ...record(),
    ref: text('ref').notNull(),
    neededBy: date('needed_by').notNull(),
    purpose: text('purpose').notNull(),
    status: text('status').notNull().default('draft'),
    ...approval(),
  },
  (table) => [
    unique('purchase_requisition_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.id,
    ),
    unique('purchase_requisition_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('purchase_requisition_list_idx').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: 'purchase_requisition_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    check('purchase_requisition_status_valid', inList(table.status, REQUISITION_STATUSES)),
    check(
      'purchase_requisition_approver_named',
      sql`${table.status} <> 'approved' or ${table.approvedBy} is not null`,
    ),
    secondPerson('purchase_requisition', table),
    ...scopePolicies(table),
  ],
).enableRLS();

export const purchaseRequisitionLines = pgTable(
  'purchase_requisition_line',
  {
    ...scopeColumns(),
    requisitionId: uuid('requisition_id').notNull(),
    lineNo: integer('line_no').notNull(),
    description: text('description').notNull(),
    unit: text('unit').notNull(),
    quantity: quantity(),
  },
  (table) => [
    unique('purchase_requisition_line_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.id,
    ),
    unique('purchase_requisition_line_no_uq').on(table.tenantId, table.requisitionId, table.lineNo),
    foreignKey({
      name: 'purchase_requisition_line_header_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId, table.requisitionId],
      foreignColumns: [
        purchaseRequisitions.tenantId,
        purchaseRequisitions.projectId,
        purchaseRequisitions.ownerOrgId,
        purchaseRequisitions.id,
      ],
    }),
    check('purchase_requisition_line_quantity_positive', sql`${table.quantity} > 0`),
    ...scopePolicies(table),
  ],
).enableRLS();

export const purchaseOrders = pgTable(
  'purchase_order',
  {
    ...record(),
    ref: text('ref').notNull(),
    supplierId: uuid('supplier_id').notNull(),
    currency: char('currency', { length: 3 }).notNull().default(DEFAULT_CURRENCY),
    paymentTerms: text('payment_terms').notNull(),
    deliveryDate: date('delivery_date').notNull(),
    deliveryPlace: text('delivery_place').notNull(),
    status: text('status').notNull().default('draft'),
    ...approval(),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
  },
  (table) => [
    unique('purchase_order_owner_uq').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.id,
    ),
    unique('purchase_order_ref_uq').on(table.tenantId, table.projectId, table.ref),
    index('purchase_order_list_idx').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: 'purchase_order_supplier_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId, table.supplierId],
      foreignColumns: [
        purchaseSuppliers.tenantId,
        purchaseSuppliers.projectId,
        purchaseSuppliers.ownerOrgId,
        purchaseSuppliers.id,
      ],
    }),
    check('purchase_order_status_valid', inList(table.status, ORDER_STATUSES)),
    check(
      'purchase_order_approver_named',
      sql`${table.status} not in ('approved', 'issued') or ${table.approvedBy} is not null`,
    ),
    secondPerson('purchase_order', table),
    ...scopePolicies(table),
  ],
).enableRLS();

export const purchaseOrderLines = pgTable(
  'purchase_order_line',
  {
    ...scopeColumns(),
    orderId: uuid('order_id').notNull(),
    requisitionLineId: uuid('requisition_line_id').notNull(),
    lineNo: integer('line_no').notNull(),
    quantity: quantity(),
    /** Fils. */
    unitPriceMinor: bigint('unit_price_minor', { mode: 'number' }).notNull(),
    /** Quantity times unit price, half up to the fils, computed by the database (PU-6). */
    amountMinor: bigint('amount_minor', { mode: 'number' })
      .notNull()
      .generatedAlwaysAs(sql`round(quantity * unit_price_minor)::bigint`),
  },
  (table) => [
    unique('purchase_order_line_no_uq').on(table.tenantId, table.orderId, table.lineNo),
    unique('purchase_order_line_once_uq').on(
      table.tenantId,
      table.orderId,
      table.requisitionLineId,
    ),
    index('purchase_order_line_requisition_idx').on(table.tenantId, table.requisitionLineId),
    foreignKey({
      name: 'purchase_order_line_header_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId, table.orderId],
      foreignColumns: [
        purchaseOrders.tenantId,
        purchaseOrders.projectId,
        purchaseOrders.ownerOrgId,
        purchaseOrders.id,
      ],
    }),
    foreignKey({
      name: 'purchase_order_line_requisition_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId, table.requisitionLineId],
      foreignColumns: [
        purchaseRequisitionLines.tenantId,
        purchaseRequisitionLines.projectId,
        purchaseRequisitionLines.ownerOrgId,
        purchaseRequisitionLines.id,
      ],
    }),
    check('purchase_order_line_quantity_positive', sql`${table.quantity} > 0`),
    check(
      'purchase_order_line_price_valid',
      sql`${table.unitPriceMinor} between 0 and 100000000000`,
    ),
    check('purchase_order_line_amount_valid', sql`${table.amountMinor} <= 10000000000000`),
    ...scopePolicies(table),
  ],
).enableRLS();
