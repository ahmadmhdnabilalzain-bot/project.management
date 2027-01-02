import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  actorColumns,
  envelopeColumns,
  inList,
  tenantIdColumn,
} from '../../../platform/database/schema/common.js';
import { currentProjectId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { grtPolicies, grtWritePolicies } from '../../../platform/grants/grt-table.js';
import { DRAWING_TYPES } from '@pm/contracts';
import { CONTAINERS, REVISION_PHASES } from './drawing-rules.js';
import { submittalRevisions } from '../submittals/submittal.schema.js';

export const DRAWING_REVISION_RECORD_TYPE = 'drawing_revision';

export const DRAWING_STATUSES = ['active', 'void'] as const;
export const ARCHIVE_REASONS = ['superseded', 'project_closed', 'withdrawn'] as const;

/**
 * The key the current revision is found by. The return type is written out because the two tables
 * refer to each other, which their inferred types cannot.
 */
const currentRevisionKey = (): [AnyPgColumn, AnyPgColumn, AnyPgColumn, AnyPgColumn] => [
  drawingRevisions.tenantId,
  drawingRevisions.projectId,
  drawingRevisions.drawingId,
  drawingRevisions.id,
];

/**
 * The register row (design 02 §2.3): class WSH, so every company on the project sees that the
 * drawing exists, and only its number, title and classification. The number is written once, by
 * `NumberingService`; the migration's trigger refuses any other value.
 */
export const drawings = pgTable(
  'drawings',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    /** The originating organisation. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    ref: text('ref').notNull(),
    titleEn: text('title_en'),
    titleAr: text('title_ar'),
    disciplineCode: text('discipline_code').notNull(),
    drawingType: text('drawing_type', { enum: DRAWING_TYPES }).notNull(),
    phase: text('phase'),
    locationNodeId: uuid('location_node_id'),
    currentPublishedRevisionId: uuid('current_published_revision_id'),
    revisionPhase: text('revision_phase', { enum: REVISION_PHASES })
      .notNull()
      .default('preliminary'),
    /** When and by whom a design drawing was issued for construction; `NULL` if it never was. */
    constructionIssuedAt: timestamp('construction_issued_at', { withTimezone: true }),
    constructionIssuedBy: uuid('construction_issued_by'),
    /** Maintained by the database with `current_published_revision_id`. */
    currentIsContract: boolean('current_is_contract').notNull().default(false),
    status: text('status', { enum: DRAWING_STATUSES }).notNull().default('active'),
    ...envelopeColumns(),
    ...actorColumns(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      unique('drawings_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
      // Ties every revision to the originator of its drawing.
      unique('drawings_originator_uq').on(
        table.tenantId,
        table.projectId,
        table.id,
        table.ownerOrgId,
      ),
      foreignKey({
        name: 'drawings_current_revision_fk',
        columns: [table.tenantId, table.projectId, table.id, table.currentPublishedRevisionId],
        foreignColumns: currentRevisionKey(),
      }).onDelete('restrict'),
      uniqueIndex('drawings_ref_uq').on(table.tenantId, table.projectId, table.ref),
      index('drawings_discipline_idx').on(table.tenantId, table.projectId, table.disciplineCode),
      foreignKey({
        name: 'drawings_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      check(
        'drawings_title_present',
        sql`coalesce(btrim(${table.titleEn}), btrim(${table.titleAr}), '') <> ''`,
      ),
      check('drawings_type_valid', inList(table.drawingType, DRAWING_TYPES)),
      check('drawings_status_valid', inList(table.status, DRAWING_STATUSES)),
      check('drawings_revision_phase_valid', inList(table.revisionPhase, REVISION_PHASES)),
      // An IFC drawing is the one in the contract phase (the guard trigger sets it at insert).
      check(
        'drawings_contract_is_ifc',
        sql`(${table.drawingType} = 'ifc') = (${table.revisionPhase} = 'contract')`,
      ),
      check(
        'drawings_construction_issue_complete',
        sql`(${table.constructionIssuedAt} is null) = (${table.constructionIssuedBy} is null) and (${table.constructionIssuedAt} is null or ${table.drawingType} = 'ifc')`,
      ),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      // Only an active party writes (migration 0025), as on every record with grants.
      ...grtWritePolicies(),
    ];
  },
).enableRLS();

/**
 * One revision of a drawing (class GRT): a company sees it only with a grant, which follows the
 * container. Append-only apart from the container and the columns a move sets (migration trigger).
 */
export const drawingRevisions = pgTable(
  'drawing_revisions',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    drawingId: uuid('drawing_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    seq: integer('seq').notNull(),
    code: text('code').notNull(),
    container: text('container', { enum: CONTAINERS }).notNull().default('wip'),
    statusCode: text('status_code'),
    reasonForIssue: text('reason_for_issue').notNull(),
    /** What the sheet itself says, for people who ask for it by that. Information only. */
    sheetNumber: text('sheet_number'),
    sheetRevision: text('sheet_revision'),
    attachmentId: uuid('attachment_id'),
    /** The submittal revision a shop or as-built sheet answers. Set at creation only. */
    sourceSubmittalRevisionId: uuid('source_submittal_revision_id'),
    fileSha256: text('file_sha256'),
    archiveReason: text('archive_reason', { enum: ARCHIVE_REASONS }),
    supersededByRevisionId: uuid('superseded_by_revision_id'),
    supersedesRevisionId: uuid('supersedes_revision_id'),
    issuedBy: uuid('issued_by'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...envelopeColumns(),
    ...actorColumns(),
  },
  (table) => [
    unique('drawing_revisions_seq_uq').on(table.tenantId, table.drawingId, table.seq),
    // What a part of a revision refers to (pin placements).
    unique('drawing_revisions_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
    unique('drawing_revisions_code_uq').on(table.tenantId, table.drawingId, table.code),
    unique('drawing_revisions_drawing_id_uq').on(
      table.tenantId,
      table.projectId,
      table.drawingId,
      table.id,
    ),
    uniqueIndex('drawing_revisions_one_published_uq')
      .on(table.tenantId, table.drawingId)
      .where(sql`${table.container} = 'published'`),
    index('drawing_revisions_container_idx').on(table.tenantId, table.projectId, table.container),
    foreignKey({
      name: 'drawing_revisions_drawing_fk',
      columns: [table.tenantId, table.projectId, table.drawingId, table.ownerOrgId],
      foreignColumns: [drawings.tenantId, drawings.projectId, drawings.id, drawings.ownerOrgId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'drawing_revisions_source_submittal_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId, table.sourceSubmittalRevisionId],
      foreignColumns: [
        submittalRevisions.tenantId,
        submittalRevisions.projectId,
        submittalRevisions.ownerOrgId,
        submittalRevisions.id,
      ],
    }).onDelete('restrict'),
    check('drawing_revisions_container_valid', inList(table.container, CONTAINERS)),
    check('drawing_revisions_seq_positive', sql`${table.seq} > 0`),
    check('drawing_revisions_reason_present', sql`btrim(${table.reasonForIssue}) <> ''`),
    check(
      'drawing_revisions_sheet_number_length',
      sql`char_length(${table.sheetNumber}) between 1 and 60`,
    ),
    check(
      'drawing_revisions_sheet_revision_length',
      sql`char_length(${table.sheetRevision}) between 1 and 20`,
    ),
    check(
      'drawing_revisions_archive_reason_set',
      sql`(${table.container} = 'archived') = (${table.archiveReason} is not null)`,
    ),
    ...grtPolicies(table, DRAWING_REVISION_RECORD_TYPE),
  ],
).enableRLS();
