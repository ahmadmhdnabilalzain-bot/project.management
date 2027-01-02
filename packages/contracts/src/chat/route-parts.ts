/** What every chat route shares. */
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';

export const TAGS = ['chat'];
export const BASE = '/v1/projects/{projectId}/chat';

export const problem = (description: string) => ({
  description,
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});

export const COMMON = {
  400: problem('The request does not match the contract'),
  401: problem('No signed-in person'),
  403: problem('Not allowed'),
  404: problem('Not found, or not yours to see'),
} as const;
