import type { MinuteVisibility, PartyType } from '@pm/contracts';
import { type Company, isReader, mayTakeCopy } from './standing.js';

/**
 * Who reads issued minutes without having been invited: the client's side, the lead consultant and
 * the supervision consultant (ledger L-083, RULINGS §32). Reading only. The same list as for
 * submittals.
 */
export const READS_ISSUED_MINUTES = [
  'developer',
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'supervision_consultant',
] as const satisfies readonly PartyType[];

export type MinutesRole = 'addressee' | 'reviewer' | 'copy';

export interface MinutesCompanies {
  /** The company that issues: it holds the originator grant and is never in an audience. */
  readonly issuer: string;
  /** Invited companies with a login. */
  readonly invited: readonly string[];
  /** The client side and main consultants of the project, with a login. */
  readonly readers: readonly string[];
}

export interface AudienceOfItem {
  readonly visibility: MinuteVisibility;
  readonly tagged: readonly string[];
  /** The company asked to act and the company that checks, for an action item. */
  readonly action: { readonly assignee: string; readonly checker: string } | null;
}

/**
 * The companies that are given one item, and as what. A restricted item goes to the companies it
 * names (tagged, acting, checking) and to nobody else; any other also to the invited companies
 * and the readers. One grant per company: acting before checking before being tagged.
 */
export function itemAudience(
  item: AudienceOfItem,
  { issuer, invited, readers }: MinutesCompanies,
): ReadonlyMap<string, MinutesRole> {
  const audience = new Map<string, MinutesRole>();
  const give = (orgId: string, role: MinutesRole): void => {
    if (orgId !== issuer && !audience.has(orgId)) audience.set(orgId, role);
  };
  if (item.action) {
    give(item.action.assignee, 'addressee');
    give(item.action.checker, 'reviewer');
  }
  const open = item.visibility === 'attendees_and_tagged';
  for (const orgId of item.tagged)
    give(orgId, open && invited.includes(orgId) ? 'copy' : 'addressee');
  if (open) {
    for (const orgId of [...invited, ...readers]) give(orgId, 'copy');
  }
  return audience;
}

/** The issued records that name a company beyond having it attend. */
export interface NamedInMinutes {
  readonly items: readonly { readonly taggedOrgIds: readonly string[] }[];
  readonly actions: readonly { readonly assigneeOrgId: string; readonly checkOrgId: string }[];
}

/** What issued minutes say about who was there and whom their items name. */
export interface IssuedCompanies {
  readonly attended: ReadonlySet<string>;
  readonly named: ReadonlySet<string>;
}

export const issuedCompanies = (
  attendees: readonly { readonly organisationId: string }[],
  { items, actions }: NamedInMinutes,
): IssuedCompanies => ({
  attended: new Set(attendees.map((attendee) => attendee.organisationId)),
  named: new Set([
    ...items.flatMap((item) => item.taggedOrgIds),
    ...actions.flatMap((action) => [action.assigneeOrgId, action.checkOrgId]),
  ]),
});

/**
 * Whether a held-back copy can be given now. Given once, it is never given again, so it waits
 * while it would hold less than the company is owed: a company that did not attend waits for its
 * suspended reading place, and one the minutes do not name waits for any reading place.
 */
export function mayBeGivenCopy(
  company: Company | undefined,
  { attended, named }: IssuedCompanies,
): company is Company {
  if (company === undefined || !mayTakeCopy(company)) return false;
  const { organisationId } = company;
  if (attended.has(organisationId) || isReader(company, READS_ISSUED_MINUTES)) return true;
  const readingPlaceSuspended = company.suspendedPartyTypes.some((type) =>
    (READS_ISSUED_MINUTES as readonly string[]).includes(type),
  );
  return !readingPlaceSuspended && named.has(organisationId);
}
