/** What the decision route files share. Not part of the package's surface. */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { MAX_DECISION_TEXT_LENGTH } from './values.js';

export const text = () => moneyFreeText(z.string().trim().min(1).max(MAX_DECISION_TEXT_LENGTH));
export const lang = z.enum(['en', 'ar']);

export const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
export const COLLECTION = '/v1/projects/{projectId}/client-decisions';
export const ITEM = `${COLLECTION}/{decisionId}`;
export const tags = ['client-decisions'];
export const forbidden = problem('Not allowed');
export const hidden = problem('Missing, or not shared with the caller’s company');
export const changed = problem('Changed since it was read');
