import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy, pgRole } from 'drizzle-orm/pg-core';
import { currentTenantId } from '../../../../../platform/database/schema/current-tenant.js';

/**
 * Per-transaction party scope of the workflow tables (ADR-0005 Amendments 2 and 4).
 * `withScope` binds these four settings with `set_config(..., true)`, so a pooled
 * connection never carries one caller's scope into the next request. `NULLIF(..., '')`
 * turns the empty string a finished transaction leaves behind into NULL, so a missing
 * setting compares to NULL and matches no row (fail closed).
 */
export const currentProjectId = sql`nullif(current_setting('app.project_id', true), '')::uuid`;
export const currentPartyOrgId = sql`nullif(current_setting('app.party_org_id', true), '')::uuid`;
export const currentParticipantId = sql`nullif(current_setting('app.participant_id', true), '')::uuid`;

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
 * GRT: the caller's organisation holds a grant on the record the row belongs to.
 * `record_party_grant` is itself project-scoped, so the sub-select is bounded by RLS too.
 */
export const grantedToCallerOrganisation = (table: {
  readonly tenantId: AnyPgColumn;
  readonly recordType: AnyPgColumn;
  readonly recordId: AnyPgColumn;
}): SQL =>
  sql`exists (select 1 from record_party_grant g where g.tenant_id = ${table.tenantId} and g.record_type = ${table.recordType} and g.record_id = ${table.recordId} and g.party_org_id = ${currentPartyOrgId})`;

/** CON: the caller's participant is a member of the contract the row belongs to. */
export const memberOfContract = (table: {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
}): SQL =>
  sql`exists (select 1 from contract_party cp where cp.tenant_id = ${table.tenantId} and cp.contract_id = ${table.contractId} and cp.participant_id = ${currentParticipantId})`;

export const grtClassPolicy = (table: Parameters<typeof grantedToCallerOrganisation>[0]) =>
  pgPolicy('class_grt', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: grantedToCallerOrganisation(table),
    withCheck: grantedToCallerOrganisation(table),
  });

export const conClassPolicy = (table: Parameters<typeof memberOfContract>[0]) =>
  pgPolicy('class_con', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: memberOfContract(table),
    withCheck: memberOfContract(table),
  });
