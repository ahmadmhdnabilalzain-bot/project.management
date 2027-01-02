import type { OnApplicationShutdown } from '@nestjs/common';
import type pg from 'pg';
import { pino } from 'pino';
import { assertSingleTenantInstallation, InstallationMonitor } from '../installation/index.js';
import { sanitizeSerializedError } from '../logging/sensitive-data.js';
import { assertRestrictedRuntimeRole } from './runtime-role.js';
import { type RequestScope, withScope } from './scope-transaction.js';
import { type AppDatabase, type TenantTransaction, withTenant } from './tenant-transaction.js';
import { createDatabaseClient, type TransactionLogger } from './transaction-runner.js';

export interface DatabaseOptions {
  /** Where transaction cleanup failures go. Defaults to a JSON line with the error redacted. */
  readonly logger?: TransactionLogger;
  /** Whether readiness refuses a login row-level security does not bind. Off only in `local`. */
  readonly requireRestrictedRole?: boolean;
}

/** For processes with no application logger (the CLIs, tests): never silent. */
const fallbackLogger = (): TransactionLogger =>
  pino({
    messageKey: 'message',
    serializers: {
      err: (error: Error) => sanitizeSerializedError(pino.stdSerializers.errWithCause(error)),
    },
  });

/**
 * The application's database handle: a Drizzle client over one connection
 * pool. Repositories use `withTenant` for every tenant-owned table; plain
 * `client` access is for tables that are not tenant-scoped. Every transaction,
 * `client.transaction` included, runs through `runTransaction`.
 */
export class Database implements OnApplicationShutdown {
  readonly client: AppDatabase;
  private readonly requireRestrictedRole: boolean;

  constructor(
    private readonly pool: pg.Pool,
    private readonly statementTimeoutMs: number,
    { logger = fallbackLogger(), requireRestrictedRole = true }: DatabaseOptions = {},
  ) {
    this.client = createDatabaseClient(pool, logger);
    this.requireRestrictedRole = requireRestrictedRole;
  }

  withTenant<T>(tenantId: string, fn: (transaction: TenantTransaction) => Promise<T>): Promise<T> {
    return withTenant(this.client, tenantId, fn, { statementTimeoutMs: this.statementTimeoutMs });
  }

  /**
   * Runs `fn` with the whole request scope bound (tenant, project, party organisation,
   * participant, principal keys). Tables of class WSH, GRT, PRV and CON need the project, so
   * their repositories use this; the request context builds the scope, modules never invent one.
   */
  withScope<T>(
    scope: RequestScope,
    fn: (transaction: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return withScope(this.client, scope, fn, { statementTimeoutMs: this.statementTimeoutMs });
  }

  /** `withScope` in which every statement reads the same state, and nothing can be written. */
  withScopeSnapshot<T>(
    scope: RequestScope,
    fn: (transaction: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return withScope(this.client, scope, fn, {
      statementTimeoutMs: this.statementTimeoutMs,
      readOnlySnapshot: true,
    });
  }

  /** Rejects unless the connected login is one row-level security binds. */
  assertRestrictedRuntimeRole(): Promise<void> {
    return assertRestrictedRuntimeRole(this.pool);
  }

  /** Checks that the database serves exactly this installation's one tenant (L-059). */
  readonly installation = new InstallationMonitor(() => assertSingleTenantInstallation(this.pool));

  /**
   * The readiness probe. Rejects when the database cannot be reached within the pool's timeouts,
   * or, outside `local`, when the login has gained a way around row-level security.
   */
  async ping(): Promise<void> {
    if (this.requireRestrictedRole) {
      await this.assertRestrictedRuntimeRole();
      return;
    }
    await this.pool.query('select 1');
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
