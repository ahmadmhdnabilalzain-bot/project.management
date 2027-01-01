import { z } from 'zod';
import { AUTHORITY_GATES } from '../../authority/requirements.js';
import { defineEventContract } from '../contract.js';

/** A change of the project facts took a required item off a stage gate. */
export const authorityRequirementRemovedFromGateV1 = defineEventContract({
  type: 'authority_requirement.removed_from_gate.v1',
  aggregateType: 'authority_requirement',
  payload: z.strictObject({
    requirement_id: z.uuid().meta({ sensitivity: 'S0' }),
    gate_key: z.enum(AUTHORITY_GATES).meta({ sensitivity: 'S0' }),
  }),
});
