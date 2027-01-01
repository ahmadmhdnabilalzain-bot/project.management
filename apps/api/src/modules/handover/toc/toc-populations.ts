/**
 * What a taking over is judged on, read in the caller's own transaction: the same populations the
 * meter counts, and the items that stay open without blocking.
 */
import type { AuthorityOutputs } from '../../../platform/authority-outputs/authority-outputs.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import * as items from '../closeout-item.repository.js';
import type { StoredItem } from '../closeout-item.repository.js';
import { standingAttestations } from '../handover-attestation.reader.js';
import type { GateInputs } from './domain/gate.js';

const MET: readonly string[] = ['accepted', 'waived'];

export interface PopulationSources {
  readonly authority: Pick<AuthorityOutputs, 'read'>;
}

export async function gateInputs(
  tx: TenantTransaction,
  sources: PopulationSources,
  projectId: string,
): Promise<GateInputs> {
  const required = await items.requiredItems(tx);
  const open = required.filter((item) => !MET.includes(item.status));
  return {
    authority: await sources.authority.read(tx, projectId),
    package: {
      met: required.length - open.length,
      total: required.length,
      waived: required.filter((item) => item.status === 'waived').length,
    },
    // The quality module keeps no hold point or critical snag yet.
    quality: { kept: false },
    attested: await standingAttestations(tx),
  };
}

/** An optional item not accepted, or a required item waived: listed, and blocking nothing. */
export function outstandingItems(tx: TenantTransaction): Promise<StoredItem[]> {
  return items.openWithoutBlocking(tx);
}
