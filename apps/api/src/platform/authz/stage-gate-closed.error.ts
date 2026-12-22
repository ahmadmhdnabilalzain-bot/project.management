import { PROBLEM_CODES } from '@pm/contracts';
import type { ProjectStage } from '@pm/policy';
import { DomainError } from '../errors/domain-error.js';

const UNPROCESSABLE = 422;

/**
 * The caller holds the permission, but the project's stage blocks this kind of write (tender
 * design section 2.2). Raised only after `decide` allows, so it tells an outsider nothing.
 */
export class StageGateClosedError extends DomainError {
  constructor(resource: string, stage: ProjectStage) {
    super(
      PROBLEM_CODES.stageGateClosed,
      UNPROCESSABLE,
      `This cannot be changed while the project is at stage ${stage}.`,
      { clientParams: { resource, stage } },
    );
  }
}
