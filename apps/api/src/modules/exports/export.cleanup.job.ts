/** The cleanup of exports as a recurring job (RULINGS §15); the work is `export.cleanup.ts`. */
import { sql } from 'drizzle-orm';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { systemClock } from '../../platform/events/clock.js';
import { defineJob } from '../../platform/jobs/define-job.js';
import { cleanUpExports } from './export.cleanup.js';
import { EXPORT_CLEANUP_EVERY_MS } from './export.limits.js';

export const exportCleanupJob = defineJob({
  name: 'exports.cleanup',
  module: 'exports',
  everyMs: EXPORT_CLEANUP_EVERY_MS,
  timeLimitMs: 300_000,
  create: ({ database, storage }) => {
    if (storage === null) return { unavailable: 'no object storage is configured' };
    return {
      run: async ({ signal }) => {
        const { rows } = await database.client.execute<{ id: string | null }>(
          sql`select public.installation_tenant_id() as id`,
        );
        const tenantId = rows[0]?.id ?? null;
        if (tenantId === null) return { deleted: 0, stalled: 0 };
        const deps = { database, storage, audit: new AuditWriter(), clock: systemClock };
        return { ...(await cleanUpExports(deps, tenantId, signal)) };
      },
    };
  },
});
