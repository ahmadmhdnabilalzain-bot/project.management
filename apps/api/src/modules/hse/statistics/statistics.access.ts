/**
 * Whose hours and figures a company reads and writes (design `04-hse-incidents.md` §6.2). A
 * subcontractor has no login (L-061), so the site's one main contractor enters its hours.
 */
import type { ProjectCompany } from './statistics.repository.js';

/** The party types that read every company's figures one by one. */
const OVERSEES = new Set([
  'developer',
  'pmc',
  'lead_consultant',
  'mep_consultant',
  'supervision_consultant',
  'main_contractor',
]);

/** The project's main contractor, where exactly one is active. */
function siteContractor(companies: readonly ProjectCompany[]): string | null {
  const [only, ...others] = companies.filter(
    (company) => company.partyType === 'main_contractor' && company.status === 'active',
  );
  return only && others.length === 0 ? only.organisationId : null;
}

/** The companies whose hours `organisationId` enters and reads. */
export function hoursOf(
  companies: readonly ProjectCompany[],
  organisationId: string,
): ReadonlySet<string> {
  const own = companies.filter((company) => company.organisationId === organisationId);
  if (own.length === 0) return new Set();
  // A company with a login under any appointment enters its own hours under every one.
  const withLogin = new Set(
    companies
      .filter((company) => company.accessMode !== 'record_only')
      .map((company) => company.organisationId),
  );
  const others =
    siteContractor(companies) === organisationId
      ? companies.filter((company) => !withLogin.has(company.organisationId))
      : [];
  return new Set([...own, ...others].map((company) => company.organisationId));
}

/** Whether `organisationId` reads every company's figures. */
export const oversees = (companies: readonly ProjectCompany[], organisationId: string): boolean =>
  companies.some(
    (company) => company.organisationId === organisationId && OVERSEES.has(company.partyType),
  );
