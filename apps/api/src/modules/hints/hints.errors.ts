import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/** One answer for "off", "not yours" and "not there", so none can be told from another. */
export class HintNotFoundError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.notFound, 404, 'Not found.');
  }
}

export class HintSubjectStateError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.aiHintSubjectStateInvalid,
      422,
      'Hints before sending need your own draft; hints for a review need an open step of yours.',
    );
  }
}

export class HintNoFileError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.aiHintNoFile, 422, 'There is no scanned PDF to review here.');
  }
}

export class HintBudgetExhaustedError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.aiHintBudgetExhausted, 422, 'This month\u2019s budget for AI is used up.');
  }
}

export class HintNotActionableError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.aiHintNotActionable, 422, 'This hint can no longer be acted on so.');
  }
}

export class HintRateLimitedError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.rateLimited, 429, 'Too many requests for hints this hour.');
  }
}
