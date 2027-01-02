import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

export class AssistantNotEnabledError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.assistantNotEnabled, 422, 'The assistant is not switched on here.');
  }
}

export class AssistantBudgetExhaustedError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.assistantBudgetExhausted,
      422,
      'This month’s budget of the assistant is used up.',
    );
  }
}

export class AiStatementNotAcceptedError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.aiStatementNotAccepted,
      422,
      'Accept the current processing statement before switching the assistant on.',
    );
  }
}

export class AiGovernmentApprovalRequiredError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.aiGovernmentApprovalRequired,
      422,
      'AI is off for government clients and cannot be switched on.',
    );
  }
}

export class AiBudgetRequiredError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.aiBudgetRequired,
      422,
      'Set a monthly budget above zero before switching the assistant on.',
    );
  }
}

export class AiClassNotAllowedError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.aiClassNotAllowed, 422, 'Data of class S3 or S4 never reaches a model.');
  }
}

export class AssistantProjectNotFoundError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.notFound, 404, 'No such project.');
  }
}

export class AssistantTurnInProgressError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.assistantTurnInProgress,
      422,
      'Your previous question is still being answered.',
    );
  }
}

/** A retry of a question that was answered while the tenant keeps nothing. */
export class AssistantAnswerNotKeptError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.assistantAnswerNotKept,
      422,
      'This question was already answered, and the answer is not kept. Ask it again if needed.',
    );
  }
}

/** 429 with how long to wait; the controller turns `retryAfterSeconds` into the header. */
export class AssistantRateLimitedError extends DomainError {
  readonly retryAfterSeconds = 600;

  constructor() {
    super(PROBLEM_CODES.rateLimited, 429, 'Too many questions in the last hour. Try again later.');
  }
}

export class AssistantKeyReusedError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.idempotencyKeyReused,
      409,
      'This Idempotency-Key was used for another question.',
    );
  }
}

/** A conversation or turn that is missing or is somebody else's: the two look the same. */
export class AssistantConversationNotFoundError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.notFound, 404, 'No such conversation.');
  }
}

export class AssistantReferenceError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.referenceInvalid, 422, 'No such conversation.');
  }
}
