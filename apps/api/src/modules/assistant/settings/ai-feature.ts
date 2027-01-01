import {
  ASSISTANT_FEATURE,
  ASSISTANT_LIMITS,
  ASSISTANT_PROCESSING_LOCATION,
  ASSISTANT_STATEMENT_VERSION,
  type AI_FEATURES,
} from '@pm/contracts';

/** What differs between the switches of one AI feature and another. */
export interface AiFeature {
  readonly feature: (typeof AI_FEATURES)[number];
  readonly statementVersion: string;
  readonly processingLocation: string;
  /** Offered before anyone sets a budget. */
  readonly defaultMonthlyBudgetMicroUsd: number;
  /** Whether a project nobody has decided about is on. */
  readonly projectDefaultOn: boolean;
  /** Whether a project needs the confirmation that its invited companies were told. */
  readonly needsGuestTerms: boolean;
}

export const ASSISTANT: AiFeature = {
  feature: ASSISTANT_FEATURE,
  statementVersion: ASSISTANT_STATEMENT_VERSION,
  processingLocation: ASSISTANT_PROCESSING_LOCATION,
  defaultMonthlyBudgetMicroUsd: ASSISTANT_LIMITS.defaultMonthlyBudgetMicroUsd,
  projectDefaultOn: true,
  needsGuestTerms: false,
};
