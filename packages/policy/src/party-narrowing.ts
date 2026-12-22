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

/** Party types and their class (spec 01 3.7). A test keeps this equal to the spec table. */
export const PARTY_TYPE_CLASSES: Readonly<Record<string, PartyClassId>> = {
  developer: 'developer',
  pmc: 'developer',
  cost_consultant: 'developer',
  lead_consultant: 'consultant',
  mep_consultant: 'consultant',
  design_subconsultant: 'consultant',
  supervision_consultant: 'consultant',
  enabling_contractor: 'contractor',
  main_contractor: 'contractor',
  nominated_subcontractor: 'subcontractor',
  domestic_subcontractor: 'subcontractor',
  supplier: 'supplier',
  manpower_agency: 'supplier',
  testing_lab: 'verifier',
  tpi_agency: 'verifier',
  commissioning_agent: 'verifier',
  authority: 'authority',
  master_developer: 'authority',
  insurer_broker: 'financier',
  bonding_bank: 'financier',
  hotel_operator: 'verifier',
  fm_operator: 'operator',
};

/**
 * Types that spec 01 3.7 marks "none": they hold their whole class ceiling. Every other type needs
 * a `PARTY_TYPE_NARROWING` entry, and until it has one it gets nothing under a ceiling.
 */
export const UNNARROWED_PARTY_TYPES: ReadonlySet<string> = new Set([
  'developer',
  'pmc',
  'lead_consultant',
  'mep_consultant',
  'main_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
  'supplier',
  'commissioning_agent',
]);
