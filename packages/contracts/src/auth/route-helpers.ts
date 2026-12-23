import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import type { RouteContract } from '../route-contract.js';

/** The response and route shapes the auth contracts share. */
export const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const redirect = (description: string) => ({ description, schema: z.null() });

export const route = <const T extends RouteContract>(contract: T): T => contract;
