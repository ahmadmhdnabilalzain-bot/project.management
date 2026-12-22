/**
 * Person keys are private to the organisation that holds them, so work on all of a tenant's keys
 * (rotation, escrow backfill, recovery, the canary) runs once per holder, each in a transaction
 * scoped to that holder. Only installation-wide jobs use this; a request binds its own party.
 */
import { asc } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { organisations } from '../database/schema/organisations.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { CANARY_HOLDER } from './key-canary.js';

export interface KeyHolders {
  /** The canary's holder first, then every organisation of the tenant. */
  list(): Promise<readonly string[]>;
  run<Result>(
    holderOrgId: string,
    work: (tx: TenantTransaction) => Promise<Result>,
  ): Promise<Result>;
}

export function keyHolders(
  database: Pick<Database, 'withTenant' | 'withScope'>,
  tenantId: string,
): KeyHolders {
  return {
    list: async () => {
      const rows = await database.withTenant(tenantId, (tx) =>
        tx.select({ id: organisations.id }).from(organisations).orderBy(asc(organisations.id)),
      );
      return [CANARY_HOLDER, ...rows.map((row) => row.id)];
    },
    run: (holderOrgId, work) => database.withScope({ tenantId, partyOrgId: holderOrgId }, work),
  };
}
