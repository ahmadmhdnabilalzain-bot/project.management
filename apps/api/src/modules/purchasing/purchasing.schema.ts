import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from '../../platform/database/schema/common.js';
import { projects } from '../../platform/database/schema/projects.js';
import {
  CLOSED_HOW,
  DEFAULT_CURRENCY,
  ORDER_STATUSES,
  REQUISITION_STATUSES,
  SUPPLIER_STATUSES,
} from './vocabulary.js';
import {
  approval,
  quantity,
  record,
  scopeColumns,
  scopePolicies,
  secondPerson,
} from './purchasing.columns.js';

/**
 * Purchasing (design `docs/design/purchasing.md`). Every table is class PRV: the buying company
 * (`owner_org_id`) reads and writes its rows and nobody else does (PU-1). Lines are fixed once
 * their header has left draft; a trigger in the migration holds that.
 */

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
    closedHow: text('closed_how'),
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
      sql`${table.status} not in ('approved', 'closed') or ${table.approvedBy} is not null`,
    ),
    check(
      'purchase_requisition_closed_how',
      sql`(${table.status} = 'closed') = (${table.closedHow} is not null) and (${table.closedHow} is null or ${inList(table.closedHow, CLOSED_HOW)})`,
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
      sql`${table.status} not in ('approved', 'issued', 'closed') or ${table.approvedBy} is not null`,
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
    /** The material submittal this line is bought against (document control, no cross-module key). */
    submittalId: uuid('submittal_id'),
    /** PU-9: only the order's approver switches this off, and says why. */
    needsMaterialApproval: boolean('needs_material_approval').notNull().default(true),
    waivedBy: uuid('waived_by'),
    waivedAt: timestamp('waived_at', { withTimezone: true }),
    waiverReason: text('waiver_reason'),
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
    check(
      'purchase_order_line_waiver_complete',
      sql`num_nonnulls(${table.waivedBy}, ${table.waivedAt}, ${table.waiverReason})
        = case when ${table.needsMaterialApproval} then 0 else 3 end`,
    ),
    check('purchase_order_line_waiver_reason', sql`btrim(${table.waiverReason}) <> ''`),
    check('purchase_order_line_amount_valid', sql`${table.amountMinor} <= 10000000000000`),
    ...scopePolicies(table),
  ],
).enableRLS();

/**
 * Every waiver ever given, kept after a return to draft takes it off its line (PU-9). The database
 * writes it when a line takes a waiver; the application role can change and delete nothing. No key
 * to the line: a draft replaces its lines.
 */
export const purchaseOrderWaivers = pgTable(
  'purchase_order_waiver',
  {
    ...scopeColumns(),
    orderId: uuid('order_id').notNull(),
    requisitionLineId: uuid('requisition_line_id').notNull(),
    lineNo: integer('line_no').notNull(),
    waivedBy: uuid('waived_by').notNull(),
    waivedAt: timestamp('waived_at', { withTimezone: true }).notNull(),
    reason: text('reason').notNull(),
  },
  (table) => [
    index('purchase_order_waiver_order_idx').on(table.tenantId, table.orderId, table.waivedAt),
    foreignKey({
      name: 'purchase_order_waiver_header_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId, table.orderId],
      foreignColumns: [
        purchaseOrders.tenantId,
        purchaseOrders.projectId,
        purchaseOrders.ownerOrgId,
        purchaseOrders.id,
      ],
    }),
    ...scopePolicies(table),
  ],
).enableRLS();
