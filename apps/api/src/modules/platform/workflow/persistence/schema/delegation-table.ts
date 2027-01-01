import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantIdColumn } from '../../../../../platform/database/schema/common.js';
import { currentTenantId } from '../../../../../platform/database/schema/current-tenant.js';
import { projects } from '../../../../../platform/database/schema/projects.js';
import {
  currentPartyOrgId,
  currentProjectId,
  pmApp,
  pmWorkflowDefiner,
  tenantProjectScope,
} from './scope.js';

/**
 * A person's steps handed to a colleague for a time (ADR-0014 D2). PRV: private to the company of
 * the two, and to its project. A step of
 * one company is often opened by another, which reads the delegations in force through the definer
 * function `workflow_delegations_in_force` and nothing else.
 */
export const workflowDelegation = pgTable(
  'workflow_delegation',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    delegatorUserId: uuid('delegator_user_id').notNull(),
    delegateUserId: uuid('delegate_user_id').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    templateKey: text('template_key'),
    projectId: uuid('project_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    check('workflow_delegation_dates', sql`${table.startsOn} <= ${table.endsOn}`),
    check('workflow_delegation_not_self', sql`${table.delegatorUserId} <> ${table.delegateUserId}`),
    index('workflow_delegation_in_force_idx').on(
      table.tenantId,
      table.projectId,
      table.ownerOrgId,
      table.endsOn,
    ),
    foreignKey({
      name: 'workflow_delegation_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    pgPolicy('prv_owner_org', {
      as: 'restrictive',
      for: 'all',
      to: pmApp,
      using: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId}`,
    }),
    pgPolicy('definer_scope', {
      as: 'permissive',
      for: 'select',
      to: pmWorkflowDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
