/** The refusals of an authority visit, so one file answers "why was I refused". */
import { AUTHORITY_PROBLEM_CODES, QUALITY_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const visitNotOpen = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.authorityInspectionNotOpen,
    422,
    'The visit does not take this now.',
  );

export const actionNotOpen = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.authorityActionNotOpen,
    422,
    'The action does not take this now.',
  );

export const reportRequired = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.authorityReportRequired,
    422,
    'Upload the authority’s report first.',
  );

/** `fields` names what the result lacks or must not carry. */
export const resultIncomplete = (fields: readonly string[]): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.authorityInspectionNotOpen,
    422,
    'This result does not fit the visit.',
    { fieldErrors: fields.map((path) => ({ path, message: 'RESULT_DOES_NOT_FIT' })) },
  );

export const periodPassed = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.authorityInspectionNotOpen,
    422,
    'The period asked for has already passed.',
    { fieldErrors: [{ path: 'windowEnd', message: 'PERIOD_PASSED' }] },
  );

export const actionsOpen = (openCount: number, chainRootId: string): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.authorityActionsOpen,
    422,
    'Comments of an earlier visit here are still open. Ask for a re-inspection.',
    { clientParams: { openCount, chainRootId } },
  );

export const reinspectionNotAllowed = (): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.reinspectionNotAllowed,
    422,
    'This visit does not take a re-inspection now.',
  );
