import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { grtAttachments } from '../../../platform/database/schema/attachments.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { tenants } from '../../../platform/database/schema/tenants.js';
import { users } from '../../../platform/database/schema/users.js';
import { grtChildPolicies, grtWritePolicies } from '../../../platform/grants/grt-table.js';
import { DRAWING_REVISION_RECORD_TYPE, drawingRevisions } from '../register/drawings.schema.js';

/**
 * Notes on an issued drawing outside a review (docs/design/markup-and-stamps.md §2b). A private
 * layer is read by the company that wrote it (PRV). Sharing copies it into a row that every
 * company holding the revision reads (GRT child of the revision) and that only ever gains rows
 * (the migration's triggers).
 */

const rowColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  projectId: uuid('project_id').notNull(),
  drawingRevisionId: uuid('drawing_revision_id').notNull(),
  authorUserId: uuid('author_user_id').notNull(),
  /** The file of the revision, and the bytes the marks were drawn on. */
  attachmentId: uuid('attachment_id')
    .notNull()
    .references(() => grtAttachments.id, { onDelete: 'restrict' }),
  fileSha256: text('file_sha256').notNull(),
  /** `MarkupDocument` of `@pm/contracts`. */
  document: jsonb('document').notNull(),
});

interface RowColumns {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
  readonly drawingRevisionId: AnyPgColumn;
  readonly authorUserId: AnyPgColumn;
}

const rowKeys = (table: RowColumns, prefix: string) => [
  foreignKey({
    name: `${prefix}_revision_fk`,
    columns: [table.tenantId, table.projectId, table.drawingRevisionId],
    foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
  }),
  foreignKey({
    name: `${prefix}_author_fk`,
    columns: [table.tenantId, table.authorUserId],
    foreignColumns: [users.tenantId, users.id],
  }),
];

const orgKey = (tenantId: AnyPgColumn, orgId: AnyPgColumn, name: string) =>
  foreignKey({
    name,
    columns: [tenantId, orgId],
    foreignColumns: [organisations.tenantId, organisations.id],
  });

export const drawingNoteDrafts = pgTable(
  'drawing_note_drafts',
  {
    ...rowColumns(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    const own = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
    return [
      ...rowKeys(table, 'drawing_note_drafts'),
      orgKey(table.tenantId, table.ownerOrgId, 'drawing_note_drafts_owner_org_fk'),
      // One private layer per person, company and revision. The company is part of it: a person who
      // changes company cannot see the layer left behind, and must be able to start another.
      uniqueIndex('drawing_note_drafts_layer_uq').on(
        table.tenantId,
        table.drawingRevisionId,
        table.ownerOrgId,
        table.authorUserId,
      ),
      check('drawing_note_drafts_row_version_positive', sql`${table.rowVersion} >= 1`),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      pgPolicy('prv_owner_org', {
        as: 'restrictive',
        for: 'all',
        to: 'pm_app',
        using: own,
        withCheck: own,
      }),
      ...grtWritePolicies(),
    ];
  },
).enableRLS();

export const drawingNotes = pgTable(
  'drawing_notes',
  {
    ...rowColumns(),
    authorOrgId: uuid('author_org_id').notNull(),
    sharedAt: timestamp('shared_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    ...rowKeys(table, 'drawing_notes'),
    orgKey(table.tenantId, table.authorOrgId, 'drawing_notes_author_org_fk'),
    index('drawing_notes_revision_idx').on(table.tenantId, table.drawingRevisionId),
    ...grtChildPolicies(
      { ...table, parentId: table.drawingRevisionId },
      DRAWING_REVISION_RECORD_TYPE,
    ),
    pgPolicy('shared_own_org', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.authorOrgId} = ${currentPartyOrgId}`,
    }),
  ],
).enableRLS();
