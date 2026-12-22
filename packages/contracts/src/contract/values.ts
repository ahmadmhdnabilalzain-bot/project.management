/** The closed sets of the contract register. The database CHECK constraints are built from these. */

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
export type DelegatedRole = (typeof DELEGATED_ROLES)[number];
