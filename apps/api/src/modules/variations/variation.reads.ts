/** The register's list: one page, oldest first. It reads the register table and no money table. */
import type { Variation } from '@pm/contracts';
import type { InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ContractCaller } from '../contracts/index.js';
import type { VariationDecisions } from './variation.decisions.js';
import { listVariationRows, type ListFilter } from './variation.repository.js';
import { toVariation } from './variation.views.js';

export interface VariationPage {
  readonly items: Variation[];
  readonly next: InstantPosition | null;
}

export class VariationReads {
  constructor(private readonly decisions: Pick<VariationDecisions, 'require'>) {}

  async list(
    tx: TenantTransaction,
    caller: ContractCaller,
    filter: ListFilter,
    after: InstantPosition | undefined,
    limit: number,
  ): Promise<VariationPage> {
    await this.decisions.require(tx, caller, 'variation:view');
    // One row more than the page says whether another page exists.
    const rows = await listVariationRows(tx, filter, after, limit + 1);
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      items: shown.map(({ row }) => toVariation(row)),
      next:
        rows.length > limit && last !== undefined
          ? { at: last.position, id: last.row.id }
          : null,
    };
  }
}
