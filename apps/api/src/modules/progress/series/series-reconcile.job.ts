/** The nightly reconcile of the S-curve read model as a recurring job (RULINGS section 15). */
import { defineJob } from '../../../platform/jobs/define-job.js';
import { seriesReconcileRun } from './series-reconcile.js';

export const seriesReconcileJob = defineJob({
  name: 'progress.series-reconcile',
  module: 'progress',
  everyMs: 86_400_000,
  timeLimitMs: 900_000,
  create: ({ database, logger }) => ({ run: seriesReconcileRun(database, logger) }),
});
