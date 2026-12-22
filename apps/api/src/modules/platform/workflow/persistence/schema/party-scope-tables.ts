import { sql } from 'drizzle-orm';
import { foreignKey, index, pgPolicy, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { currentTenantId } from '../../../../../platform/database/schema/current-tenant.js';
import { tenantIdColumn } from '../../../../../platform/database/schema/common.js';
import { projects } from '../../../../../platform/database/schema/projects.js';
import { currentProjectId, pmWorkflowDefiner, tenantProjectScope } from './scope.js';

/**
 * The contract membership table the CON class policy reads (ADR-0005 Amendment 4). Its GRT
 * counterpart, `record_party_grant`, belongs to `platform/grants`.
 *
 * PROVISIONAL (registered as such in the table-class registry). The contracts slice owns this table
 * and the SECURITY DEFINER functions that write it. It is added here, read-only for the runtime
 * role, because the class policies of the workflow tables cannot be created or tested without it.
 *
 * WSH: readable within the project, so a class policy can look up the caller's own membership.
 * The runtime role has SELECT only; tests and the contracts slice's writers insert.
 */

/** A participant is a party to one contract (CON). */
export const contractParty = pgTable(
  'contract_party',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    contractId: uuid('contract_id').notNull(),
    participantId: uuid('participant_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('contract_party_uq').on(table.tenantId, table.contractId, table.participantId),
    index('contract_party_participant_idx').on(table.tenantId, table.participantId),
    foreignKey({
      name: 'contract_party_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
    // The work-item functions check that the caller is on the contract before they act (R10).
    pgPolicy('definer_read', {
      as: 'permissive',
      for: 'select',
      to: pmWorkflowDefiner,
      using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    }),
  ],
).enableRLS();
