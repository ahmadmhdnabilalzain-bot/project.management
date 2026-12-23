/**
 * Expired idempotency keys and their stored response bodies, deleted hourly (RULINGS §15). An
 * installation holds one tenant (L-059), so the job asks the database which it is.
 */
import { sql } from 'drizzle-orm';
import { defineJob } from '../jobs/define-job.js';
import { IdempotencyPurgeService } from './idempotency-purge.js';

export const idempotencyPurgeJob = defineJob({
  name: 'tenancy.idempotency-purge',
  module: 'tenancy',
  everyMs: 3_600_000,
  timeLimitMs: 300_000,
  create: ({ database, logger }) => {
    const purge = new IdempotencyPurgeService(database, logger);
    return {
      run: async ({ signal }) => {
        const found = await database.client.execute<{ id: string | null }>(
          sql`select public.installation_tenant_id() as id`,
        );
        const tenantId = found.rows[0]?.id ?? null;
        if (tenantId === null) {
          logger.warn({ job: 'tenancy.idempotency-purge' }, 'no single tenant: nothing purged');
          return { deleted: 0 };
        }
        return { deleted: await purge.purgeTenant(tenantId, undefined, signal) };
      },
    };
  },
});
