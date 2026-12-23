import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * A new link was made for an open invitation into a company. Ids only: the company's other
 * administrators are told.
 */
export const companyInvitationRenewedV1 = defineEventContract({
  type: 'company.invitation_renewed.v1',
  aggregateType: 'company_invitation',
  payload: z.strictObject({
    organisation_id: z.uuid().meta({ sensitivity: 'S0' }),
    user_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
