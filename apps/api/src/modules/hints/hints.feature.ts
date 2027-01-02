import {
  HINTS_FEATURE,
  HINTS_STATEMENT_VERSION,
  ASSISTANT_PROCESSING_LOCATION,
} from '@pm/contracts';
import type { AiFeature } from '../assistant/settings/ai-feature.js';

/**
 * The hints have their own switches and their own budget. Both start at nothing: nobody pays for a
 * run or sends a document before a person has switched it on and set a limit.
 */
export const HINTS: AiFeature = {
  feature: HINTS_FEATURE,
  statementVersion: HINTS_STATEMENT_VERSION,
  processingLocation: ASSISTANT_PROCESSING_LOCATION,
  defaultMonthlyBudgetMicroUsd: 0,
  projectDefaultOn: false,
  needsGuestTerms: true,
};
