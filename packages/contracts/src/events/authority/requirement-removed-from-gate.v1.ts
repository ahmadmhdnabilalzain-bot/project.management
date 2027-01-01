import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A change of the project facts took a required item off a stage gate. */
export const authorityRequirementRemovedFromGateV1 = defineEventContract({
  type: 'authority_requirement.removed_from_gate.v1',
  aggregateType: 'authority_requirement',
  payload: z.strictObject({ requirement_id: z.uuid(), gate_key: z.string().min(1) }),
});
