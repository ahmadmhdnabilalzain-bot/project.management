/** The text of files uploaded earlier as a recurring job (RULINGS section 15). */
import { Outbox } from '../../../platform/events/outbox.js';
import { defineJob } from '../../../platform/jobs/define-job.js';
import { DRAWING_REVISION_RECORD_TYPE } from '../register/drawings.schema.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from '../submittals/submittal.schema.js';
import { textBackfillRun } from './text-backfill.js';

/** 100 files every five minutes: a thousand in under an hour, beside the day's uploads. */
const FILES_PER_TURN = 100;

export const textBackfillJob = defineJob({
  name: 'documents.text-backfill',
  module: 'document-control',
  everyMs: 300_000,
  timeLimitMs: 240_000,
  create: ({ database, logger }) => ({
    run: textBackfillRun(database, new Outbox(), logger, {
      recordTypes: [DRAWING_REVISION_RECORD_TYPE, SUBMITTAL_REVISION_RECORD_TYPE],
      limit: FILES_PER_TURN,
    }),
  }),
});
