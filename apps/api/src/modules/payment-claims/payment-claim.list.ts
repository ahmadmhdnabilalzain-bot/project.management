/** The claims a person is shown: one reading of them for the screen and for an export. */
import { PAYMENT_CLAIM_LIST_MAX, type PaymentClaimList } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { ClaimCaller, ClaimDecisions } from './payment-claim.decisions.js';
import { describeClaims } from './payment-claim.describe.js';
import * as repository from './payment-claim.repository.js';

export async function listClaimsShown(
  tx: TenantTransaction,
  caller: ClaimCaller,
  deps: { readonly decisions: Pick<ClaimDecisions, 'require'>; readonly clock: Clock },
  max = PAYMENT_CLAIM_LIST_MAX,
): Promise<PaymentClaimList> {
  await deps.decisions.require(tx, caller, 'ipc:view');
  // One more than the list holds, to say when it is cut.
  const claims = await repository.listClaims(tx, max + 1);
  return {
    items: await describeClaims(tx, claims.slice(0, max), deps.clock.now()),
    truncated: claims.length > max,
  };
}
