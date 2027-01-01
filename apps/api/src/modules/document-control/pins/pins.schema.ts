import { PIN_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { users } from '../../../platform/database/schema/users.js';
import { grtChildPolicies, grtWritePolicies } from '../../../platform/grants/grt-table.js';
import {
  DRAWING_REVISION_RECORD_TYPE,
  drawingRevisions,
  drawings,
} from '../register/drawings.schema.js';

/**
 * Which record is pinned on which drawing (class WSH). It holds no position and no text, and the
 * application tells it only to who may read the record. It has no number: a gap would tell of
 * pins that are hidden.
 */
export const drawingPins = pgTable(
  'drawing_pins',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    drawingId: uuid('drawing_id').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    /** The company that placed it: only it moves or removes it. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedBy: uuid('removed_by'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('drawing_pins_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    uniqueIndex('drawing_pins_live_uq')
      .on(table.tenantId, table.drawingId, table.subjectType, table.subjectId)
      .where(sql`${table.removedAt} is null`),
    index('drawing_pins_subject_idx').on(
      table.tenantId,
      table.projectId,
      table.subjectType,
      table.subjectId,
    ),
    foreignKey({
      name: 'drawing_pins_drawing_fk',
      columns: [table.tenantId, table.projectId, table.drawingId],
      foreignColumns: [drawings.tenantId, drawings.projectId, drawings.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'drawing_pins_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('drawing_pins_subject_type_format', sql`${table.subjectType} ~ '^[a-z][a-z0-9_]{1,62}$'`),
    check(
      'drawing_pins_removed_pair',
      sql`(${table.removedAt} is null) = (${table.removedBy} is null)`,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    // Which record is pinned where is read only with a revision of the drawing: row security
    // on the revisions decides what the inner query finds.
    pgPolicy('pin_of_a_held_drawing', {
      as: 'restrictive',
      for: 'select',
      to: 'pm_app',
      using: sql`exists (select 1 from ${drawingRevisions} where ${drawingRevisions.tenantId} = ${table.tenantId} and ${drawingRevisions.drawingId} = ${table.drawingId})`,
    }),
    // No company places a pin in another's name. Only the insert: a lock for update must still
    // find another company's pin, to answer "not yours".
    pgPolicy('pin_owner_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
    ...grtWritePolicies(),
  ],
).enableRLS();

/**
 * Where a pin is on one revision (class GRT, a part of the revision): a company reads it only with
 * a grant on that revision.
 */
export const drawingPinPlacements = pgTable(
  'drawing_pin_placements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    pinId: uuid('pin_id').notNull(),
    revisionId: uuid('revision_id').notNull(),
    pageNo: integer('page_no').notNull(),
    x: numeric('x', { precision: 7, scale: 6, mode: 'number' }).notNull(),
    y: numeric('y', { precision: 7, scale: 6, mode: 'number' }).notNull(),
    status: text('status', { enum: PIN_STATUSES }).notNull(),
    placedBy: uuid('placed_by').notNull(),
    placedAt: timestamp('placed_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    unique('drawing_pin_placements_uq').on(table.tenantId, table.pinId, table.revisionId),
    index('drawing_pin_placements_revision_idx').on(table.tenantId, table.revisionId),
    foreignKey({
      name: 'drawing_pin_placements_pin_fk',
      columns: [table.tenantId, table.projectId, table.pinId],
      foreignColumns: [drawingPins.tenantId, drawingPins.projectId, drawingPins.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'drawing_pin_placements_revision_fk',
      columns: [table.tenantId, table.projectId, table.revisionId],
      foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'drawing_pin_placements_placed_by_fk',
      columns: [table.tenantId, table.placedBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('drawing_pin_placements_page', sql`${table.pageNo} between 1 and 2000`),
    check(
      'drawing_pin_placements_on_the_sheet',
      sql`${table.x} between 0 and 1 and ${table.y} between 0 and 1`,
    ),
    check('drawing_pin_placements_status', inList(table.status, PIN_STATUSES)),
    ...grtChildPolicies({ ...table, parentId: table.revisionId }, DRAWING_REVISION_RECORD_TYPE),
  ],
).enableRLS();

/**
 * The size of each page of a revision's file, as measured (class GRT, a part of the revision).
 * Kept for the file's hash: a revision taken back and shared again with another file is measured
 * again.
 */
export const drawingRevisionSheets = pgTable(
  'drawing_revision_sheets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    revisionId: uuid('revision_id').notNull(),
    fileSha256: text('file_sha256').notNull(),
    pageNo: integer('page_no').notNull(),
    /** Points, as the page is displayed. */
    width: numeric('width', { precision: 10, scale: 2, mode: 'number' }).notNull(),
    height: numeric('height', { precision: 10, scale: 2, mode: 'number' }).notNull(),
  },
  (table) => [
    unique('drawing_revision_sheets_uq').on(
      table.tenantId,
      table.revisionId,
      table.fileSha256,
      table.pageNo,
    ),
    foreignKey({
      name: 'drawing_revision_sheets_revision_fk',
      columns: [table.tenantId, table.projectId, table.revisionId],
      foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
    }).onDelete('restrict'),
    check('drawing_revision_sheets_page', sql`${table.pageNo} between 1 and 2000`),
    check('drawing_revision_sheets_size', sql`${table.width} > 0 and ${table.height} > 0`),
    ...grtChildPolicies({ ...table, parentId: table.revisionId }, DRAWING_REVISION_RECORD_TYPE),
  ],
).enableRLS();
