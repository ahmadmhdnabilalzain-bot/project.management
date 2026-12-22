import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

/**
 * The module is switched off on this installation. 404 for every caller; 503 only for a signed
 * device request, so that the device keeps its data and retries.
 */
export class ModuleDisabledError extends DomainError {
  constructor(status: 404 | 503 = 404) {
    super(PROBLEM_CODES.moduleDisabled, status, 'This module is not enabled on this installation.');
  }
}
