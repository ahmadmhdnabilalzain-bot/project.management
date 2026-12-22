import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** How a matrix write changed a required-documents row. */
export const REQUIREMENT_CHANGE_KINDS = [
  'added',
  'severity_changed',
  'scope_changed',
  'deactivated',
] as const;
export type RequirementChangeKind = (typeof REQUIREMENT_CHANGE_KINDS)[number];

/**
 * EV-S7 (design `docs/design/staff-and-company-documents.md` sections 4.6 and 10): a row of the
 * required-documents matrix changed. Thin: ids and the kind of change. `staff_role_id` is null
 * for a baseline row, which applies to every person.
 */
export const complianceRequirementChangedV1 = defineEventContract({
  type: 'compliance.requirement_changed.v1',
  aggregateType: 'document_requirement',
  payload: z.strictObject({
    requirement_id: z.uuid().meta({ sensitivity: 'S0' }),
    staff_role_id: z.uuid().nullable().meta({ sensitivity: 'S0' }),
    document_type_id: z.uuid().meta({ sensitivity: 'S0' }),
    change_kind: z.enum(REQUIREMENT_CHANGE_KINDS).meta({ sensitivity: 'S0' }),
  }),
});
