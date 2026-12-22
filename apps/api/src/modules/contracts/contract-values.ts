/** The closed sets of the contract tables. The CHECK constraints and the types come from here. */

export const CONTRACT_KINDS = ['main', 'subcontract', 'consultancy', 'supply', 'other'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

export const CONTRACT_FORMS = ['fidic_red', 'fidic_yellow', 'fidic_silver_epc', 'bespoke'] as const;
export type ContractForm = (typeof CONTRACT_FORMS)[number];

export const PRICING_BASES = ['lump_sum', 'measured'] as const;
export type PricingBasis = (typeof PRICING_BASES)[number];

/** The two parties to the contract. They are set when it is created and never removed. */
export const CONTRACTING_ROLES = ['employer', 'contractor'] as const;

export const CONTRACT_ROLES = [
  ...CONTRACTING_ROLES,
  'engineer',
  'pmc',
  'pqs',
  'administrator',
] as const;
export type ContractRole = (typeof CONTRACT_ROLES)[number];

/** The roles that can hold a delegation and an approval limit. */
export const DELEGATED_ROLES = ['pmc', 'pqs'] as const;

/** The roles that read a contract's money in R1 (RULINGS §14, L-062). */
export const MONEY_SIDE_ROLES: readonly ContractRole[] = CONTRACTING_ROLES;

/** The role that records the contract value. */
export const MONEY_WRITER_ROLE: ContractRole = 'employer';
