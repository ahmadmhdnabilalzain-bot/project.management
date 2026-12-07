import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { currentTenantId } from '../../../../../platform/database/schema/current-tenant.js';
import { tenantIdColumn } from '../../../../../platform/database/schema/common.js';
import { projects } from '../../../../../platform/database/schema/projects.js';
import { currentProjectId, pmWorkflowDefiner, tenantProjectScope } from './scope.js';

/**
 * The two membership tables the GRT and CON class policies read (ADR-0005 Amendments 2 and 4).
 *
 * PROVISIONAL (registered as such in the table-class registry). The party catalogue slice owns these tables and the SECURITY DEFINER functions
 * that write them. They are added here, read-only for the runtime role, because the class
 * policies of the workflow tables cannot be created or tested without them. When the catalogue
 * slice lands it replaces this definition (same names, same columns for the policy to read)
 * and adds the writers; no workflow code changes.
 *
 * Both are WSH: readable within the project, so a class policy can look up the caller's own
 * membership. The runtime role has SELECT only; tests and the catalogue's writers insert.
 */

/** An organisation holds a grant on one record (GRT). */
export const recordPartyGrant = pgTable(
  'record_party_grant',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    partyOrgId: uuid('party_org_id').notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('record_party_grant_uq').on(
      table.tenantId,
      table.recordType,
      table.recordId,
      table.partyOrgId,
    ),
    index('record_party_grant_org_idx').on(table.tenantId, table.partyOrgId),
    foreignKey({
      name: 'record_party_grant_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    tenantProjectScope(table),
  ],
).enableRLS();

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
