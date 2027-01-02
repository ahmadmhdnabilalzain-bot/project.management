import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const HTTP_NOT_FOUND = 404;
const HTTP_UNPROCESSABLE = 422;

const rule = (code: ProblemCode, message: string, cause?: unknown): DomainError =>
  new DomainError(code, HTTP_UNPROCESSABLE, message, cause === undefined ? undefined : { cause });

/** The same answer for a missing id and another tenant's id (row level security hides it). */
export const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, HTTP_NOT_FOUND, 'The requested resource was not found.');

export const referenceInvalid = (field: string): DomainError =>
  rule(PROBLEM_CODES.referenceInvalid, `${field} names nothing you can use.`);

/** A company that left the project keeps what is on record, and takes no change. */
export const companyNotCurrent = (): DomainError =>
  rule(
    PROBLEM_CODES.referenceInvalid,
    'This company has left the project: what is held for it can only be read.',
  );

export const typeNotApplicable = (message: string): DomainError =>
  rule(PROBLEM_CODES.documentTypeNotApplicable, message);

export const typeLocked = (message: string): DomainError =>
  rule(PROBLEM_CODES.documentTypeLocked, message);

export const typeCodeDuplicate = (cause: unknown): DomainError =>
  rule(
    PROBLEM_CODES.documentTypeCodeDuplicate,
    'A document type with this code already exists.',
    cause,
  );

export const requirementLocked = (cause: unknown): DomainError =>
  rule(
    PROBLEM_CODES.requirementLocked,
    'This requirement states a law. It cannot be removed, deactivated or relaxed.',
    cause,
  );

export const requirementDuplicate = (cause: unknown): DomainError =>
  rule(
    PROBLEM_CODES.requirementDuplicate,
    'This role already has an active requirement for the document, emirate and regime.',
    cause,
  );

export const proRoleRequired = (): DomainError =>
  rule(PROBLEM_CODES.proRoleRequired, 'Nobody in this company holds the PRO role yet.');

export const proCaseStateInvalid = (cause?: unknown): DomainError =>
  rule(PROBLEM_CODES.proCaseStateInvalid, 'The state of this case does not allow that.', cause);

export const proRenewalMissing = (): DomainError =>
  rule(
    PROBLEM_CODES.proRenewalMissing,
    'The renewed document is not on record yet: submit it, then complete the case.',
  );
