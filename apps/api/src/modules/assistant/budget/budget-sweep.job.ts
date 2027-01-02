/** The release of reservations that dead turns left, as a recurring job (RULINGS §15). */
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { defineJob } from '../../../platform/jobs/define-job.js';
import { tenantOfInstallation } from '../../../platform/installation/installation-tenant.js';
import { AiBudgetRepository } from './budget.repository.js';
import { AiBudgetService } from './budget.service.js';

export const aiBudgetSweepJob = defineJob({
  name: 'assistant.budget-sweep',
  module: 'assistant',
  everyMs: 300_000,
  timeLimitMs: 120_000,
  create: ({ database }) => {
    const budget = new AiBudgetService({
      database,
      repository: new AiBudgetRepository(),
      audit: new AuditWriter(),
    });
    return {
      run: async ({ signal }) => {
        const tenantId = await tenantOfInstallation(database);
        return { released: tenantId === undefined ? 0 : await budget.sweep(tenantId, signal) };
      },
    };
  },
});
