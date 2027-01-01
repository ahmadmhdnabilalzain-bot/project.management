/** The erasure of retired contacts as a recurring job (RULINGS §15). */
import { defineJob } from '../../../platform/jobs/define-job.js';
import { tenantOfInstallation } from '../../../platform/installation/installation-tenant.js';
import { eraseRetiredContacts } from './contact-erasure.js';

export const contactErasureJob = defineJob({
  name: 'documents.erase-retired-contacts',
  module: 'document-control',
  everyMs: 6 * 3_600_000,
  timeLimitMs: 600_000,
  create: ({ database }) => ({
    run: async ({ signal }) => {
      const tenantId = await tenantOfInstallation(database);
      if (tenantId === undefined) return { erased: 0 };
      return { erased: await eraseRetiredContacts(database, tenantId, new Date(), signal) };
    },
  }),
});
