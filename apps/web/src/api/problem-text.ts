import {
  COMMERCIAL_TERMS_PROBLEM_CODES,
  CONTRACT_PROBLEM_CODES,
  DOCUMENT_CONTROL_PROBLEM_CODES,
  PROBLEM_CODES,
  SUBCONTRACTS_PROBLEM_CODES,
  CERTIFICATES_PROBLEM_CODES,
} from '@pm/contracts';
import type { ParseKeys } from 'i18next';
import { API_CLIENT_ERROR, ApiError } from './errors';

export type ProblemTextKey = ParseKeys<'errors'>;

// A module adds its codes here: the key type below then fails to compile until both languages,
// and the API's TITLES, have words for each.
const CATALOGUE = new Set<string>(
  [
    PROBLEM_CODES,
    CONTRACT_PROBLEM_CODES,
    DOCUMENT_CONTROL_PROBLEM_CODES,
    COMMERCIAL_TERMS_PROBLEM_CODES,
    SUBCONTRACTS_PROBLEM_CODES,
    CERTIFICATES_PROBLEM_CODES,
  ].flatMap((codes) => Object.values(codes)),
);
const STATUSES = [401, 403, 404, 409, 422, 429, 500, 503] as const;
type KnownStatus = (typeof STATUSES)[number];
type ProblemCode =
  | (typeof PROBLEM_CODES)[keyof typeof PROBLEM_CODES]
  | (typeof CONTRACT_PROBLEM_CODES)[keyof typeof CONTRACT_PROBLEM_CODES]
  | (typeof DOCUMENT_CONTROL_PROBLEM_CODES)[keyof typeof DOCUMENT_CONTROL_PROBLEM_CODES]
  | (typeof COMMERCIAL_TERMS_PROBLEM_CODES)[keyof typeof COMMERCIAL_TERMS_PROBLEM_CODES]
  | (typeof SUBCONTRACTS_PROBLEM_CODES)[keyof typeof SUBCONTRACTS_PROBLEM_CODES]
  | (typeof CERTIFICATES_PROBLEM_CODES)[keyof typeof CERTIFICATES_PROBLEM_CODES];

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
