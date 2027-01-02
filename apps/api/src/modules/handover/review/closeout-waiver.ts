/** Starting the approval of a waiver, and dropping one that the item has overtaken. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActorContext } from '../../platform/workflow/index.js';
import { CLOSEOUT_WAIVER_RECORD_TYPE } from '../persistence/schema.js';
import { CLOSEOUT_WAIVER_TEMPLATE_KEY, ensureCloseoutChain } from './closeout-chains.js';
import type { ReviewEngine } from './closeout-review.js';
import { closeWaiver, pendingWaiver } from './closeout-waiver.repository.js';

export async function startWaiverApproval(
  tx: TenantTransaction,
  engine: ReviewEngine,
  request: {
    readonly actor: ActorContext;
    readonly tenantId: string;
    readonly waiverId: string;
    readonly itemId: string;
  },
): Promise<string> {
  const { actor, tenantId, waiverId, itemId } = request;
  await ensureCloseoutChain(tx, tenantId, CLOSEOUT_WAIVER_TEMPLATE_KEY);
  const { state } = await engine.submit(tx, {
    actor,
    record: { type: CLOSEOUT_WAIVER_RECORD_TYPE, id: waiverId },
    templateKey: CLOSEOUT_WAIVER_TEMPLATE_KEY,
    factsPublic: { itemId, waiverId },
  });
  return state.id;
}

/** Evidence that arrives, or an item set aside, overtakes a waiver that still waits. */
export async function withdrawPendingWaiver(
  tx: TenantTransaction,
  engine: ReviewEngine,
  itemId: string,
  at: Date,
): Promise<void> {
  const waiver = await pendingWaiver(tx, itemId);
  if (waiver === undefined) return;
  if (waiver.reviewInstanceId !== null) {
    await engine.systemWithdraw(tx, {
      instanceId: waiver.reviewInstanceId,
      reasonCode: 'cancelled',
    });
  }
  await closeWaiver(tx, waiver.id, 'withdrawn', at);
}
