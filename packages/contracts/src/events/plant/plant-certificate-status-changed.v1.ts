import { z } from 'zod';
import { PLANT_CATEGORIES, PLANT_CERTIFICATE_TYPES } from '../../plant/values.js';
import { defineEventContract } from '../contract.js';

/**
 * `plant_certificate.status_changed.v1` (E-59, WSH): a certificate of a machine was confirmed.
 * Expiring and expired join when the watchtower raises them.
 */
export const plantCertificateStatusChangedV1 = defineEventContract({
  type: 'plant_certificate.status_changed.v1',
  aggregateType: 'plant_certificate',
  payload: z.strictObject({
    asset_id: z.uuid().meta({ sensitivity: 'S0' }),
    category: z.enum(PLANT_CATEGORIES).meta({ sensitivity: 'S0' }),
    cert_type: z.enum(PLANT_CERTIFICATE_TYPES).meta({ sensitivity: 'S0' }),
    valid_to: z.iso.date().meta({ sensitivity: 'S0' }),
    status: z.enum(['verified', 'expiring', 'expired']).meta({ sensitivity: 'S0' }),
  }),
});
