/** The nightly generation as a recurring job (RULINGS section 15). */
import { defineJob } from '../../../platform/jobs/define-job.js';
import { meetingGenerationRun } from './meeting-generation.js';

export const meetingGenerationJob = defineJob({
  name: 'site.meeting-generation',
  module: 'site',
  everyMs: 86_400_000,
  timeLimitMs: 600_000,
  create: ({ database, logger }) => ({ run: meetingGenerationRun(database, logger) }),
});
