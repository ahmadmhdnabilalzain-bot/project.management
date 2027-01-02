/**
 * Whether the owner has to approve a variation (design variations-and-deviations §3.5). Pure: the
 * caller reads the contract's policy and the price. Anything unknown sends the item to the owner.
 */
import type { PricingBasis, VariationCause } from '@pm/contracts';

export interface OwnerRulePolicy {
  readonly currency: string;
  readonly engineerAuthorityMinor: bigint | null;
  readonly ownerReservedCauses: readonly VariationCause[];
  readonly ownerApprovalAlways: boolean;
}

export interface OwnerRuleInput {
  /** `null` when the contract has no policy. */
  readonly policy: OwnerRulePolicy | null;
  readonly cause: VariationCause;
  readonly pricingBasis: PricingBasis | null;
  readonly hasCost: boolean;
  readonly price: { readonly amountMinor: bigint; readonly currency: string } | null;
}

/** On a fixed price these need the owner's permission (Civil Transactions Law, Art. 829(2)). */
const FIXED_PRICE_CAUSES: ReadonlySet<VariationCause> = new Set([
  'design_change',
  'scope_change',
  'deviation_ratified',
]);

export function ownerRequired(input: OwnerRuleInput): boolean {
  const { policy, cause, pricingBasis } = input;
  if (policy === null || policy.ownerApprovalAlways) return true;
  if (policy.ownerReservedCauses.includes(cause)) return true;
  if (pricingBasis !== 'measured' && FIXED_PRICE_CAUSES.has(cause)) return true;
  return input.hasCost && exceedsAuthority(input.price, policy);
}

/** A net omission counts by its size. A price that cannot be compared is above the authority. */
function exceedsAuthority(price: OwnerRuleInput['price'], policy: OwnerRulePolicy): boolean {
  const { engineerAuthorityMinor: authority, currency } = policy;
  if (price === null || authority === null || price.currency !== currency) return true;
  const size = price.amountMinor < 0n ? -price.amountMinor : price.amountMinor;
  return size > authority;
}
