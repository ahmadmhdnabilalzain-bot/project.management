import {
  DOCUMENT_CONTROL_PROBLEM_CODES,
  PROBLEM_CODES,
  type DocumentControlProblemCode,
  type ProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';

/** Why a submittal operation is refused (Standards §5): one reason, one code and status. */
export const SUBMITTAL_ERROR_REASONS = {
  notFound: 'SUBMITTAL_NOT_FOUND',
  notAllowed: 'SUBMITTAL_NOT_ALLOWED',
  stateInvalid: 'SUBMITTAL_STATE_INVALID',
  referenceInvalid: 'SUBMITTAL_REFERENCE_INVALID',
  filesNotReady: 'SUBMITTAL_FILES_NOT_READY',
  noReviewer: 'SUBMITTAL_NO_REVIEWER',
  noReviewerForLocation: 'SUBMITTAL_NO_REVIEWER_FOR_LOCATION',
  routeUnresolved: 'SUBMITTAL_ROUTE_UNRESOLVED',
} as const;
export type SubmittalErrorReason =
  (typeof SUBMITTAL_ERROR_REASONS)[keyof typeof SUBMITTAL_ERROR_REASONS];

const PROBLEMS: Readonly<
  Record<
    SubmittalErrorReason,
    { readonly code: ProblemCode | DocumentControlProblemCode; readonly status: number }
  >
> = {
  [SUBMITTAL_ERROR_REASONS.notFound]: { code: PROBLEM_CODES.notFound, status: 404 },
  [SUBMITTAL_ERROR_REASONS.notAllowed]: { code: PROBLEM_CODES.forbidden, status: 403 },
  [SUBMITTAL_ERROR_REASONS.stateInvalid]: { code: PROBLEM_CODES.recordStateInvalid, status: 422 },
  [SUBMITTAL_ERROR_REASONS.filesNotReady]: {
    code: DOCUMENT_CONTROL_PROBLEM_CODES.submittalFilesNotReady,
    status: 422,
  },
  [SUBMITTAL_ERROR_REASONS.noReviewer]: {
    code: DOCUMENT_CONTROL_PROBLEM_CODES.submittalNoReviewer,
    status: 422,
  },
  [SUBMITTAL_ERROR_REASONS.noReviewerForLocation]: {
    code: DOCUMENT_CONTROL_PROBLEM_CODES.submittalNoReviewerForLocation,
    status: 422,
  },
  [SUBMITTAL_ERROR_REASONS.routeUnresolved]: {
    code: DOCUMENT_CONTROL_PROBLEM_CODES.routeUnresolved,
    status: 422,
  },
  [SUBMITTAL_ERROR_REASONS.referenceInvalid]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: 422,
  },
};

export class SubmittalError extends DomainError {
  constructor(
    readonly reason: SubmittalErrorReason,
    message: string,
  ) {
    const { code, status } = PROBLEMS[reason];
    super(code, status, message);
  }
}

export const notFound = () =>
  new SubmittalError(SUBMITTAL_ERROR_REASONS.notFound, 'The submittal does not exist.');

export const notAllowed = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.notAllowed,
    'You are not allowed to do this on this discipline or location.',
  );

export const ownWork = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.notAllowed,
    'You helped to prepare this, so someone else has to review it.',
  );

export const noLongerTheReviewer = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.notAllowed,
    'Your role on the project no longer answers this review.',
  );

/** A step of the review would have nobody to take it: names the company and the missing right. */
export const noReviewer = (who: string, rights: readonly string[]) =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.noReviewer,
    `${who} has nobody who may do ${rights.map((right) => `"${right}"`).join(' or ')} on this project except whoever prepared, edited or sends this.`,
  );

/** Whoever could take a step is limited to locations, and the submittal's is not one of theirs. */
export const noReviewerForLocation = (who: string, names: boolean) =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.noReviewerForLocation,
    names
      ? `Everyone at ${who} who could review this is limited to other locations.`
      : `This names no location, and everyone at ${who} who could review it is limited to certain locations.`,
  );

export const routeUnresolved = (disciplineCode: string) =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.routeUnresolved,
    `The consultant set for discipline ${disciplineCode} can no longer review on this project. Ask the consultant's side or the client to set it again.`,
  );

export const badReference = (what: string) =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.referenceInvalid,
    `The ${what} does not exist in this project.`,
  );

/** A shop drawing is one sheet, so the approval of it names one file. */
export const oneDrawingFile = () =>
  new RequestValidationError([
    {
      path: 'files.primary',
      message: 'Keep one file as the drawing and mark the others as supporting.',
    },
  ]);

/** A submit of a draft that lacks something: every missing field at once, in `errors[]`. */
export const submittalIncomplete = (fields: readonly string[]) =>
  new RequestValidationError(
    fields.map((path) => ({ path, message: 'Required before this can be submitted.' })),
  );
