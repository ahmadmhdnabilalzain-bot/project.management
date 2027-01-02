/** Starting the review of a submitted round, and dropping one that can no longer be decided. */
import { and, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActorContext, WorkflowEngineService } from '../../platform/workflow/index.js';
import { lastReviewInstance, type StoredItem } from '../closeout-item.repository.js';
import { CLOSEOUT_ITEM_RECORD_TYPE, closeoutItemRound } from '../persistence/schema.js';
import { CLOSEOUT_REVIEW_TEMPLATE_KEY, ensureCloseoutChain } from './closeout-chains.js';

export interface ReviewRound {
  readonly instanceId: string;
  readonly cycle: number;
}

export type ReviewEngine = Pick<
  WorkflowEngineService,
  'get' | 'submit' | 'resubmit' | 'systemWithdraw'
>;

/**
 * A returned item goes round again on the same instance. A new instance follows it when another
 * company submits, which the engine does not allow on the old one (a provider that left).
 */
export async function startReview(
  tx: TenantTransaction,
  engine: ReviewEngine,
  submission: {
    readonly actor: ActorContext;
    /** As stored after the submission: its reviewer is the one that decides this round. */
    readonly item: StoredItem;
    readonly previousInstanceId: string | null;
  },
): Promise<ReviewRound> {
  const { actor, item, previousInstanceId } = submission;
  const round = { actor, factsPublic: { itemId: item.id, reviewerOrg: item.reviewerOrgId ?? '' } };
  if (previousInstanceId !== null) {
    const { state } = await engine.get(tx, previousInstanceId);
    if (state.status === 'awaiting_resubmission') {
      if (state.submitterOrganisationId === actor.organisationId) {
        const next = await engine.resubmit(tx, { ...round, instanceId: state.id });
        return { instanceId: next.state.id, cycle: next.state.cycle };
      }
      await engine.systemWithdraw(tx, { instanceId: state.id, reasonCode: 'cancelled' });
    }
  }
  await ensureCloseoutChain(tx, item.tenantId, CLOSEOUT_REVIEW_TEMPLATE_KEY);
  const { state } = await engine.submit(tx, {
    ...round,
    record: { type: CLOSEOUT_ITEM_RECORD_TYPE, id: item.id },
    templateKey: CLOSEOUT_REVIEW_TEMPLATE_KEY,
    ...(previousInstanceId === null ? {} : { previousInstanceId }),
  });
  return { instanceId: state.id, cycle: state.cycle };
}

/**
 * Takes back the round that waits: its approval is withdrawn and the round is closed undecided.
 * The caller makes the item editable again.
 */
export async function withdrawPendingReview(
  tx: TenantTransaction,
  engine: ReviewEngine,
  itemId: string,
  at: Date,
): Promise<void> {
  const instanceId = await lastReviewInstance(tx, itemId);
  if (instanceId !== null) {
    await engine.systemWithdraw(tx, { instanceId, reasonCode: 'cancelled' });
  }
  await tx
    .update(closeoutItemRound)
    .set({ outcome: 'withdrawn', decidedAt: at })
    .where(and(eq(closeoutItemRound.itemId, itemId), eq(closeoutItemRound.outcome, 'pending')));
}
