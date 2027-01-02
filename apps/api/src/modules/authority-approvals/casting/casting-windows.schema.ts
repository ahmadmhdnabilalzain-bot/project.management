/**
 * Casting windows (authority design §2.6.5, slice M12-4a), class WSH: every member of the project
 * sees until when a passed element may be cast. The end is computed once, from the rule in force,
 * and stored with the pack it came from.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList } from '../../../platform/database/schema/common.js';
import {
  authorityInspections,
  projectScope,
  rowHead,
  rowTail,
} from '../inspections/inspections.schema.js';

export const WINDOW_STATUSES = ['open', 'cast', 'superseded'] as const;

export const castingWindows = pgTable(
  'casting_windows',
  {
    ...rowHead(),
    inspectionId: uuid('inspection_id').notNull(),
    locationNodeId: uuid('location_node_id').notNull(),
    wbsNodeId: uuid('wbs_node_id'),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull(),
    /** The first instant after the window. Never recomputed. */
    validUntil: timestamp('valid_until', { withTimezone: true }).notNull(),
    windowDays: integer('window_days').notNull(),
    status: text('status').notNull(),
    castOn: date('cast_on'),
    castAfterWindow: boolean('cast_after_window').notNull().default(false),
    supersededByWindowId: uuid('superseded_by_window_id'),
    packId: text('pack_id').notNull(),
    packVersion: text('pack_version').notNull(),
    packContentHash: text('pack_content_hash').notNull(),
    ...rowTail(),
  },
  (table) => [
    foreignKey({
      name: 'casting_windows_inspection_fk',
      columns: [table.tenantId, table.projectId, table.inspectionId],
      foreignColumns: [
        authorityInspections.tenantId,
        authorityInspections.projectId,
        authorityInspections.id,
      ],
    }).onDelete('restrict'),
    uniqueIndex('casting_windows_one_open_uq')
      .on(
        table.tenantId,
        table.projectId,
        table.locationNodeId,
        sql`(coalesce(wbs_node_id, '00000000-0000-0000-0000-000000000000'::uuid))`,
      )
      .where(sql`${table.status} = 'open'`),
    uniqueIndex('casting_windows_inspection_uq').on(
      table.tenantId,
      table.projectId,
      table.inspectionId,
    ),
    index('casting_windows_list_idx').on(
      table.tenantId,
      table.projectId,
      table.validFrom,
      table.id,
    ),
    check('casting_windows_status_valid', inList(table.status, WINDOW_STATUSES)),
    check(
      'casting_windows_cast_recorded',
      sql`(${table.status} = 'cast') = (${table.castOn} is not null)`,
    ),
    check('casting_windows_days_positive', sql`${table.windowDays} > 0`),
    check('casting_windows_period_ordered', sql`${table.validUntil} > ${table.validFrom}`),
    projectScope(table),
  ],
).enableRLS();
