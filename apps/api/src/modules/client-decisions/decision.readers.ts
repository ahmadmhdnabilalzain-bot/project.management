/** Which companies read a decision once it is sent, and as what (design §2.9). */
import type { PartyType } from '@pm/contracts';
import type { GrantRole } from '../../platform/grants/index.js';
import type { Decision } from './decision.model.js';

/** Every company of these party types on the project sees what is asked of the client. */
export const OVERSIGHT_PARTY_TYPES: readonly PartyType[] = [
  'developer',
  'pmc',
  'lead_consultant',
  'supervision_consultant',
];

export interface DecisionOversight {
  /** Companies of an oversight party type. */
  readonly overseers: readonly string[];
  /** Main contractors that appointed the affected company. */
  readonly employers: readonly string[];
  /** Companies on record without a sign-in (L-061): there is nothing to share with them. */
  readonly withoutLogin: ReadonlySet<string>;
}

/** One grant per company. The company that raised the decision already holds its own. */
export function decisionReaders(
  decision: Pick<Decision, 'ownerOrgId' | 'addressedOrgId' | 'affectedOrgId'>,
  { overseers, employers, withoutLogin }: DecisionOversight,
): ReadonlyMap<string, GrantRole> {
  const copies = [decision.affectedOrgId, ...overseers, ...employers];
  const readers = new Map<string, GrantRole>(copies.map((orgId) => [orgId, 'copy']));
  readers.set(decision.addressedOrgId, 'addressee');
  readers.delete(decision.ownerOrgId);
  for (const orgId of withoutLogin) readers.delete(orgId);
  return readers;
}
