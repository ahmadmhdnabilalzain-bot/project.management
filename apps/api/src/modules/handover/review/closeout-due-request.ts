/** Starting the decision on a new due date, and dropping one that the item has overtaken. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActorContext } from '../../platform/workflow/index.js';
import { CLOSEOUT_DUE_REQUEST_RECORD_TYPE } from '../persistence/schema.js';
import { CLOSEOUT_DUE_DATE_TEMPLATE_KEY, ensureCloseoutChain } from './closeout-chains.js';
import { closeDueRequest, pendingDueRequest } from './closeout-due-request.repository.js';
import type { ReviewEngine } from './closeout-review.js';

export async function startDueDateApproval(
  tx: TenantTransaction,
  engine: ReviewEngine,
  request: {
    readonly actor: ActorContext;
    readonly tenantId: string;
    readonly requestId: string;
    readonly itemId: string;
  },
): Promise<string> {
  const { actor, tenantId, requestId, itemId } = request;
  await ensureCloseoutChain(tx, tenantId, CLOSEOUT_DUE_DATE_TEMPLATE_KEY);
  const { state } = await engine.submit(tx, {
    actor,
    record: { type: CLOSEOUT_DUE_REQUEST_RECORD_TYPE, id: requestId },
    templateKey: CLOSEOUT_DUE_DATE_TEMPLATE_KEY,
    factsPublic: { itemId, requestId },
  });
  return state.id;
}

/** An item that was submitted, set aside, re-dated or given away leaves no date to ask for. */
export async function withdrawPendingDueRequest(
  tx: TenantTransaction,
  engine: ReviewEngine,
  itemId: string,
  at: Date,
): Promise<void> {
  const request = await pendingDueRequest(tx, itemId);
  if (request === undefined) return;
  if (request.reviewInstanceId !== null) {
    await engine.systemWithdraw(tx, {
      instanceId: request.reviewInstanceId,
      reasonCode: 'cancelled',
    });
  }
  await closeDueRequest(tx, request.id, 'withdrawn', at);
}
