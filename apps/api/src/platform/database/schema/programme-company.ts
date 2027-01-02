/**
 * The own-company view in row security (design programme.md §5), all restrictive. A row of the
 * programme is read by the company it belongs to, the company that owns the programme, and the
 * client and consultant parties; its content is written by the owner only. A transaction that names
 * no company reaches nothing.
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

/** Both are asked once for the statement, not once for each row: they read nothing of the row. */
const ownsTheProgramme = sql`exists (select 1 from programme o where o.tenant_id = ${currentTenantId} and o.project_id = ${currentProjectId} and o.owner_org_id = ${currentPartyOrgId})`;
const isOwner = sql`(select ${ownsTheProgramme})`;
const readsTheWhole = sql`(select case when ${ownsTheProgramme} then true else exists (select 1 from participants r where r.tenant_id = ${currentTenantId} and r.project_id = ${currentProjectId} and r.organisation_id = ${currentPartyOrgId} and r.party_type in (${parties}) and r.status in ('active', 'suspended') and r.deleted_at is null) end)`;

/** A CASE, as the other either-or policies are written: a policy never uses OR (R9). */
const admitted = (company: AnyPgColumn) =>
  sql`case when ${company} = ${currentPartyOrgId} then true else ${readsTheWhole} end`;

const restrictive = { as: 'restrictive' as const, to: ['pm_app'] };

/** Rows each company reads and writes for itself: the weekly commitments. */
export const companyRowsPolicy = (company: AnyPgColumn) =>
  pgPolicy('programme_company', {
    ...restrictive,
    for: 'all',
    using: admitted(company),
    withCheck: admitted(company),
  });

/**
 * A row names the company that wrote it down, truthfully, and a company does not remove what another
 * recorded for it. The programme's owner removes any row of its own.
 */
export const recorderPolicies = (company: AnyPgColumn, recorder: AnyPgColumn) => [
  pgPolicy('programme_recorder_insert', {
    ...restrictive,
    for: 'insert',
    withCheck: sql`${recorder} = ${currentPartyOrgId}`,
  }),
  pgPolicy('programme_recorder_delete', {
    ...restrictive,
    for: 'delete',
    using: sql`case when ${recorder} = ${currentPartyOrgId} then true when ${company} <> ${currentPartyOrgId} then true else ${isOwner} end`,
  }),
];

/** Rows a company may read of the programme another one writes. */
export const companyReadPolicy = (company: AnyPgColumn) =>
  pgPolicy('programme_company', { ...restrictive, for: 'select', using: admitted(company) });

const isActiveMainContractor = sql`exists (select 1 from participants r where r.tenant_id = ${currentTenantId} and r.project_id = ${currentProjectId} and r.organisation_id = ${currentPartyOrgId} and r.party_type = 'main_contractor' and r.access_mode = 'user' and r.status in ('active', 'suspended') and r.deleted_at is null)`;

/** A programme is started by a main contractor of the project, in its own name. */
export const ownStartPolicy = (owner: AnyPgColumn) =>
  pgPolicy('programme_start', {
    ...restrictive,
    for: 'insert',
    withCheck: sql`${owner} = ${currentPartyOrgId} and ${isActiveMainContractor}`,
  });

/** The calendars the programme writes are its content too; other kinds have their own writers. */
export const scheduleCalendarPolicies = (kind: AnyPgColumn) => {
  const allowed = sql`case when ${kind} = 'schedule' then ${isOwner} else true end`;
  return [
    pgPolicy('programme_calendar_insert', { ...restrictive, for: 'insert', withCheck: allowed }),
    pgPolicy('programme_calendar_update', {
      ...restrictive,
      for: 'update',
      using: allowed,
      withCheck: allowed,
    }),
    pgPolicy('programme_calendar_delete', { ...restrictive, for: 'delete', using: allowed }),
  ];
};

/** The content of the programme: only the company that owns it adds, changes or removes. */
export const ownerWritesPolicies = () => [
  pgPolicy('programme_owner_insert', { ...restrictive, for: 'insert', withCheck: isOwner }),
  pgPolicy('programme_owner_update', {
    ...restrictive,
    for: 'update',
    using: isOwner,
    withCheck: isOwner,
  }),
  pgPolicy('programme_owner_delete', { ...restrictive, for: 'delete', using: isOwner }),
];
