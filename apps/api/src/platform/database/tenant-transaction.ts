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

export interface WithTenantOptions {
  /** Server-side bound for every statement in the transaction, in whole milliseconds. */
  readonly statementTimeoutMs: number;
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
  const timeoutMs = options.statementTimeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('withTenant requires a positive whole-millisecond statement timeout.');
  }
  return database.transaction(async (transaction) => {
    await transaction.execute(sql`select set_config('app.tenant_id', ${validTenantId}, true)`);
    await transaction.execute(
      sql`select set_config('statement_timeout', ${String(timeoutMs)}, true)`,
    );
    return runWithTenantContext(validTenantId, () => fn(transaction));
  });
}

/**
 * The party scope a project-scoped transaction runs under (ADR-0005 Amendments 2 and 4): the
 * tenant, the project, the organisation the caller acts for (GRT, PRV) and the caller's
 * participant on the project (CON). All four come from the verified session on the server,
 * never from request input.
 */
export interface PartyScope {
  readonly tenantId: string;
  readonly projectId: string;
  readonly partyOrgId: string;
  readonly participantId: string;
}

const partyScopeSchema = z.strictObject({
  tenantId: z.uuid(),
  projectId: z.uuid(),
  partyOrgId: z.uuid(),
  participantId: z.uuid(),
});

/** A scope with a missing or malformed id is a programming error: ids come from the server session. */
export class InvalidPartyScopeError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super(
      'withScope requires UUIDs for the tenant, project, organisation and participant.',
      options,
    );
    this.name = 'InvalidPartyScopeError';
  }
}

/**
 * Runs `fn` in a transaction bound to a tenant (as `withTenant`) and also to a project, an
 * acting organisation and a participant, so the WSH, GRT, PRV and CON policies of the
 * project-scoped tables can decide. Each setting is transaction-local (`set_config(..., true)`),
 * so a pooled connection never carries one caller's scope into the next request. An unbound
 * setting reads as NULL and matches no row.
 */
export function withScope<T>(
  database: AppDatabase,
  scope: PartyScope,
  fn: (transaction: TenantTransaction) => Promise<T>,
  options: WithTenantOptions,
): Promise<T> {
  const parsed = partyScopeSchema.safeParse(scope);
  if (!parsed.success) {
    throw new InvalidPartyScopeError({ cause: parsed.error });
  }
  const { tenantId, projectId, partyOrgId, participantId } = parsed.data;
  return withTenant(
    database,
    tenantId,
    async (transaction) => {
      await transaction.execute(sql`select set_config('app.project_id', ${projectId}, true)`);
      await transaction.execute(sql`select set_config('app.party_org_id', ${partyOrgId}, true)`);
      await transaction.execute(
        sql`select set_config('app.participant_id', ${participantId}, true)`,
      );
      return fn(transaction);
    },
    options,
  );
}
