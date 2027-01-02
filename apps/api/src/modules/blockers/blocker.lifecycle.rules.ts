import { type BlockerAction, BLOCKER_STEPS, type BlockerStep } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { Blocker, BlockerStatus, BlockerViewer } from './blocker.model.js';
import { may, type Standing } from './blocker.visibility.js';

export { BLOCKER_STEPS, type BlockerStep };

/**
 * Which organisation a step belongs to (design section 4). `oversight` is one that sees every
 * blocker of the project, whether or not it is a party to this one.
 */
export type BlockerSide = 'blocking' | 'blocked' | 'raising' | 'oversight';

export interface StepRule {
  readonly side: BlockerSide;
  readonly permission: Permission;
  /** The state the blocker must be in. */
  readonly from: BlockerStatus;
  readonly to: BlockerStatus;
  /** The kind of the history row. */
  readonly kind:
    | 'acknowledged'
    | 'resolved'
    | 'closed'
    | 'reopened'
    | 'escalated'
    | 'redated'
    | 'cancelled'
    | 'reassigned';
  readonly noteRequired?: true;
  /** A wrong state answers `BLOCKER_NOT_OPEN`, not the `CONFLICT` of the life cycle steps. */
  readonly needsOpen?: true;
}

export const STEP_RULES: Readonly<Record<BlockerStep, StepRule>> = {
  acknowledge: {
    side: 'blocking',
    permission: 'blocker:acknowledge',
    from: 'open',
    to: 'open',
    kind: 'acknowledged',
  },
  resolve: {
    side: 'blocking',
    permission: 'blocker:acknowledge',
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
  redate: {
    side: 'blocking',
    permission: 'blocker:edit',
    from: 'open',
    to: 'open',
    kind: 'redated',
    needsOpen: true,
  },
  cancel: {
    side: 'raising',
    permission: 'blocker:close',
    from: 'open',
    to: 'cancelled',
    kind: 'cancelled',
    needsOpen: true,
  },
  reassign: {
    side: 'oversight',
    permission: 'blocker:assign',
    from: 'open',
    to: 'open',
    kind: 'reassigned',
    needsOpen: true,
  },
};

/** Whether the blocker's state takes the step. A second acknowledgement would change nothing. */
export function stateAllows(step: BlockerStep, blocker: Blocker): boolean {
  return (
    blocker.status === STEP_RULES[step].from &&
    !(step === 'acknowledge' && blocker.acknowledgedAt !== null)
  );
}

/** Whether the step is this caller's to take: their company's side, and their own permission. */
export function isTheirs(
  step: BlockerStep,
  blocker: Blocker,
  viewer: BlockerViewer,
  standing: Standing,
  locationPath: string | null,
): boolean {
  const { side, permission } = STEP_RULES[step];
  return (
    standing.active &&
    onSide(blocker, side, { orgId: viewer.principal.orgId, oversees: standing.oversees }) &&
    may(viewer, permission, { locationPath, discipline: blocker.discipline })
  );
}

/**
 * Editing is the blocked side's (design section 4), with `blocker:edit`, and only until the holding
 * company has acknowledged: what it accepted is not rewritten afterwards.
 */
export function mayEdit(
  blocker: Blocker,
  viewer: BlockerViewer,
  standing: Standing,
  locationPath: string | null,
): boolean {
  return (
    standing.active &&
    onSide(blocker, 'blocked', { orgId: viewer.principal.orgId, oversees: standing.oversees }) &&
    may(viewer, 'blocker:edit', { locationPath, discipline: blocker.discipline })
  );
}

/** What only the company that holds the work up does; after any of them the words are settled. */
const HOLDER_ACTS: readonly string[] = ['acknowledged', 'redated', 'resolved'];
export const holderHasActed = (history: readonly { readonly kind: string }[]): boolean =>
  history.some((row) => HOLDER_ACTS.includes(row.kind));

/**
 * Open, and the holding company has not acted: a reassignment or a reopening clears what it did
 * from the row, so the history is asked too. The database holds the same rule
 * (`blockers_late_edit`).
 */
export const stateAllowsEdit = (blocker: Blocker, hasActed: boolean): boolean =>
  blocker.status === 'open' && blocker.acknowledgedAt === null && !hasActed;

/** What a caller is offered, as `apply` and the edit would take it from this blocker. */
export const stepsFor = (
  blocker: Blocker,
  viewer: BlockerViewer,
  standing: Standing,
  locationPath: string | null,
  hasActed: boolean,
): BlockerAction[] => [
  ...BLOCKER_STEPS.filter(
    (step) => stateAllows(step, blocker) && isTheirs(step, blocker, viewer, standing, locationPath),
  ),
  ...(stateAllowsEdit(blocker, hasActed) && mayEdit(blocker, viewer, standing, locationPath)
    ? (['edit'] as const)
    : []),
];

/** Whether the organisation is on the given side. A proxy acts for the party it stands in for. */
export function onSide(
  blocker: Blocker,
  side: BlockerSide,
  { orgId, oversees }: { readonly orgId: string; readonly oversees: boolean },
): boolean {
  switch (side) {
    case 'oversight':
      return oversees;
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
    readonly reason?: string | undefined;
  },
) {
  const { userId, at, expectedClearDate, reason } = by;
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
    case 'redate':
      return { expectedClearDate };
    case 'cancel':
      return { cancelReason: reason };
    case 'reassign':
      // What the former company said about clearing it does not bind the new one.
      return { acknowledgedAt: null, acknowledgedBy: null, expectedClearDate: null };
  }
}
