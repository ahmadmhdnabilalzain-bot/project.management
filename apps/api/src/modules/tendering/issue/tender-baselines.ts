import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface TenderFreeze {
  readonly tenderId: string;
  readonly drawingRevisionIds: readonly string[];
}

/**
 * What tendering needs of document control's baseline sets (design 4.4): freeze the issued
 * revisions, one set per discipline, and name the sets. **Baseline sets do not exist yet** (slice
 * M02-7a), so {@link NoBaselineSets} is bound and an issue records none. The issue's own item rows,
 * which cannot be changed, say what was sent meanwhile.
 */
export interface TenderBaselines {
  freeze(tx: TenantTransaction, request: TenderFreeze): Promise<readonly string[]>;
}

export const TENDER_BASELINES = Symbol('TENDER_BASELINES');

export class NoBaselineSets implements TenderBaselines {
  freeze(): Promise<readonly string[]> {
    return Promise.resolve([]);
  }
}
