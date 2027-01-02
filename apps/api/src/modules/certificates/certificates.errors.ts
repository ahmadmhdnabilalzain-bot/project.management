import {
  CERTIFICATES_PROBLEM_CODES,
  type CertificatesProblemCode,
  PROBLEM_CODES,
  type ProblemCode,
} from '@pm/contracts';
import { sqlStateOf } from '../../platform/database/pg-errors.js';
import { DomainError } from '../../platform/errors/domain-error.js';

const refuse = (code: ProblemCode | CertificatesProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);
const rule = (code: CertificatesProblemCode, message: string) => refuse(code, 422, message);

export const certificateNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Record not found.');
export const certificateForbidden = () =>
  refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const contractInvalid = () =>
  rule(
    CERTIFICATES_PROBLEM_CODES.certificateContractInvalid,
    'Certificates are raised by the contractor of a main contract.',
  );
export const billInvalid = () =>
  rule(CERTIFICATES_PROBLEM_CODES.certificateBillInvalid, 'Not your bill of this contract.');
export const sumMissing = () =>
  rule(CERTIFICATES_PROBLEM_CODES.certificateSumMissing, 'The contract has no value entered.');
export const draftExists = () =>
  rule(CERTIFICATES_PROBLEM_CODES.certificateDraftExists, 'Finish the draft that is open first.');
export const alreadyIssued = () =>
  rule(CERTIFICATES_PROBLEM_CODES.certificateIssued, 'An issued certificate does not change.');
export const lineInvalid = () =>
  rule(CERTIFICATES_PROBLEM_CODES.certificateLineInvalid, 'A line does not fit its item.');
export const itemUnpriced = () =>
  rule(CERTIFICATES_PROBLEM_CODES.certificateItemUnpriced, 'Work is claimed on an unpriced item.');
export const figuresInvalid = () =>
  rule(CERTIFICATES_PROBLEM_CODES.certificateFiguresInvalid, 'The figures cannot be valued.');

/**
 * A failure of a statement that carried an amount, without the statement: the driver's error holds
 * its parameters, and an error is logged.
 */
export const redactedMoneyError = (error: unknown): Error =>
  new Error(`The certificate could not be stored (${sqlStateOf(error) ?? 'unknown'}).`);
