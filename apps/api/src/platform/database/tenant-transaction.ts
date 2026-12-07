import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { runWithTenantContext } from '../context/request-context.js';
import type * as schema from './schema/index.js';

export type AppDatabase = NodePgDatabase<typeof schema>;
export type TenantTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

const tenantIdSchema = z.uuid();

/** A tenant id that is not a UUID is a programming error: tenant ids come from the server, not the client. */
export class InvalidTenantIdError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super('withTenant requires a UUID tenant id.', options);
    this.name = 'InvalidTenantIdError';
  }
}

/**
 * Runs `fn` in a transaction whose queries see only `tenantId`'s rows.
 *
 * Binds the tenant with `set_config(..., is_local => true)`, which is
 * `SET LOCAL` with a bind parameter: the setting lives for this transaction
 * only, so a pooled connection never carries one tenant's context into the
 * next request (ADR-0005). Log lines emitted inside `fn` carry `tenantId`.
 * Keep `fn` short and free of network calls (Standards §8).
 */
export async function withTenant<T>(
  database: AppDatabase,
  tenantId: string,
  fn: (transaction: TenantTransaction) => Promise<T>,
): Promise<T> {
  const parsed = tenantIdSchema.safeParse(tenantId);
  if (!parsed.success) {
    throw new InvalidTenantIdError({ cause: parsed.error });
  }
  const validTenantId = parsed.data;
  return database.transaction(async (transaction) => {
    await transaction.execute(sql`select set_config('app.tenant_id', ${validTenantId}, true)`);
    return runWithTenantContext(validTenantId, () => fn(transaction));
  });
}
