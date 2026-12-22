import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { AssigneeResolver, ModuleRegistry } from './ports.js';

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

/**
 * What the engine still waits for. Each refuses with its own name, so a call fails closed and the
 * log says what to connect; `WorkflowModule` also names them at start-up.
 */
export const missingModuleRegistry: ModuleRegistry = {
  forRecordType: () => {
    throw new WorkflowPortMissingError('record module registry');
  },
};

export const missingAssigneeResolver: AssigneeResolver = {
  resolve: () => Promise.reject(new WorkflowPortMissingError('assignee resolver')),
};

export const MISSING_WORKFLOW_PORTS = ['record module registry', 'assignee resolver'] as const;
