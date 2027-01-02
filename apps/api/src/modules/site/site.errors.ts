import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

export class ProjectNotFoundError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
  }
}

export class ProjectReadOnlyError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.forbidden, 403, 'Your organisation may only read this project.');
  }
}

export class ReporterListForbiddenError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.forbidden,
      403,
      'Only the client side or the main contractor sets who reports.',
    );
  }
}

export class ProjectWideForbiddenError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.siteSettingsReserved,
      403,
      'On this project the client or the host company sets this.',
    );
  }
}

export class NotReportingOrganisationError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.forbidden,
      403,
      'Only an organisation that reports for this project records its weather.',
    );
  }
}

export class WeatherEntryForbiddenError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.forbidden, 403, 'You are not permitted to change this weather entry.');
  }
}

export class ReporterOrganisationInvalidError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.referenceInvalid,
      422,
      'Every reporting organisation must be taking part in this project.',
    );
  }
}

/** The settings break a rule that spans two fields, checked after the change is applied. */
export class SiteSettingsInvalidError extends DomainError {
  constructor(detail: string) {
    super(PROBLEM_CODES.validationFailed, 400, detail);
  }
}

/** Invented readings must never sit in a real installation's records. A programming error if hit. */
export class DemoWeatherRefusedError extends Error {
  constructor() {
    super('Synthetic demo weather is refused in the production profile.');
    this.name = 'DemoWeatherRefusedError';
  }
}

export class MeetingStateError extends DomainError {
  constructor(message: string) {
    super(PROBLEM_CODES.meetingStateInvalid, 422, message);
  }
}

export class AttendanceIncompleteError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.attendanceIncomplete, 422, 'Record attendance for every invitee first.');
  }
}

export class NotChairError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.forbidden, 403, 'Only the chair organisation changes this meeting.');
  }
}

/** Another meeting or series already holds what this one asked for. */
export class MeetingConflictError extends DomainError {
  constructor(message: string, cause?: unknown) {
    super(PROBLEM_CODES.conflict, 409, message);
    this.cause = cause;
  }

  static codeTaken(cause?: unknown): MeetingConflictError {
    return new MeetingConflictError(
      'Your organisation already uses this code on this project.',
      cause,
    );
  }
}

export class ActionOwnerError extends DomainError {
  constructor(detail: string) {
    super(PROBLEM_CODES.actionOwnerInvalid, 422, detail);
  }
}

export class MinutesIncompleteError extends DomainError {
  constructor(detail: string) {
    super(PROBLEM_CODES.minutesInvalid, 422, detail);
  }
}

export class NotMinutesIssuerError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.forbidden,
      403,
      'Only the company that runs the series writes its minutes.',
    );
  }
}

export class ActionStateError extends DomainError {
  constructor(detail: string) {
    super(PROBLEM_CODES.actionStateInvalid, 422, detail);
  }
}

export class NotActionPartyError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.forbidden, 403, 'Your company or your role does not take this step.');
  }
}

export const unknownMeeting = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The value of "meetingId" does not name a record you can use.',
  );
