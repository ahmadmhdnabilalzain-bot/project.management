import { PARTY_CEILINGS, type PartyClassId, type Permission } from './generated/catalogue.js';

/**
 * A party type maps to exactly one party class and may only narrow that class's
 * ceiling (owner ruling L-038). It never widens it: `decide` checks the class
 * ceiling first, then this set.
 */
export interface PartyTypeNarrowing {
  readonly class: PartyClassId;
  /** The only permissions of the class ceiling this type keeps. */
  readonly permissions: readonly Permission[];
}

/** The party types that can sign in, under their class. The API tests hold this to the catalogue. */
const LOGIN_TYPES_BY_CLASS = {
  developer: ['developer', 'pmc', 'cost_consultant'],
  consultant: [
    'lead_consultant',
    'mep_consultant',
    'design_subconsultant',
    'supervision_consultant',
  ],
  contractor: ['main_contractor', 'enabling_contractor'],
  verifier: ['testing_lab', 'tpi_agency', 'commissioning_agent', 'hotel_operator'],
  financier: ['insurer_broker', 'bonding_bank'],
} as const satisfies Partial<Record<PartyClassId, readonly string[]>>;

/** The whole ceiling of the class: the type is known and nothing is taken from it. */
const wholeClass = (partyClass: PartyClassId): PartyTypeNarrowing => ({
  class: partyClass,
  permissions: PARTY_CEILINGS[partyClass],
});

/**
 * Narrowing by party type id (`Principal.partyTypeId`). A type without an entry is refused, so
 * every type that can sign in has one. To narrow a type, replace its entry with its own list.
 */
export const PARTY_TYPE_NARROWING: Readonly<Record<string, PartyTypeNarrowing>> =
  Object.fromEntries(
    (Object.keys(LOGIN_TYPES_BY_CLASS) as (keyof typeof LOGIN_TYPES_BY_CLASS)[]).flatMap(
      (partyClass) =>
        LOGIN_TYPES_BY_CLASS[partyClass].map((type) => [type, wholeClass(partyClass)]),
    ),
  );
