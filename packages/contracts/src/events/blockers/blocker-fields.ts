import { z } from 'zod';
import {
  BLOCKER_CAUSE_CLASSES,
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  BLOCKER_SOURCE_KINDS,
  BLOCKER_STATUSES,
} from '../../blockers/constants.js';

/** The fields both blocker events carry: ids and codes only, never text (design section 8). */
export const blockerEventFields = {
  blocker_id: z.uuid().meta({ sensitivity: 'S0' }),
  blocked_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  blocking_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  proxy_org_id: z.uuid().nullable().meta({ sensitivity: 'S0' }),
  location_id: z.uuid().nullable().meta({ sensitivity: 'S0' }),
  wbs_node_id: z.uuid().nullable().meta({ sensitivity: 'S0' }),
  cause_class: z.enum(BLOCKER_CAUSE_CLASSES).meta({ sensitivity: 'S0' }),
  neutral_cause: z.null().meta({ sensitivity: 'S0' }),
  needed_by: z.iso.date().meta({ sensitivity: 'S0' }),
};

export const blockerRaisedFields = {
  ...blockerEventFields,
  reason_category: z.enum(BLOCKER_REASON_CATEGORIES).meta({ sensitivity: 'S0' }),
  impact_level: z.enum(BLOCKER_IMPACT_LEVELS).meta({ sensitivity: 'S0' }),
  has_cost: z.boolean().meta({ sensitivity: 'S0' }),
  cause_authority_kind: z
    .string()
    .max(40)
    .regex(/^[a-z_]+$/)
    .nullable()
    .meta({ sensitivity: 'S0' }),
  source_kind: z.enum(BLOCKER_SOURCE_KINDS).meta({ sensitivity: 'S0' }),
};

export const blockerStatusFields = {
  ...blockerEventFields,
  status: z.enum(BLOCKER_STATUSES).meta({ sensitivity: 'S0' }),
  expected_clear_date: z.iso.date().nullable().meta({ sensitivity: 'S0' }),
  escalation_level: z.number().int().min(0).meta({ sensitivity: 'S0' }),
};
