import { z } from 'zod';
import type { EventContract } from '../contract.js';

export const aiHintRunRequestedV1 = {
  type: 'ai_hint_run.requested.v1',
  aggregateType: 'ai_hint_run',
  payload: z.strictObject({
    run_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that asked. The run, its hints and its reads are all in its scope. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
} as const satisfies EventContract;
