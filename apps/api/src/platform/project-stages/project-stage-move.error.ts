import { PROBLEM_CODES } from '@pm/contracts';
import type { ProjectStage } from '@pm/policy';
import { DomainError } from '../errors/domain-error.js';

const UNPROCESSABLE = 422;

/** The project is not at the stage a move starts from. */
export class ProjectStageMoveError extends DomainError {
  constructor(current: ProjectStage, to: ProjectStage) {
    super(
      PROBLEM_CODES.stageTransitionBlocked,
      UNPROCESSABLE,
      `The project is at stage ${current} and cannot move to ${to}.`,
      { clientParams: { stage: current } },
    );
  }
}
