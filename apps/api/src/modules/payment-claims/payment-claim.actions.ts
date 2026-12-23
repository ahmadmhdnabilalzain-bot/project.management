/** What a person may do to a claim now. The commands decide again. */
import {
  PAYMENT_CLAIM_ACTIONS,
  type PaymentClaimAction,
  type PaymentClaimStage,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { CLAIM_STEPS, correctable, permissionOf, type TakenStep } from './domain/claim-steps.js';
import type { ContractOfClaim, StoredClaim } from './payment-claim.repository.js';

/** Whether the company holds that place on the claim's contract. */
export function holds(
  onContract: ContractOfClaim | undefined,
  claim: StoredClaim,
  place: 'contractor' | 'engineer' | 'employer',
  orgId: string,
): boolean {
  if (place === 'contractor') return claim.ownerOrgId === orgId;
  if (place === 'employer') return onContract?.employer?.organisationId === orgId;
  return onContract?.engineers.some((engineer) => engineer.organisationId === orgId) ?? false;
}

export interface ActingPerson {
  readonly orgId: string;
  readonly may: (permission: Permission) => boolean;
}

export function actionsFor(
  person: ActingPerson,
  claim: StoredClaim,
  onContract: ContractOfClaim | undefined,
  steps: readonly TakenStep[],
): PaymentClaimAction[] {
  return PAYMENT_CLAIM_ACTIONS.filter((action) => {
    if (action === 'correct') {
      const wrong = correctable(steps);
      const permission = wrong && permissionOf(wrong.kind);
      return (
        wrong?.actorOrgId === person.orgId && permission !== undefined && person.may(permission)
      );
    }
    const rule = CLAIM_STEPS[action];
    return (
      rule.from.includes(claim.stage as PaymentClaimStage) &&
      holds(onContract, claim, rule.by, person.orgId) &&
      person.may(rule.permission)
    );
  });
}
