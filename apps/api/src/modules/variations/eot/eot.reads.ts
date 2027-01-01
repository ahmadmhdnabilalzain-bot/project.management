/** The list of claims: one page, oldest first. The same rows for every party that is shown them. */
import type { EotClaim } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { ContractCaller } from '../../contracts/index.js';
import type { VariationDecisions } from '../variation.decisions.js';
import { listClaimRows, type ClaimFilter } from './eot.repository.js';
import { toClaim } from './eot.views.js';

export interface ClaimPage {
  readonly items: EotClaim[];
  readonly next: InstantPosition | null;
}

export class EotReads {
  constructor(private readonly decisions: Pick<VariationDecisions, 'require'>) {}

  async list(
    tx: TenantTransaction,
    caller: ContractCaller,
    filter: ClaimFilter,
    after: InstantPosition | undefined,
    limit: number,
  ): Promise<ClaimPage> {
    await this.decisions.require(tx, caller, 'eot_claim:view');
    // One row more than the page says whether another page exists.
    const rows = await listClaimRows(tx, filter, after, limit + 1);
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      items: shown.map(({ row }) => toClaim(row)),
      next:
        rows.length > limit && last !== undefined ? { at: last.position, id: last.row.id } : null,
    };
  }
}
