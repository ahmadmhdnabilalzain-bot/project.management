/** The expiry warnings as a recurring job (RULINGS section 15). */
import { Outbox } from '../../../platform/events/outbox.js';
import { defineJob } from '../../../platform/jobs/define-job.js';
import { expiryWarningRun } from './expiry-warning.js';

export const expiryWarningJob = defineJob({
  name: 'staff-documents.expiry-warnings',
  module: 'staff-documents',
  // Often enough that a paper recorded today with a near date is warned of the same day.
  everyMs: 6 * 3_600_000,
  timeLimitMs: 600_000,
  create: ({ database, logger }) => ({
    run: expiryWarningRun({ database, outbox: new Outbox(), logger }),
  }),
});
