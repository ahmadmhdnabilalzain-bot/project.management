import type { Permission } from '@pm/policy';
import type { Blocker, BlockerStatus } from './blocker.model.js';

export const BLOCKER_STEPS = ['acknowledge', 'resolve', 'confirm', 'reopen', 'escalate'] as const;
export type BlockerStep = (typeof BLOCKER_STEPS)[number];

/** Which organisation a step belongs to (design section 4). */
export type BlockerSide = 'blocking' | 'blocked' | 'raising';

export interface StepRule {
  readonly side: BlockerSide;
  readonly permission: Permission;
  /** The state the blocker must be in. */
  readonly from: BlockerStatus;
  readonly to: BlockerStatus;
  /** The kind of the history row. */
  readonly kind: 'acknowledged' | 'resolved' | 'closed' | 'reopened' | 'escalated';
  readonly noteRequired?: true;
}

export const STEP_RULES: Readonly<Record<BlockerStep, StepRule>> = {
  acknowledge: {
    side: 'blocking',
    permission: 'blocker:edit',
    from: 'open',
    to: 'open',
    kind: 'acknowledged',
  },
  resolve: {
    side: 'blocking',
    permission: 'blocker:edit',
    from: 'open',
    to: 'resolved',
    kind: 'resolved',
  },
  confirm: {
    side: 'raising',
    permission: 'blocker:close',
    from: 'resolved',
    to: 'closed',
    kind: 'closed',
  },
  reopen: {
    side: 'raising',
    permission: 'blocker:close',
    from: 'resolved',
    to: 'open',
    kind: 'reopened',
    noteRequired: true,
  },
  escalate: {
    side: 'blocked',
    permission: 'blocker:edit',
    from: 'open',
    to: 'open',
    kind: 'escalated',
  },
};

/** Whether the organisation is on the given side. A proxy acts for the party it stands in for. */
export function onSide(blocker: Blocker, side: BlockerSide, orgId: string): boolean {
  switch (side) {
    case 'blocking':
      return orgId === blocker.blockingOrgId || orgId === blocker.proxyOrgId;
    case 'blocked':
      return orgId === blocker.blockedOrgId || orgId === blocker.ownerOrgId;
    case 'raising':
      return orgId === blocker.ownerOrgId;
  }
}

/** What a step writes besides the status. */
export function changesOf(
  step: BlockerStep,
  blocker: Blocker,
  by: {
    readonly userId: string;
    readonly at: Date;
    readonly expectedClearDate?: string | undefined;
  },
) {
  const { userId, at, expectedClearDate } = by;
  switch (step) {
    case 'acknowledge':
      return {
        acknowledgedAt: at,
        acknowledgedBy: userId,
        ...(expectedClearDate === undefined ? {} : { expectedClearDate }),
      };
    case 'resolve':
      return { resolvedAt: at, resolvedBy: userId, resolutionBasis: 'blocking_org' };
    case 'confirm':
      return { closedAt: at, closedBy: userId };
    case 'reopen':
      return { resolvedAt: null, resolvedBy: null, resolutionBasis: null };
    case 'escalate':
      return { escalationLevel: blocker.escalationLevel + 1 };
  }
}
