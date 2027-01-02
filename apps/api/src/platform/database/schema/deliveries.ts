import { DELIVERY_LINE_STATES, DELIVERY_STATUSES } from '@pm/contracts';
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
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { wbsNodes } from './project-structure.js';
import { projects } from './projects.js';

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
    tenantProjectScope(table),
  ],
).enableRLS();
