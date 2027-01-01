import type { NoCopyReason } from '@pm/contracts';

/** How a company stands on the project now: what decides whether it can be given a record. */
export type Standing = 'active' | NoCopyReason;

export interface Company {
  readonly organisationId: string;
  readonly standing: Standing;
  /** A login on the places it stands in now: what decides who can be asked and shared with. */
  readonly hasLogin: boolean;
  /** A login on any place it has or had: counts only for naming a copy that was held back. */
  readonly hadLogin: boolean;
  /** The party types of its places that are not ended. */
  readonly partyTypes: readonly string[];
}

export interface Place {
  readonly organisationId: string;
  readonly partyType: string;
  readonly status: string;
  readonly accessMode: string;
  readonly deleted: boolean;
}

const ORDER: readonly Standing[] = ['active', 'suspended', 'not_joined', 'left'];

const standingOf = ({ status, deleted }: Place): Standing => {
  if (deleted) return 'left';
  if (status === 'active' || status === 'suspended') return status;
  return status === 'invited' ? 'not_joined' : 'left';
};

/** One company per organisation, from every place it has or had: the best of them counts. */
export function companiesOf(places: readonly Place[]): ReadonlyMap<string, Company> {
  const byCompany = new Map<string, Place[]>();
  for (const place of places) {
    byCompany.set(place.organisationId, [...(byCompany.get(place.organisationId) ?? []), place]);
  }
  return new Map([...byCompany].map(([id, own]) => [id, companyOf(id, own)]));
}

function companyOf(organisationId: string, places: readonly Place[]): Company {
  const standing = ORDER[Math.min(...places.map((place) => ORDER.indexOf(standingOf(place))))];
  if (standing === undefined) throw new Error('A company has at least one place.');
  const login = (place: Place) => place.accessMode === 'user';
  return {
    organisationId,
    standing,
    hasLogin: standing !== 'left' && places.some((p) => standingOf(p) === standing && login(p)),
    hadLogin: places.some(login),
    partyTypes: places
      .filter((place) => standingOf(place) !== 'left')
      .map((place) => place.partyType),
  };
}

/** Whether a record is meant to reach the company: now, or once what holds it back is over. */
export const expectsCopy = (company: Company): boolean =>
  company.standing === 'active' ? company.hasLogin : company.hadLogin;

/** Whether a held-back copy can be given: the company is active and has a login now. */
export const mayTakeCopy = (company: Company | undefined): boolean =>
  company?.standing === 'active' && company.hasLogin;

/** A company with a login that is to have a copy, and why it cannot have it now. */
export interface Withheld {
  readonly organisationId: string;
  readonly reason: NoCopyReason;
}

export function splitByStanding(
  organisationIds: Iterable<string>,
  companies: ReadonlyMap<string, Company>,
): { readonly given: ReadonlySet<string>; readonly withheld: readonly Withheld[] } {
  const given = new Set<string>();
  const withheld: Withheld[] = [];
  for (const organisationId of new Set(organisationIds)) {
    const company = companies.get(organisationId);
    if (!company || !expectsCopy(company)) continue;
    if (company.standing === 'active') given.add(organisationId);
    else withheld.push({ organisationId, reason: company.standing });
  }
  return { given, withheld };
}

export const isReader = (company: Company, readers: readonly string[]): boolean =>
  company.partyTypes.some((type) => readers.includes(type));
