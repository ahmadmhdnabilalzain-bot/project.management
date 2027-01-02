import { HSE_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const monthTaken = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.manHoursPeriodDuplicate,
    409,
    'This company already has an entry for this month. Correct that one.',
  );

export const ownConfirmation = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.manHoursOwnConfirmation,
    403,
    'Another person confirms the hours you entered.',
  );
