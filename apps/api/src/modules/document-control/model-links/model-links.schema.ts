import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { users } from '../../../platform/database/schema/users.js';
import { grtWritePolicies } from '../../../platform/grants/grt-table.js';
import { drawingRevisions, drawings } from '../register/drawings.schema.js';

/**
 * Which record an element of a model is linked to (class WSH). It holds the element's IFC id and
 * no text, and the application tells it only to who may read the record.
 */
export const modelElementLinks = pgTable(
  'model_element_links',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    drawingId: uuid('drawing_id').notNull(),
    /** The revision it was made on, and that revision's place in the drawing. */
    revisionId: uuid('revision_id').notNull(),
    revisionSeq: integer('revision_seq').notNull(),
    elementId: text('element_id').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    /** The company that made it: only it removes it. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedBy: uuid('removed_by'),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('model_element_links_live_uq')
      .on(table.tenantId, table.drawingId, table.elementId, table.subjectType, table.subjectId)
      .where(sql`${table.removedAt} is null`),
    index('model_element_links_drawing_idx').on(table.tenantId, table.projectId, table.drawingId),
    foreignKey({
      name: 'model_element_links_drawing_fk',
      columns: [table.tenantId, table.projectId, table.drawingId],
      foreignColumns: [drawings.tenantId, drawings.projectId, drawings.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'model_element_links_revision_fk',
      columns: [table.tenantId, table.projectId, table.revisionId],
      foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'model_element_links_created_by_fk',
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [users.tenantId, users.id],
    }).onDelete('restrict'),
    check('model_element_links_element_format', sql`${table.elementId} ~ '^[0-9A-Za-z_$]{22}$'`),
    check(
      'model_element_links_subject_type_format',
      sql`${table.subjectType} ~ '^[a-z][a-z0-9_]{1,62}$'`,
    ),
    check(
      'model_element_links_removed_pair',
      sql`(${table.removedAt} is null) = (${table.removedBy} is null)`,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
      withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
    // A link is read only with a revision of the drawing: row security on the revisions decides
    // what the inner query finds.
    pgPolicy('model_link_of_a_held_drawing', {
      as: 'restrictive',
      for: 'select',
      to: 'pm_app',
      using: sql`exists (select 1 from ${drawingRevisions} where ${drawingRevisions.tenantId} = ${table.tenantId} and ${drawingRevisions.drawingId} = ${table.drawingId})`,
    }),
    // No company links in another's name, nor on a revision it does not hold.
    pgPolicy('model_link_owner_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and exists (select 1 from ${drawingRevisions} where ${drawingRevisions.tenantId} = ${table.tenantId} and ${drawingRevisions.id} = ${table.revisionId} and ${drawingRevisions.drawingId} = ${table.drawingId} and ${drawingRevisions.seq} = ${table.revisionSeq})`,
    }),
    ...grtWritePolicies(),
  ],
).enableRLS();
