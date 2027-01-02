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
  /**
   * The kinds of its places with a login that give it its standing. A reader that is given a copy
   * is so by an active place; a suspended one is only named as held back.
   */
  readonly partyTypes: readonly string[];
  /** The kinds of its suspended places with a login, whatever its standing. */
  readonly suspendedPartyTypes: readonly string[];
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

const best = (places: readonly Place[]): Standing =>
  places
    .map(standingOf)
    .reduce((found, next) => (ORDER.indexOf(next) < ORDER.indexOf(found) ? next : found), 'left');

/**
 * The places with a login decide for a company that has one: a place without a login never makes
 * a stopped company take part. Once all its places with a login have ended, a company that still
 * has a place without one is a company without a login (L-061).
 */
function companyOf(organisationId: string, places: readonly Place[]): Company {
  const signsIn = places.filter((place) => place.accessMode === 'user');
  const without = places.filter((place) => place.accessMode !== 'user');
  const login = best(signsIn);
  const usesLogin = signsIn.length > 0 && (login !== 'left' || best(without) === 'left');
  const standing = usesLogin ? login : best(without);
  return {
    organisationId,
    standing,
    hasLogin: usesLogin && standing !== 'left',
    hadLogin: signsIn.length > 0,
    partyTypes:
      standing === 'left'
        ? []
        : signsIn.filter((p) => standingOf(p) === standing).map((p) => p.partyType),
    suspendedPartyTypes: signsIn
      .filter((p) => standingOf(p) === 'suspended')
      .map((p) => p.partyType),
  };
}

/** One company per organisation, from every place it has or had on the project. */
export function companiesOf(places: readonly Place[]): ReadonlyMap<string, Company> {
  const byCompany = new Map<string, Place[]>();
  for (const place of places) {
    const found = byCompany.get(place.organisationId);
    if (found) found.push(place);
    else byCompany.set(place.organisationId, [place]);
  }
  return new Map([...byCompany].map(([id, own]) => [id, companyOf(id, own)]));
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
