import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea } from '../../signatures/signature-evidence.rules.js';
import { tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../../platform/database/schema/current-scope.js';
import { grtChildPolicies } from '../../../platform/grants/grt-table.js';
import { orgStamps } from '../../signatures/stamps/stamp.schema.js';
import { DRAWING_REVISION_RECORD_TYPE, drawingRevisions } from '../register/drawings.schema.js';

const pmApp = pgRole('pm_app').existing();

/**
 * A company's stamp as it was placed on a revision: a part of the revision (design 02 D-2), so
 * whoever holds the revision sees it. The picture and the words are copied in, because the register
 * they come from is read by its own company only, and a later version must not change what was
 * stamped. Rows are added and never changed (grants in the migration).
 */
export const drawingStamps = pgTable(
  'drawing_stamps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    revisionId: uuid('revision_id').notNull(),
    /** The company whose stamp it is, and on whose behalf it was placed. */
    orgId: uuid('org_id').notNull(),
    stampId: uuid('stamp_id').notNull(),
    stampVersionId: uuid('stamp_version_id').notNull(),
    purpose: text('purpose').notNull(),
    image: bytea('image').notNull(),
    imageSha256: text('image_sha256').notNull(),
    textEn: text('text_en').notNull(),
    textAr: text('text_ar').notNull(),
    /** The copy of the revision's file that was stamped. */
    sourceSha256: text('source_sha256').notNull(),
    pageNo: integer('page_no').notNull(),
    /** Fractions of the page as the reader sees it, from its top left corner. */
    x: real('x').notNull(),
    y: real('y').notNull(),
    width: real('width').notNull(),
    height: real('height').notNull(),
    appliedBy: uuid('applied_by').notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('drawing_stamps_once_per_page').on(
      table.tenantId,
      table.revisionId,
      table.stampId,
      table.pageNo,
    ),
    index('drawing_stamps_revision_idx').on(table.tenantId, table.revisionId),
    foreignKey({
      name: 'drawing_stamps_revision_fk',
      columns: [table.tenantId, table.projectId, table.revisionId],
      foreignColumns: [drawingRevisions.tenantId, drawingRevisions.projectId, drawingRevisions.id],
    }).onDelete('restrict'),
    // A company places its own stamp and nobody else's.
    foreignKey({
      name: 'drawing_stamps_stamp_fk',
      columns: [table.tenantId, table.orgId, table.stampId],
      foreignColumns: [orgStamps.tenantId, orgStamps.ownerOrgId, orgStamps.id],
    }).onDelete('restrict'),
    check('drawing_stamps_page', sql`${table.pageNo} between 1 and 2000`),
    check(
      'drawing_stamps_on_the_sheet',
      sql`${table.x} >= 0 and ${table.y} >= 0 and ${table.width} > 0 and ${table.height} > 0 and ${table.x} + ${table.width} <= 1.001 and ${table.y} + ${table.height} <= 1.001`,
    ),
    pgPolicy('drawing_stamps_own_name', {
      as: 'restrictive',
      for: 'insert',
      to: pmApp,
      withCheck: sql`${table.orgId} = ${currentPartyOrgId}`,
    }),
    ...grtChildPolicies({ ...table, parentId: table.revisionId }, DRAWING_REVISION_RECORD_TYPE),
  ],
).enableRLS();
