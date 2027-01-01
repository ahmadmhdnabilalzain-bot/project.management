import type { MinuteVisibility, PartyType } from '@pm/contracts';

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
