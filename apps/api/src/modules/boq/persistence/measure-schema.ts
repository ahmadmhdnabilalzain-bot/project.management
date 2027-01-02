/**
 * Measuring on a drawing (`docs/design/bill-of-quantities.md` section 6). Both tables are PRV,
 * owned by the measuring company: how a company arrived at a quantity is its own working, and no
 * other company reads it, whatever it may read of the bill or of the drawing.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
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
import { drawingRevisions } from '../../document-control/register/drawings.schema.js';
import { boqBill } from './schema.js';

const scope = sql`tenant_id = ${currentTenantId} and project_id = ${currentProjectId}`;
const own = sql`owner_org_id = ${currentPartyOrgId}`;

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

/** One page of one file of a drawing revision: what a company set its scale on. */
const sheetColumns = () => ({
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
  drawingId: uuid('drawing_id').notNull(),
  revisionId: uuid('revision_id').notNull(),
  fileSha256: text('file_sha256').notNull(),
  pageNo: integer('page_no').notNull(),
});

export const drawingScale = pgTable(
  'drawing_scale',
  {
    id: uuid('id').primaryKey(),
    ...sheetColumns(),
    method: text('method').notNull(),
    /** Two page points and the real distance between them, or the printed 1 to `ratio`. */
    points: jsonb('points').$type<readonly { x: number; y: number }[]>(),
    distanceMm: numeric('distance_mm', { precision: 14, scale: 2 }),
    ratio: numeric('ratio', { precision: 10, scale: 2 }),
    mmPerPoint: numeric('mm_per_point', { precision: 20, scale: 8 }).notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('drawing_scale_sheet_uq').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.revisionId,
      table.fileSha256,
      table.pageNo,
    ),
    foreignKey({
      name: 'drawing_scale_revision_fk',
      columns: [table.tenantId, table.projectId, table.revisionId],
      foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
    }).onDelete('restrict'),
    check('drawing_scale_page', sql`${table.pageNo} between 1 and 2000`),
    check(
      'drawing_scale_method',
      sql`(${table.method} = 'points' and ${table.points} is not null and ${table.distanceMm} > 0 and ${table.ratio} is null)
        or (${table.method} = 'ratio' and ${table.ratio} > 0 and ${table.points} is null and ${table.distanceMm} is null)`,
    ),
    check('drawing_scale_positive', sql`${table.mmPerPoint} > 0`),
    ...policies(),
  ],
).enableRLS();

export const boqMeasurement = pgTable(
  'boq_measurement',
  {
    id: uuid('id').primaryKey(),
    ...sheetColumns(),
    /** The bill item it feeds, by the lineage an item keeps across revisions; or none yet. */
    billId: uuid('bill_id'),
    itemLineageId: uuid('item_lineage_id'),
    kind: text('kind').notNull(),
    points: jsonb('points').$type<readonly { x: number; y: number }[]>().notNull(),
    multiplier: numeric('multiplier', { precision: 12, scale: 4 }),
    isDeduction: boolean('is_deduction').notNull().default(false),
    label: text('label').notNull(),
    /** Computed by the server from the points and the scale; never taken from a client. */
    value: numeric('value', { precision: 18, scale: 4 }).notNull(),
    unit: text('unit').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('boq_measurement_sheet_idx').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.revisionId,
    ),
    index('boq_measurement_item_idx').on(
      table.tenantId,
      table.projectId,
      table.billId,
      table.itemLineageId,
    ),
    foreignKey({
      name: 'boq_measurement_revision_fk',
      columns: [table.tenantId, table.projectId, table.revisionId],
      foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
    }).onDelete('restrict'),
    // The bill is the measuring company's own.
    foreignKey({
      name: 'boq_measurement_bill_fk',
      columns: [table.tenantId, table.projectId, table.billId, table.ownerOrgId],
      foreignColumns: [boqBill.tenantId, boqBill.projectId, boqBill.id, boqBill.ownerOrgId],
    }).onDelete('restrict'),
    check('boq_measurement_page', sql`${table.pageNo} between 1 and 2000`),
    check('boq_measurement_link', sql`num_nonnulls(${table.billId}, ${table.itemLineageId}) <> 1`),
    check('boq_measurement_kind', sql`${table.kind} in ('length', 'area', 'count')`),
    check('boq_measurement_unit', sql`${table.unit} in ('m', 'm2', 'm3', 'nr')`),
    check('boq_measurement_value', sql`${table.value} > 0`),
    check('boq_measurement_label', sql`length(${table.label}) between 1 and 200`),
    ...policies(),
  ],
).enableRLS();
