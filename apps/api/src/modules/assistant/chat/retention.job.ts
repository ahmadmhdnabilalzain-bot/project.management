/**
 * Removes the conversations older than the tenant's retention (design §2.4), as a recurring job.
 * The database function does the work: the tables hide every person's rows from everyone else,
 * the job included.
 */
import { sql } from 'drizzle-orm';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { tenantOfInstallation } from '../../../platform/installation/installation-tenant.js';
import { defineJob } from '../../../platform/jobs/define-job.js';

const BATCH = 500;

export async function purgeConversations(
  database: Pick<Database, 'withTenant'>,
  tenantId: string,
  batch = BATCH,
): Promise<number> {
  return database.withTenant(tenantId, async (tx) => {
    const { rows } = await tx.execute<{ purged: number }>(
      sql`select public.assistant_purge_expired(${batch}) as purged`,
    );
    const purged = rows[0]?.purged ?? 0;
    if (purged > 0) {
      await new AuditWriter().record(tx, {
        actorType: 'system',
        actorId: null,
        action: 'assistant.conversation.purged',
        recordType: 'assistant_conversation',
        recordId: tenantId,
        after: { purged },
      });
    }
    return purged;
  });
}

export const assistantRetentionJob = defineJob({
  name: 'assistant.retention-purge',
  module: 'assistant',
  everyMs: 3_600_000,
  timeLimitMs: 120_000,
  create: ({ database }) => ({
    run: async () => {
      const tenantId = await tenantOfInstallation(database);
      return { purged: tenantId === undefined ? 0 : await purgeConversations(database, tenantId) };
    },
  }),
});
