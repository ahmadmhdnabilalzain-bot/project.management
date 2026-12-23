import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy, pgRole } from 'drizzle-orm/pg-core';
import { currentTenantId } from '../../../../../platform/database/schema/current-tenant.js';
import {
  currentParticipantId,
  currentPartyOrgId,
  currentProjectId,
} from '../../../../../platform/database/schema/current-scope.js';

export { currentPartyOrgId, currentProjectId };

// The settings are bound by `withScope` (src/platform/database/scope-transaction.ts); the helper
// expressions come from the shared scope platform so there is one definition of each.

/** The runtime role. Policies are bound to it explicitly (`TO pm_app`), never to PUBLIC. */
export const pmApp = pgRole('pm_app').existing();
/** Reads due timers across tenants and nothing else (ADR-0014 D4). */
export const pmTimer = pgRole('pm_timer').existing();
/** Owner of the work-item functions (leader ruling R10): NOLOGIN, no other privilege. */
export const pmWorkflowDefiner = pgRole('pm_workflow_definer').existing();

interface ScopedColumns {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

/**
 * The PERMISSIVE policy every project-scoped table has: the row belongs to the tenant and
 * the project the transaction is bound to. The class policies below are RESTRICTIVE, so
 * they AND with it; no policy anywhere contains OR.
 */
export const tenantProjectScope = (table: ScopedColumns) =>
  pgPolicy('tenant_project_scope', {
    as: 'permissive',
    for: 'all',
    to: pmApp,
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
    withCheck: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
  });

/**
 * `workflow_instance_submitters` reads who sent an instance, for the notification planner. The
 * definer binds no organisation, so it needs a policy of its own; CON instances emit no event.
 */
export const submitterDefinerPolicy = (table: ScopedColumns) =>
  pgPolicy('submitter_definer_read', {
    as: 'permissive',
    for: 'select',
    to: pmWorkflowDefiner,
    using: sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`,
  });

/**
 * GRT: the caller's organisation holds a grant on the record the row belongs to.
 * `record_party_grant` is itself project-scoped, so the sub-select is bounded by RLS too.
 */
export const grantedToCallerOrganisation = (table: {
  readonly tenantId: AnyPgColumn;
  readonly recordType: AnyPgColumn;
  readonly recordId: AnyPgColumn;
}): SQL =>
  sql`exists (select 1 from record_party_grant g where g.tenant_id = ${table.tenantId} and g.record_type = ${table.recordType} and g.record_id = ${table.recordId} and g.org_id = ${currentPartyOrgId})`;

/**
 * CON: the caller's participant is a member of the contract the row belongs to and still takes part
 * in the project, `active` or `suspended` with a login. A removed, invited or deleted party keeps its
 * membership row and loses the rows.
 */
export const memberOfContract = (table: {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
}): SQL =>
  sql`exists (select 1 from contract_party cp join participants p on p.tenant_id = cp.tenant_id and p.id = cp.participant_id where cp.tenant_id = ${table.tenantId} and cp.contract_id = ${table.contractId} and cp.participant_id = ${currentParticipantId} and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)`;

export const grtClassPolicy = (table: Parameters<typeof grantedToCallerOrganisation>[0]) =>
  pgPolicy('grt_record_grant', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: grantedToCallerOrganisation(table),
    withCheck: grantedToCallerOrganisation(table),
  });

export const conClassPolicy = (table: Parameters<typeof memberOfContract>[0]) =>
  pgPolicy('con_contract_party', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: memberOfContract(table),
    // A suspended party reads and takes no new action; a system job still writes for it.
    withCheck: sql`${memberOfContract(table)} and (select public.con_caller_may_write())`,
  });
