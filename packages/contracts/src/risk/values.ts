/** The closed sets of the risk register. The database CHECK constraints are built from these. */

export const RISK_CATEGORIES = [
  'design',
  'procurement',
  'construction',
  'safety',
  'commercial',
  'authority',
  'other',
] as const;
export type RiskCategory = (typeof RISK_CATEGORIES)[number];

export const RISK_STATUSES = ['open', 'closed'] as const;
export type RiskStatus = (typeof RISK_STATUSES)[number];

/** Probability and impact are each 1 (very low) to this (very high): a five-by-five matrix. */
export const RISK_SCALE_MAX = 5;

/** The score orders the register. It is computed and never stored. */
export const riskScore = (probability: number, impact: number): number => probability * impact;
