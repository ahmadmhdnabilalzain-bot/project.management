/**
 * The submission schedule (design M23 section 3.1, class WSH): read in the project, written by the
 * company that is to submit. Which rows a contractor reads, the module decides.
 */
import { SUBMISSION_PLAN_STATUSES, SUBMITTAL_KINDS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../../platform/database/schema/actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from '../../../platform/database/schema/common.js';
import {
  currentPartyOrgId,
  currentProjectId,
} from '../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../platform/database/schema/current-tenant.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { projects } from '../../../platform/database/schema/projects.js';
import { grtWritePolicies } from '../../../platform/grants/grt-table.js';
import { requirementSystems } from '../requirements/requirement.schema.js';
import { submittals } from '../submittals/submittal.schema.js';

const restrictive = { as: 'restrictive', to: 'pm_app' } as const;
const pmWorkflowDefiner = pgRole('pm_workflow_definer').existing();

export const submissionPlanItems = pgTable(
  'submission_plan_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    systemId: uuid('system_id'),
    kind: text('kind', { enum: SUBMITTAL_KINDS }).notNull(),
    titleEn: text('title_en').notNull(),
    titleAr: text('title_ar').notNull(),
    /** The main contractor that is to submit. */
    responsibleOrgId: uuid('responsible_org_id').notNull(),
    subcontractorOrgId: uuid('subcontractor_org_id'),
    plannedSubmitDate: date('planned_submit_date').notNull(),
    reviewDays: integer('review_days').notNull(),
    leadTimeDays: integer('lead_time_days').notNull(),
    requiredOnSiteDate: date('required_on_site_date'),
    submittalId: uuid('submittal_id'),
    status: text('status', { enum: SUBMISSION_PLAN_STATUSES }).notNull().default('planned'),
    rowVersion: integer('row_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
  },
  (table) => {
    const inScope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    const own = sql`${table.responsibleOrgId} = ${currentPartyOrgId}`;
    return [
      // A file loaded twice adds nothing twice.
      uniqueIndex('submission_plan_items_planned_uq')
        .on(table.tenantId, table.projectId, table.responsibleOrgId, table.kind, table.titleEn)
        .where(sql`${table.status} = 'planned'`),
      check('submission_plan_items_kind_valid', inList(table.kind, SUBMITTAL_KINDS)),
      check('submission_plan_items_status_valid', inList(table.status, SUBMISSION_PLAN_STATUSES)),
      check(
        'submission_plan_items_days_valid',
        sql`${table.reviewDays} between 1 and 90 and ${table.leadTimeDays} between 0 and 730`,
      ),
      foreignKey({
        name: 'submission_plan_items_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'submission_plan_items_system_fk',
        columns: [table.tenantId, table.projectId, table.systemId],
        foreignColumns: [
          requirementSystems.tenantId,
          requirementSystems.projectId,
          requirementSystems.id,
        ],
      }).onDelete('restrict'),
      foreignKey({
        name: 'submission_plan_items_responsible_fk',
        columns: [table.tenantId, table.responsibleOrgId],
        foreignColumns: [organisations.tenantId, organisations.id],
      }).onDelete('restrict'),
      foreignKey({
        name: 'submission_plan_items_subcontractor_fk',
        columns: [table.tenantId, table.subcontractorOrgId],
        foreignColumns: [organisations.tenantId, organisations.id],
      }).onDelete('restrict'),
      // Only a submittal of the company that planned it can carry a row out.
      foreignKey({
        name: 'submission_plan_items_submittal_fk',
        columns: [table.tenantId, table.projectId, table.responsibleOrgId, table.submittalId],
        foreignColumns: [
          submittals.tenantId,
          submittals.projectId,
          submittals.ownerOrgId,
          submittals.id,
        ],
      }).onDelete('restrict'),
      ...actorForeignKeys(table, 'submission_plan_items'),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: inScope,
        withCheck: inScope,
      }),
      pgPolicy('submission_plan_owner_insert', { ...restrictive, for: 'insert', withCheck: own }),
      pgPolicy('submission_plan_owner_update', {
        ...restrictive,
        for: 'update',
        using: own,
        withCheck: own,
      }),
      // `submission_reached_reviewer` finds the linked submittal.
      pgPolicy('submission_definer_read', {
        for: 'select',
        to: pmWorkflowDefiner,
        using: inScope,
      }),
      ...grtWritePolicies(),
    ];
  },
).enableRLS();
