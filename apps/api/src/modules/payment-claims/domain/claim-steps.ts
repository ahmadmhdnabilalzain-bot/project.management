/**
 * Who may take which step of a payment claim, and from where (design section 2). Pure: the service
 * asks it what is allowed, and the database holds only the result.
 */
import type { PaymentClaimAction, PaymentClaimHolder, PaymentClaimStage } from '@pm/contracts';
import type { Permission } from '@pm/policy';

export interface ClaimStepRule {
  readonly from: readonly PaymentClaimStage[];
  readonly to: PaymentClaimStage;
  readonly permission: Permission;
  /** The place on the contract the company must hold. */
  readonly by: PaymentClaimHolder;
  readonly needs?: 'note' | 'dueOn' | 'paidOn';
}

export const CLAIM_STEPS: Readonly<Record<Exclude<PaymentClaimAction, 'correct'>, ClaimStepRule>> =
  {
    submit: {
      from: ['draft'],
      to: 'submitted',
      permission: 'ipc:submit',
      by: 'contractor',
      needs: 'dueOn',
    },
    accept: { from: ['submitted'], to: 'under_review', permission: 'ipc:certify', by: 'engineer' },
    return: {
      from: ['submitted', 'under_review'],
      to: 'returned',
      permission: 'ipc:certify',
      by: 'engineer',
      needs: 'note',
    },
    certify: { from: ['under_review'], to: 'certified', permission: 'ipc:certify', by: 'engineer' },
    approve: {
      from: ['certified'],
      to: 'client_approved',
      permission: 'ipc:approve',
      by: 'employer',
    },
    query: {
      from: ['certified'],
      to: 'client_query',
      permission: 'ipc:approve',
      by: 'employer',
      needs: 'note',
    },
    answer: {
      from: ['client_query'],
      to: 'under_review',
      permission: 'ipc:certify',
      by: 'engineer',
    },
    revise: { from: ['returned'], to: 'draft', permission: 'ipc:submit', by: 'contractor' },
    record_payment: {
      from: ['certified', 'client_approved'],
      to: 'paid',
      permission: 'ipc:submit',
      by: 'contractor',
      needs: 'paidOn',
    },
  };

/** Whose turn it is in each stage; nobody's once paid. */
export const HOLDER_OF: Readonly<Record<PaymentClaimStage, PaymentClaimHolder | null>> = {
  draft: 'contractor',
  returned: 'contractor',
  submitted: 'engineer',
  under_review: 'engineer',
  client_query: 'engineer',
  certified: 'employer',
  client_approved: 'employer',
  paid: null,
};

export interface TakenStep {
  readonly seq: number;
  readonly kind: string;
  readonly stageFrom: string | null;
  readonly actorOrgId: string;
}

/**
 * The step a correction would take back: the last one that moved the claim, if nothing but a change
 * of the due date came after it. A correction is not corrected, and the creation is not undone.
 */
export function correctable<T extends TakenStep>(steps: readonly T[]): T | undefined {
  const moved = steps.filter((step) => step.kind !== 'change_due').at(-1);
  if (moved === undefined || moved.kind === 'create' || moved.kind === 'correct') return undefined;
  return moved;
}

/** The permission a step of this kind asked, which a correction of it asks too. */
export const permissionOf = (kind: string): Permission | undefined =>
  Object.hasOwn(CLAIM_STEPS, kind)
    ? CLAIM_STEPS[kind as keyof typeof CLAIM_STEPS].permission
    : undefined;
