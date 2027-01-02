import { z } from 'zod';
import { REVOCATION_REASONS } from '../../signatures/revocation.js';
import { defineEventContract } from '../contract.js';

/**
 * `signature.revoked.v1` (design 7.2, E-REQ-2): a revocation was sealed. The module that owns the
 * record decides what follows. Identifiers and the reason only.
 */
export const signatureRevokedV1 = defineEventContract({
  type: 'signature.revoked.v1',
  aggregateType: 'signature',
  payload: z.strictObject({
    signature_id: z.uuid().meta({ sensitivity: 'S0' }),
    record_type: z.string().max(64).meta({ sensitivity: 'S0' }),
    record_id: z.uuid().meta({ sensitivity: 'S0' }),
    reason_code: z.enum(REVOCATION_REASONS).meta({ sensitivity: 'S1' }),
    revoked_by: z.uuid().meta({ sensitivity: 'S1' }),
  }),
});
