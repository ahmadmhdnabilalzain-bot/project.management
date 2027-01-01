/** Every refusal of the register, so one file answers "why was I refused". */
import { AUTHORITY_PROBLEM_CODES, PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const requirementNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const forbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const referenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );

export const stale = (): DomainError =>
  new DomainError(PROBLEM_CODES.staleVersion, 409, 'It changed since you read it.');

export const notOpen = (): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.requirementNotOpen,
    422,
    'The requirement does not take this now.',
  );

export const uploaderNotResponsible = (): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.uploaderNotResponsibleParty,
    422,
    'Only whoever obtains the item, the host or the main contractor uploads its certificate.',
  );

export const obtainerNotAllowed = (): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.obtainedByNotAllowed,
    422,
    'The rule does not let this kind of company obtain the item.',
  );

export const duplicateReference = (): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.duplicateAuthorityReference,
    422,
    'This reference of the authority is already on record for the project.',
  );

export const dependencyUnmet = (refs: readonly string[]): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.requirementDependencyUnmet,
    422,
    'Another requirement has to be met first.',
    { fieldErrors: refs.map((ref) => ({ path: ref, message: 'UNMET' })) },
  );

export const profileMissing = (): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.authorityProfileMissing,
    422,
    'Set the jurisdiction of the project first.',
  );

export const reasonRequired = (refs: readonly string[]): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.authorityReasonRequired,
    422,
    'These facts take a required item off a stage gate. Say why.',
    { fieldErrors: refs.map((ref) => ({ path: ref, message: 'REASON_REQUIRED' })) },
  );

export const noApprover = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'Nobody of the developer can decide a waiver on this project.',
  );
