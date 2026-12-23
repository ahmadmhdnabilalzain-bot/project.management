import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * The host's administrator invited, or re-invited, an administrator of a company that already has
 * one. Ids only: the company's other administrators are told.
 */
export const companyAdministratorInvitedV1 = defineEventContract({
  type: 'company.administrator_invited.v1',
  aggregateType: 'company_invitation',
  payload: z.strictObject({
    organisation_id: z.uuid().meta({ sensitivity: 'S0' }),
    user_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
