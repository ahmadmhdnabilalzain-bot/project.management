import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const notPublished = () =>
  new DomainError(
    PROBLEM_CODES.revisionStateInvalid,
    422,
    'Notes are written and shared on the published revision only.',
  );

export const noDrawingFile = () =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'This revision has no PDF to draw on.');

export const nothingToShare = () =>
  new DomainError(PROBLEM_CODES.revisionStateInvalid, 422, 'This layer has no marks to share.');

export const tooManyShared = () =>
  new DomainError(
    PROBLEM_CODES.revisionStateInvalid,
    422,
    'You have shared too many layers on this revision.',
  );
