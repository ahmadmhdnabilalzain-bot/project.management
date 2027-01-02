import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** The host suspended a company on a project, in every part it held. One event for one act: its administrators are told once. Ids only. */
export const participantSuspendedV1 = defineEventContract({
  type: 'participant.suspended.v1',
  aggregateType: 'participant',
  payload: z.strictObject({
    organisation_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** Every part the act changed; the one it was asked on comes first. */
    participant_ids: z.array(z.uuid()).min(1).meta({ sensitivity: 'S0' }),
  }),
});
