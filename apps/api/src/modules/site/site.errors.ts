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
      'Only the client side, the main contractor or the administrator sets who reports.',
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
