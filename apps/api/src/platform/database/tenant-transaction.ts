import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { runWithTenantContext } from '../context/request-context.js';
import type * as schema from './schema/index.js';

export type AppDatabase = NodePgDatabase<typeof schema>;
export type TenantTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

const tenantIdSchema = z.uuid();

/** A project id that is not a UUID is a programming error: it is resolved by the server from the path. */
export class InvalidProjectIdError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super('withTenant requires a UUID project id.', options);
    this.name = 'InvalidProjectIdError';
  }
}

/** A tenant id that is not a UUID is a programming error: tenant ids come from the server, not the client. */
export class InvalidTenantIdError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super('withTenant requires a UUID tenant id.', options);
    this.name = 'InvalidTenantIdError';
  }
}

export interface WithTenantOptions {
  /** Server-side bound for every statement in the transaction, in whole milliseconds. */
  readonly statementTimeoutMs: number;
  /**
   * The project the request acts on, for tables of class WSH (and later GRT, CON and PRV).
   * Bound as `app.project_id` for this transaction only. It comes from the server's own
   * resolution of the path id, never from a header or body (ADR-0005 Amendment 2).
   */
  readonly projectId?: string;
}

/**
 * Runs `fn` in a transaction whose queries see only `tenantId`'s rows.
 *
 * Binds the tenant with `set_config(..., is_local => true)`, which is
 * `SET LOCAL` with a bind parameter: the setting lives for this transaction
 * only, so a pooled connection never carries one tenant's context into the
 * next request (ADR-0005). The statement timeout is bound the same way
 * (`set_config('statement_timeout', ..., true)`): it cannot be a connection
 * startup parameter because PgBouncer's transaction mode rejects that, and a
 * transaction-local setting behaves identically with or without a role default.
 * Log lines emitted inside `fn` carry `tenantId`.
 * Keep `fn` short and free of network calls (Standards §8).
 */
export async function withTenant<T>(
  database: AppDatabase,
  tenantId: string,
  fn: (transaction: TenantTransaction) => Promise<T>,
  options: WithTenantOptions,
): Promise<T> {
  const parsed = tenantIdSchema.safeParse(tenantId);
  if (!parsed.success) {
    throw new InvalidTenantIdError({ cause: parsed.error });
  }
  const validTenantId = parsed.data;
  let validProjectId: string | undefined;
  if (options.projectId !== undefined) {
    const parsedProject = tenantIdSchema.safeParse(options.projectId);
    if (!parsedProject.success) {
      throw new InvalidProjectIdError({ cause: parsedProject.error });
    }
    validProjectId = parsedProject.data;
  }
  const timeoutMs = options.statementTimeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('withTenant requires a positive whole-millisecond statement timeout.');
  }
  return database.transaction(async (transaction) => {
    await transaction.execute(sql`select set_config('app.tenant_id', ${validTenantId}, true)`);
    if (validProjectId !== undefined) {
      await transaction.execute(sql`select set_config('app.project_id', ${validProjectId}, true)`);
    }
    await transaction.execute(
      sql`select set_config('statement_timeout', ${String(timeoutMs)}, true)`,
    );
    return runWithTenantContext(validTenantId, () => fn(transaction));
  });
}
