import { z } from 'zod';

export const meetingSeriesFields = {
  series_id: z.uuid().meta({ sensitivity: 'S0' }),
  /** The company that acted. It holds the record, so its scope can read it. */
  acting_org_id: z.uuid().meta({ sensitivity: 'S0' }),
};
