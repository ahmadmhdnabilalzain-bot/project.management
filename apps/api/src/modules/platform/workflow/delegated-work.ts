import type { Principal } from '@pm/policy';
import { dubaiDateOf } from '../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import { delegatesOf } from './domain/delegation.js';
import type { DelegationRepository } from './persistence/delegation-repository.js';
import type { ActorContext } from './ports.js';
import type { StepDecisionService } from './step-decision.service.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

const HTTP_NOT_FOUND = 404;

/** A step that waits in somebody's work list. */
export interface WaitingStep {
  readonly instanceId: string;
  readonly stepId: string;
}

/**
 * What waits for a person because a colleague handed their steps over. Read when asked, never
 * copied: a delegation that starts, ends or is revoked needs nothing else to happen.
 */
export class DelegatedWork {
  constructor(
    private readonly engine: Pick<WorkflowEngineService, 'get'>,
    private readonly decisions: Pick<StepDecisionService, 'delegateMayRecord'>,
    private readonly delegations: Pick<DelegationRepository, 'inForce'>,
    private readonly clock: Clock,
  ) {}

  /** The colleagues whose steps reach this person today, on the bound project. */
  async delegatorsOf(
    tx: TenantTransaction,
    { userId, organisationId }: Pick<ActorContext, 'userId' | 'organisationId'>,
  ): Promise<readonly string[]> {
    const today = dubaiDateOf(this.clock.now());
    const links = await this.delegations.inForce(tx, organisationId, today, null);
    return [...new Set(links.map((link) => link.from))].filter(
      (from) => from !== userId && delegatesOf(links, from).includes(userId),
    );
  }

  /** Whether the person may take this step for a colleague, by the rule a decision is judged by. */
  async mayTake(
    tx: TenantTransaction,
    { instanceId, stepId }: WaitingStep,
    actor: Pick<ActorContext, 'userId' | 'organisationId'>,
    principal: Principal,
  ): Promise<boolean> {
    try {
      const { state } = await this.engine.get(tx, instanceId);
      const step = state.steps.find((candidate) => candidate.id === stepId);
      // While a question waits, the step is nobody's to decide.
      if (step?.status !== 'open' || step.awaitingSince !== null) return false;
      return await this.decisions.delegateMayRecord(tx, { state, step, actor, principal });
    } catch (error) {
      // A record this person cannot see is no work of theirs; anything else is a fault.
      if (error instanceof DomainError && error.status === HTTP_NOT_FOUND) return false;
      throw error;
    }
  }
}
