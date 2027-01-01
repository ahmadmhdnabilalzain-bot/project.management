import { z } from 'zod';
import { PTW_STATUSES, PTW_TYPE_KEYS } from '../../hse/permit-values.js';
import { defineEventContract } from '../contract.js';

/** `ptw.status_changed.v1` (E-34, WSH): a permit moved. Ids and closed values only. */
export const ptwStatusChangedV1 = defineEventContract({
  type: 'ptw.status_changed.v1',
  aggregateType: 'ptw',
  payload: z.strictObject({
    ptw_id: z.uuid().meta({ sensitivity: 'S0' }),
    owner_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    type: z.enum(PTW_TYPE_KEYS).meta({ sensitivity: 'S0' }),
    status: z.enum(PTW_STATUSES).meta({ sensitivity: 'S0' }),
    location_id: z.uuid().meta({ sensitivity: 'S0' }),
    valid_to: z.iso.datetime().meta({ sensitivity: 'S0' }),
  }),
});
