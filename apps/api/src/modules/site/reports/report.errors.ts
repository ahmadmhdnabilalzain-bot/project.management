import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export class ReportNotFoundError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
  }
}

export class ReportForbiddenError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.forbidden, 403, 'You are not permitted to do this on this report.');
  }
}

const refusal = (code: ProblemCode, message: string) =>
  class extends DomainError {
    constructor() {
      super(code, 422, message);
    }
  };

export const ReportNotEditableError = refusal(
  PROBLEM_CODES.dsrNotEditable,
  'The report or the section is sent or locked.',
);
export const ReportNotLockedError = refusal(
  PROBLEM_CODES.dsrNotLocked,
  'Only a locked report is amended.',
);
export const ReportDuplicateError = refusal(
  PROBLEM_CODES.dsrDuplicate,
  'A report of this company for the day already covers that place.',
);
export const LateReasonRequiredError = refusal(
  PROBLEM_CODES.dsrLateReasonRequired,
  'A late report needs its reason.',
);
export const WeatherMissingError = refusal(
  PROBLEM_CODES.dsrWeatherMissing,
  'Nothing tells the weather of that day.',
);
export const SiteStatusMissingError = refusal(
  PROBLEM_CODES.dsrSiteStatusMissing,
  'Say whether the site worked.',
);
export const SectionOpenError = refusal(
  PROBLEM_CODES.dsrSectionOpen,
  'A section has not been handed over.',
);
export const SectionEmptyError = refusal(
  PROBLEM_CODES.dsrSectionEmpty,
  'The section says neither what was done nor that nothing was.',
);
export const ManpowerMissingError = refusal(
  PROBLEM_CODES.dsrManpowerMissing,
  'Type the number of workers for each trade.',
);
