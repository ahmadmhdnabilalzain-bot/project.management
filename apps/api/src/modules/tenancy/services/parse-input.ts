import type { ZodType } from 'zod';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';

/** Validates untrusted input against its contract schema; failures become a 400 with field errors. */
export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw RequestValidationError.fromZod(result.error);
  }
  return result.data;
}
