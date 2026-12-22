import { PROBLEM_CODES } from '@pm/contracts';
import type { ParseKeys } from 'i18next';
import { API_CLIENT_ERROR, ApiError } from './errors';

export type ProblemTextKey = ParseKeys<'errors'>;

const CATALOGUE = new Set<string>(Object.values(PROBLEM_CODES));
const STATUSES = [401, 403, 404, 409, 422, 429, 500, 503] as const;
type KnownStatus = (typeof STATUSES)[number];
type ProblemCode = (typeof PROBLEM_CODES)[keyof typeof PROBLEM_CODES];

const isKnownCode = (code: string): code is ProblemCode => CATALOGUE.has(code);
const isKnownStatus = (status: number): status is KnownStatus =>
  (STATUSES as readonly number[]).includes(status);

/**
 * The words for a failure, in the reader's language. The server's own `title` is English and is
 * never shown. A code this build does not know yet falls back to its HTTP status, and anything
 * else to nothing, which leaves the screen's general message.
 */
export function problemTextKey(error: unknown): ProblemTextKey | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (error.code === API_CLIENT_ERROR.network) return 'network';
  if (error.code === API_CLIENT_ERROR.timeout) return 'timeout';
  if (isKnownCode(error.code)) return `code.${error.code}`;
  if (error.status !== undefined && isKnownStatus(error.status)) return `status.${error.status}`;
  return undefined;
}
