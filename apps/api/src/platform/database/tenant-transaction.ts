import { withScope } from './scope-transaction.js';
import type { AppDatabase, TenantTransaction } from './transaction-types.js';

export {
  type AppDatabase,
  InvalidTenantIdError,
  type TenantTransaction,
} from './transaction-types.js';

export interface WithTenantOptions {
  /** Server-side bound for every statement in the transaction, in whole milliseconds. */
  readonly statementTimeoutMs: number;
}

/**
 * Runs `fn` in a transaction whose queries see only `tenantId`'s rows.
 *
 * This is `withScope` with a tenant-only scope, so there is one code path: the tenant is bound
 * with `set_config(..., is_local => true)` (`SET LOCAL` with a bind parameter), transaction-local,
 * so a pooled connection never carries one tenant's context into the next request (ADR-0005).
 * The statement timeout is bound the same way, because it cannot be a connection startup
 * parameter behind PgBouncer's transaction mode. Log lines emitted inside `fn` carry `tenantId`.
 *
 * No project is bound, so a table of class WSH, GRT, PRV or CON returns no rows here: use
 * `withScope` for those. Keep `fn` short and free of network calls (Standards §8).
 */
export function withTenant<T>(
  database: AppDatabase,
  tenantId: string,
  fn: (transaction: TenantTransaction) => Promise<T>,
  options: WithTenantOptions,
): Promise<T> {
  return withScope(database, { tenantId }, fn, options);
}
