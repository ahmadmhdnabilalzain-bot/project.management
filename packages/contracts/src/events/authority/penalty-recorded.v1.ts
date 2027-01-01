import { z } from 'zod';
import { AUTHORITY_PENALTY_KINDS } from '../../authority/penalties.js';
import { defineEventContract } from '../contract.js';

/**
 * `authority_penalty.recorded.v1` (WSH): a penalty of an authority was recorded after a visit. It
 * holds dates and ids and never an amount (AC-AA-28).
 */
export const authorityPenaltyRecordedV1 = defineEventContract({
  type: 'authority_penalty.recorded.v1',
  aggregateType: 'authority_penalty',
  payload: z.strictObject({
    inspection_id: z.uuid().meta({ sensitivity: 'S0' }),
    issued_to_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    kind: z.enum(AUTHORITY_PENALTY_KINDS).meta({ sensitivity: 'S0' }),
    effect_from: z.iso.date().nullable().meta({ sensitivity: 'S0' }),
    effect_to: z.iso.date().nullable().meta({ sensitivity: 'S0' }),
  }),
});
