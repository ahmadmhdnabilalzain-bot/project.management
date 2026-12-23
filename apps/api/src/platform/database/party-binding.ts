import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { TenantTransaction } from './tenant-transaction.js';

/** A company and its appointment on the project of the transaction. */
export interface PartyBinding {
  readonly partyOrgId: string;
  readonly participantId: string;
}

const binding = z.object({ partyOrgId: z.uuid(), participantId: z.uuid() });

/**
 * Runs `work` with the party settings of another company, inside the caller's transaction, and then
 * puts the caller's own back. Row security trusts these settings, so a caller of this function acts
 * with everything that company may read and write: it is for the server to do, on a company's
 * behalf, what an already authorised command requires. Tenant and project never change.
 *
 * The work runs in a savepoint: when it throws, the rollback restores the settings with it.
 * Who may import this is a reviewed list (`request-scope.architecture.test.ts`).
 */
export async function asParty<T>(
  transaction: TenantTransaction,
  party: PartyBinding,
  work: (transaction: TenantTransaction) => Promise<T>,
): Promise<T> {
  const { partyOrgId, participantId } = binding.parse(party);
  const { rows } = await transaction.execute<{
    org: string | null;
    participant: string | null;
    keys: string | null;
  }>(sql`
    select current_setting('app.party_org_id', true) as org,
           current_setting('app.participant_id', true) as participant,
           current_setting('app.principal_keys', true) as keys`);
  const [own] = rows;
  const bind = (on: TenantTransaction, org: string, participant: string, keys: string) =>
    on.execute(sql`
      select set_config('app.party_org_id', ${org}, true),
             set_config('app.participant_id', ${participant}, true),
             set_config('app.principal_keys', ${keys}, true)`);
  return transaction.transaction(async (savepoint) => {
    // No person of that company is acting, so no principal key is bound.
    await bind(savepoint, partyOrgId, participantId, '');
    const result = await work(savepoint);
    await bind(savepoint, own?.org ?? '', own?.participant ?? '', own?.keys ?? '');
    return result;
  });
}
