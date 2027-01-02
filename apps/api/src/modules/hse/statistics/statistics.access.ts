/**
 * Whose hours and figures a company reads and writes, and whose hours the project's rates need
 * (design `04-hse-incidents.md` §3.11 and §6.2). A company without a login (L-061) has its hours
 * entered by the main contractor it works for.
 */
import { PARTY_TYPE_CLASS } from '../../../platform/database/schema/tenancy-enums.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ProjectCompany, StatisticsRepository } from './statistics.repository.js';

const classOf = (company: ProjectCompany): string =>
  PARTY_TYPE_CLASS[company.partyType as keyof typeof PARTY_TYPE_CLASS];

/** The client side and the consultants read every company's figures one by one. */
const OVERSEES = new Set(['developer', 'consultant']);

/**
 * Companies with people who work on the site. Only their hours can be entered: the client side and
 * the consultants hold no right to enter any.
 */
const hasWorkforce = (company: ProjectCompany): boolean =>
  ['contractor', 'subcontractor'].includes(classOf(company)) ||
  company.partyType === 'manpower_agency';

/** The active main contractors. */
const mainContractors = (companies: readonly ProjectCompany[]) =>
  companies.filter(
    (company) => company.partyType === 'main_contractor' && company.status === 'active',
  );

/**
 * The companies whose hours `organisationId` enters and reads: its own, and those without a login
 * that work for it. Where the project has one main contractor, they all do; with several, the
 * contract says which one.
 */
export async function hoursOf(
  tx: TenantTransaction,
  repository: Pick<StatisticsRepository, 'employedBy'>,
  companies: readonly ProjectCompany[],
  organisationId: string,
): Promise<ReadonlySet<string>> {
  const own = companies.filter((company) => company.organisationId === organisationId);
  if (own.length === 0) return new Set();
  const reached = new Set([organisationId]);
  const mains = mainContractors(companies);
  const mine = mains.find((company) => company.organisationId === organisationId);
  if (!mine) return reached;
  const isOnly = mains.length === 1;
  const employed = isOnly
    ? new Set<string>()
    : await repository.employedBy(
        tx,
        own.map((company) => company.participantId),
      );
  // A company with a login under any appointment enters its own hours under every one.
  const withLogin = new Set(
    companies
      .filter((company) => company.accessMode !== 'record_only')
      .map((company) => company.organisationId),
  );
  for (const company of companies) {
    const worksForMe = isOnly || employed.has(company.participantId);
    if (worksForMe && !withLogin.has(company.organisationId)) reached.add(company.organisationId);
  }
  return reached;
}

/** Whether `organisationId` reads every company's figures. */
export const oversees = (companies: readonly ProjectCompany[], organisationId: string): boolean =>
  companies.some(
    (company) => company.organisationId === organisationId && OVERSEES.has(classOf(company)),
  );

interface Dated {
  readonly organisationId: string;
  readonly month: string;
}

/**
 * The companies whose confirmed hours a month needs: every active company with a workforce, every
 * company with a case, and every company with a near miss whose hours can be entered.
 */
export function requiredFor(
  companies: readonly ProjectCompany[],
  cases: readonly Dated[],
  nearMisses: readonly Dated[],
): (month: string) => ReadonlySet<string> {
  const active = companies.filter((one) => one.status === 'active' && hasWorkforce(one));
  const workforce = new Set(companies.filter(hasWorkforce).map((one) => one.organisationId));
  const without = new Set(
    companies.map((one) => one.organisationId).filter((id) => !workforce.has(id)),
  );
  return (month) =>
    new Set([
      ...active.map((company) => company.organisationId),
      ...cases.filter((one) => one.month === month).map((one) => one.organisationId),
      ...nearMisses
        .filter((one) => one.month === month && !without.has(one.organisationId))
        .map((one) => one.organisationId),
    ]);
}

/** The companies behind the rows of one month. */
const companiesIn = (rows: readonly Dated[], month: string): string[] => [
  ...new Set(rows.filter((row) => row.month === month).map((row) => row.organisationId)),
];

/**
 * Whether the project total may be shown to a company that does not read every company. In every
 * month the hours of at least three companies are in it, and no single company that the reader
 * cannot see could be worked out by subtraction, from the hours or from the incidents. An incident
 * reporter without hours (a consultant) is no cover for another company's hours.
 */
export function totalHidesOthers(
  months: readonly string[],
  rows: { readonly hours: readonly Dated[]; readonly incidents: readonly Dated[] },
  seen: ReadonlySet<string>,
): boolean {
  const unseen = (companies: readonly string[]) => companies.filter((id) => !seen.has(id)).length;
  return months.every((month) => {
    const withHours = companiesIn(rows.hours, month);
    const anyRow = companiesIn([...rows.hours, ...rows.incidents], month);
    return withHours.length >= 3 && unseen(withHours) !== 1 && unseen(anyRow) !== 1;
  });
}
