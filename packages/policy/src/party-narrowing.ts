import type { PartyClassId, Permission } from './generated/catalogue.js';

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

/**
 * Narrowing by party type id (`Principal.partyTypeId`). Empty by default: party
 * types arrive with a later spec 01 change, so adding them is a data change.
 */
export const PARTY_TYPE_NARROWING: Readonly<Record<string, PartyTypeNarrowing>> = {};
