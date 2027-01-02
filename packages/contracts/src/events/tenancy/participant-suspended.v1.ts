import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** The host suspended a company on a project. Ids only: its administrators are told. */
export const participantSuspendedV1 = defineEventContract({
  type: 'participant.suspended.v1',
  aggregateType: 'participant',
  payload: z.strictObject({
    participant_id: z.uuid().meta({ sensitivity: 'S0' }),
    organisation_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
