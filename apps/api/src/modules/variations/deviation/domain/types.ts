import type { DeviationStatus } from '@pm/contracts';

export type { DeviationStatus };

export const DEVIATION_DECISIONS = [
  'accepted',
  'accepted_with_conditions',
  'rejected_rework',
  'ratified_as_variation',
] as const;
export type DeviationDecision = (typeof DEVIATION_DECISIONS)[number];
