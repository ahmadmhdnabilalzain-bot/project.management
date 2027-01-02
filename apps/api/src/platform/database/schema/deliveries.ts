import {
  ADJUSTMENT_KINDS,
  DELIVERY_LINE_STATES,
  DELIVERY_STATUSES,
  DISPOSITIONS,
  MOVEMENT_TYPES,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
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
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { wbsNodes } from './project-structure.js';
import { projects } from './projects.js';
import { users } from './users.js';

const tenantProjectScope = (table: {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}) =>
  pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
  });

const QUANTITY = { precision: 18, scale: 3, mode: 'number' } as const;
const quantity = (name: string) => numeric(name, QUANTITY);

/**
 * One delivery note (design `docs/design/deliveries-and-site-stock.md` §2.2). Class WSH: site
 * status is visible up the chain, and no column holds money (DS-3).
 */
export const deliveries = pgTable(
  'deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ref: text('ref').notNull(),
    /** The company that recorded it; only its people change, receive or cancel it. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    /** Whose goods they are: the recorder, or a company on record only that it names (L-061). */
    holderOrgId: uuid('holder_org_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    supplierName: text('supplier_name').notNull(),
    deliveryNoteNo: text('delivery_note_no'),
    poRef: text('po_ref'),
    expectedOn: date('expected_on').notNull(),
    receivedOn: date('received_on'),
    status: text('status', { enum: DELIVERY_STATUSES }).notNull().default('expected'),
    cancelReason: text('cancel_reason'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
  },
  (table) => [
    foreignKey({
      name: 'deliveries_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'deliveries_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'deliveries_holder_fk',
      columns: [table.tenantId, table.holderOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'deliveries_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'deliveries'),
    unique('deliveries_ref_uq').on(table.tenantId, table.projectId, table.ref),
    unique('deliveries_scope_uq').on(table.tenantId, table.projectId, table.id),
    index('deliveries_recent_idx').on(
      table.tenantId,
      table.projectId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index('deliveries_owner_idx').on(table.tenantId, table.ownerOrgId),
    index('deliveries_holder_idx').on(table.tenantId, table.holderOrgId),
    index('deliveries_wbs_idx').on(table.tenantId, table.projectId, table.wbsNodeId),
    check('deliveries_status_valid', inList(table.status, DELIVERY_STATUSES)),
    check(
      'deliveries_received_dated',
      sql`(${table.status} = 'received') = (${table.receivedOn} is not null)`,
    ),
    check(
      'deliveries_cancel_reasoned',
      sql`(${table.status} = 'cancelled') = (${table.cancelReason} is not null)`,
    ),
    tenantProjectScope(table),
  ],
).enableRLS();

export const deliveryLines = pgTable(
  'delivery_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    deliveryId: uuid('delivery_id').notNull(),
    lineNo: integer('line_no').notNull(),
    description: text('description').notNull(),
    uom: text('uom').notNull(),
    expectedQty: quantity('expected_qty').notNull(),
    receivedQty: quantity('received_qty'),
    batchNo: text('batch_no'),
    /**
     * The linked material submittal. A plain id with no key: the row is WSH and the submittal is
     * GRT, where a referential check would reveal that a hidden row exists (material samples §2).
     */
    materialSubmittalId: uuid('material_submittal_id'),
    state: text('state', { enum: DELIVERY_LINE_STATES }).notNull().default('expected'),
    /** The material inspection that decides on this line. A plain id: quality's record. */
    inspectionId: uuid('inspection_id'),
    disposition: text('disposition', { enum: DISPOSITIONS }),
    dispositionReason: text('disposition_reason'),
    /** When it last failed an inspection: only one raised after this may decide on it again. */
    quarantinedAt: timestamp('quarantined_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'delivery_lines_delivery_fk',
      columns: [table.tenantId, table.projectId, table.deliveryId],
      foreignColumns: [deliveries.tenantId, deliveries.projectId, deliveries.id],
    }).onDelete('restrict'),
    unique('delivery_lines_no_uq').on(table.tenantId, table.deliveryId, table.lineNo),
    index('delivery_lines_delivery_idx').on(table.tenantId, table.projectId, table.deliveryId),
    check('delivery_lines_state_valid', inList(table.state, DELIVERY_LINE_STATES)),
    check('delivery_lines_expected_positive', sql`${table.expectedQty} > 0`),
    check('delivery_lines_received_positive', sql`${table.receivedQty} > 0`),
    unique('delivery_lines_scope_uq').on(table.tenantId, table.projectId, table.id),
    // One inspection decides on one line: its result is the whole line's (DR-9).
    uniqueIndex('delivery_lines_inspection_uq')
      .on(table.tenantId, table.inspectionId)
      .where(sql`${table.inspectionId} is not null`),
    tenantProjectScope(table),
  ],
).enableRLS();

/**
 * Stock on hand of one approved material, per company that keeps the record and company whose
 * goods they are (design §3.6). What awaits inspection or is quarantined is summed from the
 * delivery lines when read, so that only one number is stored and can drift.
 */
export const siteStockBalances = pgTable(
  'site_stock_balances',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    holderOrgId: uuid('holder_org_id').notNull(),
    /** The approved material submittal. A plain id, as on the delivery line. */
    materialSubmittalId: uuid('material_submittal_id').notNull(),
    uom: text('uom').notNull(),
    onHand: quantity('on_hand').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'site_stock_balances_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'site_stock_balances_owner_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    foreignKey({
      name: 'site_stock_balances_holder_fk',
      columns: [table.tenantId, table.holderOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    unique('site_stock_balances_material_uq').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.holderOrgId,
      table.materialSubmittalId,
    ),
    unique('site_stock_balances_scope_uq').on(table.tenantId, table.projectId, table.id),
    index('site_stock_balances_recent_idx').on(
      table.tenantId,
      table.projectId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index('site_stock_balances_owner_idx').on(table.tenantId, table.ownerOrgId),
    index('site_stock_balances_holder_idx').on(table.tenantId, table.holderOrgId),
    check('site_stock_balances_not_negative', sql`${table.onHand} >= 0`),
    tenantProjectScope(table),
  ],
).enableRLS();

/** Every movement of a balance. The application may only add rows (DS-5). */
export const siteStockLedger = pgTable(
  'site_stock_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    balanceId: uuid('balance_id').notNull(),
    type: text('movement_type', { enum: MOVEMENT_TYPES }).notNull(),
    delta: quantity('qty_delta').notNull(),
    deliveryLineId: uuid('delivery_line_id'),
    issuedToWbsNodeId: uuid('issued_to_wbs_node_id'),
    adjustmentKind: text('adjustment_kind', { enum: ADJUSTMENT_KINDS }),
    reason: text('reason'),
    occurredOn: date('occurred_on').notNull(),
    actorUserId: uuid('actor_user_id').notNull(),
    actorOrgId: uuid('actor_org_id').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'site_stock_ledger_balance_fk',
      columns: [table.tenantId, table.projectId, table.balanceId],
      foreignColumns: [
        siteStockBalances.tenantId,
        siteStockBalances.projectId,
        siteStockBalances.id,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'site_stock_ledger_line_fk',
      columns: [table.tenantId, table.projectId, table.deliveryLineId],
      foreignColumns: [deliveryLines.tenantId, deliveryLines.projectId, deliveryLines.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'site_stock_ledger_wbs_fk',
      columns: [table.tenantId, table.projectId, table.issuedToWbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'site_stock_ledger_actor_fk',
      columns: [table.tenantId, table.actorUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'site_stock_ledger_actor_org_fk',
      columns: [table.tenantId, table.actorOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    // A line enters stock once, however often its result arrives (DR-8).
    uniqueIndex('site_stock_ledger_receipt_uq')
      .on(table.tenantId, table.deliveryLineId)
      .where(sql`${table.type} = 'receipt'`),
    index('site_stock_ledger_balance_idx').on(
      table.tenantId,
      table.projectId,
      table.balanceId,
      table.recordedAt.desc(),
      table.id.desc(),
    ),
    index('site_stock_ledger_line_idx').on(table.tenantId, table.projectId, table.deliveryLineId),
    index('site_stock_ledger_wbs_idx').on(table.tenantId, table.projectId, table.issuedToWbsNodeId),
    index('site_stock_ledger_actor_idx').on(table.tenantId, table.actorUserId),
    index('site_stock_ledger_actor_org_idx').on(table.tenantId, table.actorOrgId),
    check('site_stock_ledger_type_valid', inList(table.type, MOVEMENT_TYPES)),
    check('site_stock_ledger_delta_moves', sql`${table.delta} <> 0`),
    check(
      'site_stock_ledger_sign',
      sql`(${table.type} <> 'receipt' or ${table.delta} > 0) and (${table.type} <> 'issue' or ${table.delta} < 0)`,
    ),
    check(
      'site_stock_ledger_adjustment_reasoned',
      sql`${table.type} <> 'adjustment' or (${table.adjustmentKind} is not null and length(btrim(coalesce(${table.reason}, ''))) >= 10)`,
    ),
    tenantProjectScope(table),
  ],
).enableRLS();
