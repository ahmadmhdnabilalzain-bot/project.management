import type { OnApplicationShutdown } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import * as schema from './schema/index.js';
import { type RequestScope, withScope } from './scope-transaction.js';
import { type AppDatabase, type TenantTransaction, withTenant } from './tenant-transaction.js';

/**
 * The application's database handle: a Drizzle client over one connection
 * pool. Repositories use `withTenant` for every tenant-owned table; plain
 * `client` access is for tables that are not tenant-scoped.
 */
export class Database implements OnApplicationShutdown {
  readonly client: AppDatabase;

  constructor(
    private readonly pool: pg.Pool,
    private readonly statementTimeoutMs: number,
  ) {
    this.client = drizzle(pool, { schema });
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

  /** Rejects when the database cannot be reached within the pool's timeouts. */
  async ping(): Promise<void> {
    await this.pool.query('select 1');
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
