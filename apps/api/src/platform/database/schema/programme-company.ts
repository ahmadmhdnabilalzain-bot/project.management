/**
 * The own-company view in row security (design programme.md §5). A restrictive policy: a row of the
 * programme reaches the company it belongs to, the company that owns the programme, and the client
 * and consultant parties. A transaction that names no company reaches nothing.
 */
import { sql } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy } from 'drizzle-orm/pg-core';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';

/** Parties that read the whole programme. A new kind of party is limited until it is added here. */
export const WHOLE_PROGRAMME_PARTIES = [
  'developer',
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'mep_consultant',
  'design_subconsultant',
  'supervision_consultant',
] as const;

const parties = sql.raw(WHOLE_PROGRAMME_PARTIES.map((party) => `'${party}'`).join(', '));

/** Asked once for the statement, not once for each row: it reads nothing of the row. */
const readsTheWhole = sql`(select exists (select 1 from programme o where o.tenant_id = ${currentTenantId} and o.project_id = ${currentProjectId} and o.owner_org_id = ${currentPartyOrgId}) or exists (select 1 from participants r where r.tenant_id = ${currentTenantId} and r.project_id = ${currentProjectId} and r.organisation_id = ${currentPartyOrgId} and r.party_type in (${parties}) and r.status in ('active', 'suspended') and r.deleted_at is null))`;

export const companyRowsPolicy = (company: AnyPgColumn) => {
  const admitted = sql`${company} = ${currentPartyOrgId} or ${readsTheWhole}`;
  return pgPolicy('programme_company', {
    as: 'restrictive',
    for: 'all',
    to: ['pm_app'],
    using: admitted,
    withCheck: admitted,
  });
};
