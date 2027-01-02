import {
  COMMERCIAL_TERMS_PROBLEM_CODES as CODES,
  type CommercialTermsProblemCode,
  PROBLEM_CODES,
  type ProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const refuse = (code: ProblemCode | CommercialTermsProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);

export const termsNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Record not found.');
export const termsForbidden = () => refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const noticeClosed = () => refuse(CODES.noticeClosed, 422, 'The notice is closed.');
export const noticeClosedBeforeServed = () =>
  refuse(CODES.noticeClosedBeforeServed, 422, 'The date is before the notice was served.');
export const noticeRecipient = () =>
  refuse(CODES.noticeRecipient, 422, 'A notice is served on other companies of the contract.');
export const noticeTermMissing = () =>
  refuse(CODES.noticeTermMissing, 422, 'The contract has no such period on the day served.');

/**
 * A failure of a money statement, without the statement: the driver's error holds its parameters,
 * the amounts among them, and an error is logged.
 */
export const redactedMoneyError = (error: unknown): Error => {
  const code = (error as { code?: unknown }).code;
  return new Error(
    `The term could not be stored (${typeof code === 'string' ? code : 'unknown'}).`,
  );
};
