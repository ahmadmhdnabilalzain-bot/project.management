/**
 * Baseline sets and what is in them (design 02 §2.13.1, class WSH). A trigger keeps a frozen set
 * and its items as they are (migration).
 */
import { BASELINE_ITEM_KINDS, BASELINE_KINDS, BASELINE_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../../platform/database/schema/actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import { currentProjectId } from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { grtWritePolicies } from '../../../platform/grants/grt-table.js';
import { drawingRevisions } from '../register/drawings.schema.js';
import { requirementRevisions } from '../requirements/requirement.schema.js';

export const baselineSets = pgTable(
  'baseline_sets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind', { enum: BASELINE_KINDS }).notNull(),
    disciplineCode: text('discipline_code').notNull(),
    name: text('name').notNull(),
    status: text('status', { enum: BASELINE_STATUSES }).notNull().default('draft'),
    frozenAt: timestamp('frozen_at', { withTimezone: true }),
    frozenBy: uuid('frozen_by'),
    supersedesSetId: uuid('supersedes_set_id'),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    authorityKey: text('authority_key'),
    approvalReference: text('approval_reference'),
    stampDate: date('stamp_date'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      unique('baseline_sets_tenant_project_id_uq').on(table.tenantId, table.projectId, table.id),
      unique('baseline_sets_name_uq').on(
        table.tenantId,
        table.projectId,
        table.kind,
        table.disciplineCode,
        table.name,
      ),
      // One set in force per discipline; an authority may approve several.
      uniqueIndex('baseline_sets_one_in_force_uq')
        .on(table.tenantId, table.projectId, table.kind, table.disciplineCode)
        .where(
          sql`${table.status} = 'frozen' and ${table.supersededAt} is null and ${table.kind} <> 'authority_approved'`,
        ),
      foreignKey({
        name: 'baseline_sets_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'baseline_sets_supersedes_fk',
        columns: [table.tenantId, table.projectId, table.supersedesSetId],
        foreignColumns: [table.tenantId, table.projectId, table.id],
      }).onDelete('restrict'),
      ...actorForeignKeys(table, 'baseline_sets'),
      check('baseline_sets_kind_valid', inList(table.kind, BASELINE_KINDS)),
      check('baseline_sets_status_valid', inList(table.status, BASELINE_STATUSES)),
      check(
        'baseline_sets_frozen_dated',
        sql`(${table.status} = 'frozen') = (${table.frozenAt} is not null)`,
      ),
      check(
        'baseline_sets_approval_named',
        sql`${table.kind} <> 'authority_approved' or (${table.authorityKey} is not null and ${table.approvalReference} is not null and ${table.stampDate} is not null)`,
      ),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      ...grtWritePolicies(),
    ];
  },
).enableRLS();

export const baselineSetItems = pgTable(
  'baseline_set_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    setId: uuid('set_id').notNull(),
    itemKind: text('item_kind', { enum: BASELINE_ITEM_KINDS }).notNull().default('drawing'),
    /** Filled for a drawing; the two below for requirements. */
    drawingRevisionId: uuid('drawing_revision_id'),
    drawingId: uuid('drawing_id'),
    requirementSystemId: uuid('requirement_system_id'),
    requirementRevisionId: uuid('requirement_revision_id'),
    /** Copied when added: a company without a grant on the revision still reads which it was. */
    revisionCode: text('revision_code').notNull(),
    sheetRef: text('sheet_ref'),
    fileSha256: text('file_sha256').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      unique('baseline_set_items_revision_uq').on(
        table.tenantId,
        table.setId,
        table.drawingRevisionId,
      ),
      // One revision of a system in a set.
      unique('baseline_set_items_system_uq').on(
        table.tenantId,
        table.setId,
        table.requirementSystemId,
      ),
      check('baseline_set_items_kind_valid', inList(table.itemKind, BASELINE_ITEM_KINDS)),
      check(
        'baseline_set_items_one_kind',
        sql`(${table.itemKind} = 'drawing') = (${table.drawingRevisionId} is not null and ${table.drawingId} is not null)
          and (${table.itemKind} = 'requirements') = (${table.requirementRevisionId} is not null and ${table.requirementSystemId} is not null)
          and num_nonnulls(${table.drawingRevisionId}, ${table.drawingId}, ${table.requirementRevisionId}, ${table.requirementSystemId}) = 2`,
      ),
      foreignKey({
        name: 'baseline_set_items_requirement_fk',
        columns: [
          table.tenantId,
          table.projectId,
          table.requirementSystemId,
          table.requirementRevisionId,
        ],
        foreignColumns: [
          requirementRevisions.tenantId,
          requirementRevisions.projectId,
          requirementRevisions.systemId,
          requirementRevisions.id,
        ],
      }).onDelete('restrict'),
      foreignKey({
        name: 'baseline_set_items_set_fk',
        columns: [table.tenantId, table.projectId, table.setId],
        foreignColumns: [baselineSets.tenantId, baselineSets.projectId, baselineSets.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'baseline_set_items_revision_fk',
        columns: [table.tenantId, table.projectId, table.drawingId, table.drawingRevisionId],
        foreignColumns: [
          drawingRevisions.tenantId,
          drawingRevisions.projectId,
          drawingRevisions.drawingId,
          drawingRevisions.id,
        ],
      }).onDelete('restrict'),
      ...actorForeignKeys(table, 'baseline_set_items'),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
      ...grtWritePolicies(),
    ];
  },
).enableRLS();
