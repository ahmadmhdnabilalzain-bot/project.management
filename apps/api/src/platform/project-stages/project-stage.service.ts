import { PROBLEM_CODES } from '@pm/contracts';
import { type DecideOptions, type Principal, stageAllows } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import { readProjectStage } from '../authz/project-stage-reader.js';
import type { Database } from '../database/database.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { DomainError } from '../errors/domain-error.js';
import {
  fingerprintRequest,
  type IdempotencyResult,
  type IdempotencyService,
} from '../idempotency/index.js';
import type {
  EarlyWorksRequest,
  OpenStageRequest,
  StageResponse,
  StageView,
} from './project-stage.contract.js';
import type { ProjectStages } from './project-stages.js';
import { refuseStageAdmin } from './stage-authority.js';

/** A stage command as the controller received it, already authorised on `projectId`. */
export interface StageCommand<Body> {
  readonly caller: Principal;
  readonly projectId: string;
  readonly key: string;
  readonly body: Body;
}

/** The stage routes: each command runs at most once per idempotency key. */
export class ProjectStageService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly stages: ProjectStages,
    private readonly logger: Pick<PinoLogger, 'info'>,
    private readonly options: DecideOptions = {},
  ) {}

  get(caller: Principal, projectId: string): Promise<StageView> {
    const { tenantId } = caller;
    return this.database.withScope({ tenantId, projectId }, async (tx) => {
      const state = await this.stateOf(tx, tenantId, projectId);
      const question = { principal: caller, projectId, lock: false };
      const refusal = await refuseStageAdmin(tx, question, this.options);
      const allowed = refusal === undefined;
      return {
        ...state,
        mayOpen: allowed && (await this.stages.canOpen(tx, { tenantId, projectId })),
        mayMarkEarlyWorks: allowed && !state.earlyWorks,
        submissionsOpen: stageAllows('submittal:create', state.stage, state.earlyWorks),
      };
    });
  }

  open(command: StageCommand<OpenStageRequest>): Promise<IdempotencyResult> {
    const { caller, projectId, body } = command;
    return this.run(command, '/v1/projects/{projectId}/stage/open', (tx) =>
      this.stages.open(tx, {
        tenantId: caller.tenantId,
        projectId,
        to: body.stage,
        reason: body.reason,
        evidence: body.evidence,
        actorId: caller.userId,
      }),
    );
  }

  markEarlyWorks(command: StageCommand<EarlyWorksRequest>): Promise<IdempotencyResult> {
    const { caller, projectId, body } = command;
    return this.run(command, '/v1/projects/{projectId}/stage/early-works', (tx) =>
      this.stages.markEarlyWorks(tx, {
        tenantId: caller.tenantId,
        projectId,
        evidence: body.evidence,
        actorId: caller.userId,
      }),
    );
  }

  private run(
    { caller, projectId, key, body }: StageCommand<unknown>,
    routeTemplate: string,
    change: (tx: TenantTransaction) => Promise<unknown>,
  ): Promise<IdempotencyResult> {
    const request = {
      tenantId: caller.tenantId,
      userId: caller.userId,
      projectId,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate,
        pathParams: { projectId },
        body,
      }),
    };
    return this.idempotency.execute(request, async (tx) => {
      // First, so a project that does not exist answers 404 and nothing is attempted on it.
      await this.stateOf(tx, caller.tenantId, projectId);
      await this.assertMayAdminister(tx, caller, projectId);
      await change(tx);
      return {
        status: 200,
        headers: {},
        body: await this.stateOf(tx, caller.tenantId, projectId),
      };
    });
  }

  private async assertMayAdminister(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
  ): Promise<void> {
    const question = { principal, projectId, lock: true };
    const refusal = await refuseStageAdmin(tx, question, this.options);
    if (refusal === undefined) return;
    this.logger.info(
      { principalId: principal.userId, projectId, effect: 'deny', reason: refusal },
      'Stage command refused',
    );
    throw new DomainError(
      PROBLEM_CODES.forbidden,
      403,
      'You are not permitted to perform this action.',
    );
  }

  private async stateOf(
    tx: TenantTransaction,
    tenantId: string,
    projectId: string,
  ): Promise<StageResponse> {
    const state = await readProjectStage(tx, { tenantId, projectId });
    if (state === undefined) {
      throw new DomainError(PROBLEM_CODES.notFound, 404, 'Project not found.');
    }
    return state;
  }
}
