/** Rate analysis: the build-up of an item and its components. Both are private to the owner. */
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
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
import { tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { boqBill, boqItem } from './schema.js';

const scope = sql`tenant_id = ${currentTenantId} and project_id = ${currentProjectId}`;
const own = sql`owner_org_id = ${currentPartyOrgId}`;

const owned = () => ({
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  billId: uuid('bill_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

const policies = () => [
  pgPolicy('tenant_project_scope', { for: 'all', to: 'pm_app', using: scope, withCheck: scope }),
  pgPolicy('prv_owner_org', {
    as: 'restrictive',
    for: 'all',
    to: 'pm_app',
    using: own,
    withCheck: own,
  }),
];

export const boqRateBuildUp = pgTable(
  'boq_rate_build_up',
  {
    itemId: uuid('item_id').primaryKey(),
    ...owned(),
    currency: text('currency').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // What a component refers to, so that it cannot sit in another project than its build-up.
    unique('boq_rate_build_up_scope').on(table.tenantId, table.projectId, table.itemId),
    index('boq_rate_build_up_bill_idx').on(table.tenantId, table.projectId, table.billId),
    foreignKey({
      name: 'boq_rate_build_up_item_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.itemId],
      foreignColumns: [boqItem.tenantId, boqItem.projectId, boqItem.billId, boqItem.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'boq_rate_build_up_owner_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.ownerOrgId],
      foreignColumns: [boqBill.tenantId, boqBill.projectId, boqBill.id, boqBill.ownerOrgId],
    }).onDelete('restrict'),
    check('boq_rate_build_up_currency', sql`${table.currency} = 'AED'`),
    ...policies(),
  ],
).enableRLS();

export const boqRateComponent = pgTable(
  'boq_rate_component',
  {
    id: uuid('id').primaryKey(),
    ...owned(),
    itemId: uuid('item_id').notNull(),
    position: integer('position').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    unit: text('unit').notNull(),
    /** Per unit of the item. */
    quantity: numeric('quantity', { precision: 18, scale: 6 }).notNull(),
    unitCostMinor: bigint('unit_cost_minor', { mode: 'bigint' }).notNull(),
    upliftBp: integer('uplift_bp').notNull().default(0),
  },
  (table) => [
    index('boq_rate_component_item_idx').on(table.tenantId, table.projectId, table.itemId),
    foreignKey({
      name: 'boq_rate_component_build_up_fk',
      columns: [table.tenantId, table.projectId, table.itemId],
      foreignColumns: [boqRateBuildUp.tenantId, boqRateBuildUp.projectId, boqRateBuildUp.itemId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'boq_rate_component_owner_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.ownerOrgId],
      foreignColumns: [boqBill.tenantId, boqBill.projectId, boqBill.id, boqBill.ownerOrgId],
    }).onDelete('restrict'),
    check(
      'boq_rate_component_kind',
      sql`${table.kind} in ('labour', 'material', 'plant', 'subcontract')`,
    ),
    check(
      'boq_rate_component_text',
      sql`length(${table.name}) between 1 and 200 and length(${table.unit}) between 1 and 20`,
    ),
    check('boq_rate_component_quantity', sql`${table.quantity} > 0`),
    check('boq_rate_component_cost', sql`${table.unitCostMinor} between 0 and 9000000000000000`),
    check(
      'boq_rate_component_uplift',
      sql`${table.upliftBp} between 0 and 100000
        and (${table.upliftBp} = 0 or ${table.kind} in ('labour', 'material'))`,
    ),
    ...policies(),
  ],
).enableRLS();
