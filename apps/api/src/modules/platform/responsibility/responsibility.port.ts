import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ResolveQuery } from './responsibility.model.js';
import type { Resolution } from './responsibility.ranking.js';

/**
 * What other modules ask the matrix. A suggestion only: the caller decides what to do with
 * `ambiguous` and `none`, and never shows the rows to a user without its own visibility check.
 */
export abstract class ResponsibilityResolver {
  abstract resolve(
    tx: TenantTransaction,
    projectId: string,
    query: ResolveQuery,
  ): Promise<Resolution>;
}
