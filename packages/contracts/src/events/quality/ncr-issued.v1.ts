import { z } from 'zod';
import { NCR_SEVERITIES, NCR_SOURCES } from '../../quality/ncrs.js';
import { defineEventContract } from '../contract.js';

/** E-30: a non-conformance report was issued. Identifiers and enumerations only, never money. */
export const ncrIssuedV1 = defineEventContract({
  type: 'ncr.issued.v1',
  aggregateType: 'ncr',
  payload: z.strictObject({
    ncr_id: z.uuid().meta({ sensitivity: 'S0' }),
    severity: z.enum(NCR_SEVERITIES).meta({ sensitivity: 'S0' }),
    responsible_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    source_kind: z.enum(NCR_SOURCES).meta({ sensitivity: 'S0' }),
    source_request_id: z.uuid().nullable().meta({ sensitivity: 'S0' }),
    location_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The time effect (L-039): the consultant and the client are told of a delay. */
    causes_delay: z.boolean().meta({ sensitivity: 'S0' }),
  }),
});
