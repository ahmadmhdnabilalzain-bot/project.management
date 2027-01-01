import { SUBMITTAL_DATE_KINDS } from '../../document-control/submittal-dates.js';
import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * `submittal.date_changed.v1` (GRT): a date of a sent submittal was moved, asked to be moved, or
 * the asking was refused. Ids, dates and the kind; the reason stays on the record.
 */
export const submittalDateChangedV1 = defineEventContract({
  type: 'submittal.date_changed.v1',
  // The change, not the submittal: each is told once.
  aggregateType: 'submittal_date_event',
  payload: z.strictObject({
    submittal_id: z.uuid().meta({ sensitivity: 'S0' }),
    kind: z.enum(SUBMITTAL_DATE_KINDS).meta({ sensitivity: 'S0' }),
    date_after: z.iso.date().meta({ sensitivity: 'S0' }),
    /** The company that made the change. It holds the record, so its scope can read it. */
    acting_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
