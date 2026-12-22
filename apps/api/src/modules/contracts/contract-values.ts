import { CONTRACTING_ROLES, type ContractRole } from '@pm/contracts';

/** The closed sets of the contract tables come from `@pm/contracts`; the money rules are the API's. */
export {
  CONTRACT_FORMS,
  CONTRACT_KINDS,
  CONTRACT_ROLES,
  CONTRACTING_ROLES,
  type ContractForm,
  type ContractKind,
  type ContractRole,
  DELEGATED_ROLES,
  PRICING_BASES,
  type PricingBasis,
} from '@pm/contracts';

/** The roles that read a contract's money in R1 (RULINGS §14, L-062). */
export const MONEY_SIDE_ROLES: readonly ContractRole[] = CONTRACTING_ROLES;

/** The role that records the contract value. */
export const MONEY_WRITER_ROLE: ContractRole = 'employer';
