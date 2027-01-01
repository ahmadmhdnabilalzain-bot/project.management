/**
 * Whether the owner has to decide a deviation (design variations-and-deviations §4.3). Pure: the
 * caller reads the main contract's policy and, where the cost falls on that contract, the price.
 * Anything unknown sends the item to the owner.
 */
import type { DeviationSeverity, DeviationSourceKind } from '@pm/contracts';

export interface DeviationOwnerPolicy {
  readonly currency: string;
  readonly engineerAuthorityMinor: bigint | null;
  readonly ownerReservedDeviationSeverities: readonly DeviationSeverity[];
  readonly ownerApprovalAlways: boolean;
}

export interface DeviationOwnerInput {
  /** `null` when the contract has no policy. */
  readonly policy: DeviationOwnerPolicy | null;
  readonly sourceKind: DeviationSourceKind;
  readonly severity: DeviationSeverity;
  readonly affectsAuthorityApproval: boolean;
  readonly hasCost: boolean;
  /** Signed: a saving is negative. `null` when it cannot be read. */
  readonly costImpact: { readonly amountMinor: bigint; readonly currency: string } | null;
}

export function ownerRequiredForDeviation(input: DeviationOwnerInput): boolean {
  const { policy, severity, sourceKind } = input;
  if (policy === null || policy.ownerApprovalAlways) return true;
  if (severity === 'critical' || policy.ownerReservedDeviationSeverities.includes(severity)) {
    return true;
  }
  // The owner's approved drawings are at stake, or the owner shares in the saving.
  if (input.affectsAuthorityApproval || sourceKind === 'value_engineering') return true;
  return input.hasCost && exceedsAuthority(input.costImpact, policy);
}

/** A saving counts by its size. An amount that cannot be compared is above the authority. */
function exceedsAuthority(
  cost: DeviationOwnerInput['costImpact'],
  { engineerAuthorityMinor: authority, currency }: DeviationOwnerPolicy,
): boolean {
  if (cost === null || authority === null || cost.currency !== currency) return true;
  const size = cost.amountMinor < 0n ? -cost.amountMinor : cost.amountMinor;
  return size > authority;
}
