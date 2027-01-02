import { PROBLEM_CODES } from '@pm/contracts';
import { hasSqlState, isUniqueViolation } from '../../../platform/database/pg-errors.js';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const setNotFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The baseline set does not exist.');

/** The set or its neighbours are not in a state that allows the change. */
export const setRefused = (why: string) =>
  new DomainError(PROBLEM_CODES.recordStateInvalid, 422, why);

export const notSentOut = () =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'Only a shared or published drawing revision of this discipline, with a file, can be added.',
  );

export const notIssuedHere = () =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'Only an issued requirement revision of this discipline can be added.',
  );

export const otherRevisionHeld = () =>
  setRefused('The set holds another revision of these requirements. Remove it first.');

export const setChanged = () =>
  new DomainError(PROBLEM_CODES.staleVersion, 409, 'The set has changed since you read it.');

export const nameTaken = () =>
  new DomainError(
    PROBLEM_CODES.conflict,
    409,
    'A set of this kind and discipline already has this name.',
  );

/** Two keepers at once: the database keeps one set in force, and a frozen set as it is. */
export function asConflict(error: unknown): never {
  if (isUniqueViolation(error, 'baseline_sets_one_in_force_uq') || hasSqlState(error, 'BL001')) {
    throw new DomainError(
      PROBLEM_CODES.conflict,
      409,
      'Somebody else froze a set at the same moment. Read the sets again.',
    );
  }
  throw error;
}

export const setHidden = (count: number) =>
  setRefused(
    count === 1
      ? '1 drawing revision in this set is hidden from you. Remove it first.'
      : `${String(count)} drawing revisions in this set are hidden from you. Remove them first.`,
  );
