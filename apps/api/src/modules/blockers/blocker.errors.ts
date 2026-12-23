import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/**
 * The register's expected failures. Each factory is the only way to build its answer, so a missing
 * record and a hidden one cannot drift apart (design section 2.6).
 */
export const blockerNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const blockerForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const referenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );

export const proxyRequired = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.blockerProxyRequired,
    422,
    'The blocking party has no login, and the project has no main contractor to act for it.',
  );

export const stateConflict = (step: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.conflict,
    409,
    `The blocker's state does not allow "${step}". Read it again.`,
  );

export const clientIdReused = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.clientIdReused,
    422,
    'This clientId was already used for a different blocker.',
  );

export const holderUnresolved = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.blockerHolderUnresolved,
    422,
    'No company is on record for this work. Name the company that holds the blocker.',
  );

/** Names no company: the matrix may list ones the raiser does not deal with. */
export const holderAmbiguous = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.blockerHolderAmbiguous,
    422,
    'Several companies are on record for this work. Name the company that holds the blocker.',
  );

export const notOpen = (step: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.blockerNotOpen,
    422,
    `The blocker is not open, so "${step}" is not possible. Read it again.`,
  );

/** `blockerId` is given only when the caller may see that blocker. */
export const sourceAlreadyAssigned = (blockerId: string | undefined): DomainError =>
  new DomainError(
    PROBLEM_CODES.blockerSourceAlreadyAssigned,
    422,
    'That company already has an open blocker for the same record.',
    blockerId === undefined ? undefined : { clientParams: { blockerId } },
  );
