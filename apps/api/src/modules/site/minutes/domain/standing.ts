import type { NoCopyReason } from '@pm/contracts';

/** How a company stands on the project now: what decides whether it can be given a record. */
export type Standing = 'active' | NoCopyReason;

export interface Company {
  readonly organisationId: string;
  readonly standing: Standing;
  readonly hasLogin: boolean;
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
  const companies = new Map<string, Company>();
  for (const place of places) {
    const found = companies.get(place.organisationId);
    const standing = standingOf(place);
    const better = !found || ORDER.indexOf(standing) < ORDER.indexOf(found.standing);
    companies.set(place.organisationId, {
      organisationId: place.organisationId,
      standing: better ? standing : found.standing,
      hasLogin: (found?.hasLogin ?? false) || place.accessMode === 'user',
      partyTypes: [...(found?.partyTypes ?? []), ...(standing === 'left' ? [] : [place.partyType])],
    });
  }
  return companies;
}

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
    if (!company?.hasLogin) continue;
    if (company.standing === 'active') given.add(organisationId);
    else withheld.push({ organisationId, reason: company.standing });
  }
  return { given, withheld };
}

export const isReader = (company: Company, readers: readonly string[]): boolean =>
  company.partyTypes.some((type) => readers.includes(type));
