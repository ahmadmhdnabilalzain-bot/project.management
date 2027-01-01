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
      'Accept the current processing statement before switching this on.',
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
      'Set a monthly budget above zero before switching this on.',
    );
  }
}

export class AiClassNotAllowedError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.aiClassNotAllowed, 422, 'Data of class S3 or S4 never reaches a model.');
  }
}

export class AiGuestTermsMissingError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.aiGuestTermsMissing,
      422,
      'Confirm that the companies invited to this project were told their documents may be sent.',
    );
  }
}

export class AssistantProjectNotFoundError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.notFound, 404, 'No such project.');
  }
}
