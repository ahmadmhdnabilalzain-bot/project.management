import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { projectScopePolicy } from './progress-scope.js';
import { wbsNodes } from './project-structure.js';

/**
 * One activity of the manual look-ahead list (design §8.4), class WSH. Who answers for it and its
 * name are read from the activity, never copied. No amount column.
 */
export const lookAheadItem = pgTable(
  'look_ahead_item',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    plannedStart: date('planned_start').notNull(),
    plannedFinish: date('planned_finish').notNull(),
    status: text('status').notNull().default('planned'),
    constraints: jsonb('constraints').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'look_ahead_item_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    index('look_ahead_item_start_idx').on(table.tenantId, table.projectId, table.plannedStart),
    check('look_ahead_item_dates', sql`${table.plannedFinish} >= ${table.plannedStart}`),
    check('look_ahead_item_status', sql`${table.status} in ('planned', 'done', 'dropped')`),
    check('look_ahead_item_constraints', sql`pg_column_size(${table.constraints}) <= 4096`),
    projectScopePolicy(table),
  ],
).enableRLS();
