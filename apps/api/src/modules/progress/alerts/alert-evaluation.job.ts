/** The evaluation of the delay rules as a recurring job (RULINGS section 15). */
import { defineJob } from '../../../platform/jobs/define-job.js';
import { alertEvaluationRun } from './alert-evaluation.js';

export const alertEvaluationJob = defineJob({
  name: 'progress.alert-evaluation',
  module: 'progress',
  everyMs: 3_600_000,
  timeLimitMs: 900_000,
  create: ({ database, logger }) => ({ run: alertEvaluationRun(database, logger) }),
});
