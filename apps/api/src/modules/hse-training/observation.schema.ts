import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../platform/database/schema/common.js';
import { currentProjectId } from '../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../platform/database/schema/current-tenant.js';
import { locationNodes } from '../../platform/database/schema/project-structure.js';
import { grtPolicies } from '../../platform/grants/grt-table.js';
import { holderReads, holderWrites } from './training.policies.js';
import {
  OBSERVATION_CATEGORIES,
  OBSERVATION_STATUSES,
  OBSERVATION_TYPES,
  REPORTER_RECORD_TYPE,
  RISK_RATINGS,
} from './vocabulary.js';

const appRole = pgRole('pm_app').existing();

/**
 * A safety observation. The project's: whoever raises it, the assigned company acts on it and the
 * raiser or that company closes it, so reach by company is the service's rule. It names no person
 * of the workforce; a labourer it was reported for sits in `observationReporters`.
 */
export const observations = pgTable(
  'observations',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    ref: text('ref').notNull(),
    obsType: text('obs_type').notNull(),
    category: text('category').notNull(),
    riskRating: text('risk_rating'),
    locationNodeId: uuid('location_node_id').notNull(),
    description: text('description').notNull(),
    descriptionLanguage: text('description_language').notNull(),
    raisedBy: uuid('raised_by').notNull(),
    assigneeOrgId: uuid('assignee_org_id'),
    assigneeUserId: uuid('assignee_user_id'),
    actionText: text('action_text'),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    dueAt: timestamp('due_at', { withTimezone: true }),
    doneBy: uuid('done_by'),
    doneAt: timestamp('done_at', { withTimezone: true }),
    sentBackReason: text('sent_back_reason'),
    status: text('status').notNull().default('open'),
    closedBy: uuid('closed_by'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      foreignKey({
        name: 'observations_location_fk',
        columns: [table.tenantId, table.projectId, table.locationNodeId],
        foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
      }),
      unique('observations_owner_uq').on(
        table.tenantId,
        table.projectId,
        table.id,
        table.ownerOrgId,
      ),
      index('observations_status_idx').on(
        table.tenantId,
        table.projectId,
        table.status,
        table.riskRating,
      ),
      index('observations_assignee_idx').on(
        table.tenantId,
        table.projectId,
        table.assigneeOrgId,
        table.status,
      ),
      index('observations_location_idx').on(table.tenantId, table.projectId, table.locationNodeId),
      check('observations_type_valid', inList(table.obsType, OBSERVATION_TYPES)),
      check('observations_category_valid', inList(table.category, OBSERVATION_CATEGORIES)),
      check('observations_risk_valid', inList(table.riskRating, RISK_RATINGS)),
      check(
        'observations_condition_rated',
        sql`${table.obsType} <> 'unsafe_condition' or ${table.riskRating} is not null`,
      ),
      check('observations_status_valid', inList(table.status, OBSERVATION_STATUSES)),
      check(
        'observations_assigned',
        sql`(${table.status} = 'open') = (${table.assigneeOrgId} is null)`,
      ),
      check(
        'observations_done',
        sql`${table.status} not in ('action_done', 'closed') or ${table.doneBy} is not null`,
      ),
      check(
        'observations_closed',
        sql`(${table.status} = 'closed') = (${table.closedBy} is not null)`,
      ),
      // Nobody closes their own corrective action.
      check(
        'observations_not_self_closed',
        sql`${table.closedBy} is null or (${table.closedBy} <> ${table.doneBy} and ${table.closedBy} is distinct from ${table.assigneeUserId})`,
      ),
      pgPolicy('tenant_project_scope', {
        as: 'permissive',
        for: 'all',
        to: appRole,
        using: scope,
        withCheck: scope,
      }),
    ];
  },
).enableRLS();

/** The labourer a foreman reported for. Only the raiser's company reads it. */
export const observationReporters = pgTable(
  'observation_reporters',
  {
    id: uuid('id').primaryKey(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    observationId: uuid('observation_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    employerOrgId: uuid('employer_org_id').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'observation_reporters_observation_fk',
      columns: [table.tenantId, table.projectId, table.observationId, table.ownerOrgId],
      foreignColumns: [
        observations.tenantId,
        observations.projectId,
        observations.id,
        observations.ownerOrgId,
      ],
    }),
    unique('observation_reporters_one_uq').on(table.tenantId, table.observationId),
    unique('observation_reporters_project_uq').on(table.tenantId, table.projectId, table.id),
    ...grtPolicies(table, REPORTER_RECORD_TYPE),
    ...holderWrites('observation_reporters', table.ownerOrgId),
    holderReads('observation_reporters', table.ownerOrgId),
  ],
).enableRLS();
