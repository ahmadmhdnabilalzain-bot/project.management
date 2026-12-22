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

/**
 * Permissions of its class that a party type never holds, whatever its narrowing says (spec 01
 * 3.7). PMC and cost consultant act for the client inside the developer class, but are consultants,
 * so they never read a contract value.
 */
export const PARTY_TYPE_EXCLUSIONS: Readonly<Record<string, readonly Permission[]>> = {
  pmc: ['contract:view_value'],
  cost_consultant: ['contract:view_value'],
};
