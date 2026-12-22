import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { SignatureVerifier } from './ports.js';

/** A part of the engine that is not connected yet. It names itself, so the log says what to wire. */
export class WorkflowPortMissingError extends DomainError {
  constructor(readonly port: string) {
    super(
      PROBLEM_CODES.serviceUnavailable,
      503,
      `The workflow engine has no ${port} connected yet.`,
    );
  }
}

export const missingSignatureVerifier: SignatureVerifier = {
  verify: () => Promise.reject(new WorkflowPortMissingError('signature verifier')),
};
