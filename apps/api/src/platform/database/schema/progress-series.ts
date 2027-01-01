import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { projectScopePolicy } from './progress-scope.js';
import { wbsNodes } from './project-structure.js';

/**
 * The read model of the S-curve (design §3.4): per leaf, the weeks in which its claimed and its
 * certified value changed. Derived from the ledger and rebuilt from it, class WSH. It holds no
 * weight and no plan, so a change of either needs no rebuild.
 */
export const progressSeriesLeaf = pgTable(
  'progress_series_leaf',
  {
    tenantId: uuid('tenant_id').notNull(),
    projectId: uuid('project_id').notNull(),
    wbsNodeId: uuid('wbs_node_id').notNull(),
    claimedWeeks: date('claimed_weeks').array().notNull(),
    claimedPpm: integer('claimed_ppm').array().notNull(),
    certifiedWeeks: date('certified_weeks').array().notNull(),
    certifiedPpm: integer('certified_ppm').array().notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'progress_series_leaf_pk',
      columns: [table.tenantId, table.wbsNodeId],
    }),
    foreignKey({
      name: 'progress_series_leaf_node_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }).onDelete('restrict'),
    index('progress_series_leaf_project_idx').on(table.tenantId, table.projectId),
    check(
      'progress_series_leaf_claimed',
      sql`cardinality(${table.claimedWeeks}) = cardinality(${table.claimedPpm})`,
    ),
    check(
      'progress_series_leaf_certified',
      sql`cardinality(${table.certifiedWeeks}) = cardinality(${table.certifiedPpm})`,
    ),
    projectScopePolicy(table),
  ],
).enableRLS();
