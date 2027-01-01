import { HSE_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const occurredInFuture = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentOccurredInFuture,
    422,
    'The time of the incident is in the future.',
  );

export const identifierInText = (field: string): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.personalIdentifierInText,
    422,
    `"${field}" holds an identity or passport number. Record who was hurt on their case, not in the text.`,
    { clientParams: { field } },
  );
