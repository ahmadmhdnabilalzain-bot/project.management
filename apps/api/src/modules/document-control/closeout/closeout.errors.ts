import { DOCUMENT_CONTROL_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import {
  notFound,
  SUBMITTAL_ERROR_REASONS,
  SubmittalError,
} from '../submittals/submittal.errors.js';

export const noSuchPoint = notFound;

export const answersClosed = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.stateInvalid,
    'Points are answered on the draft of a new revision, by the company that sends it.',
  );

export const pointClosed = () =>
  new SubmittalError(SUBMITTAL_ERROR_REASONS.stateInvalid, 'This point is closed.');

export const nothingToJudge = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.stateInvalid,
    'Only an answered point can be closed or reopened.',
  );

export const notAFileOfTheRevision = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.referenceInvalid,
    'Attach the file to this revision first, then name it.',
  );

export const notTheJudge = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.notAllowed,
    'Only a reviewer of the step that is open now may close or reopen a point.',
  );

export const reopenedWithApproval = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.stateInvalid,
    'A point is reopened, so this cannot be approved. Choose another code, or close the point.',
  );

export const pointsUnanswered = (openCount: number) =>
  new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.resubmissionActionsOpen,
    422,
    'Answer every open point of the last review before this is sent.',
    { clientParams: { openCount } },
  );
