import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { systemClock } from '../../../platform/events/clock.js';
import { IdempotencyModule } from '../../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { MoneyGuard, MoneyGuardModule } from '../../../platform/money-guard/index.js';
import { NumberingService } from '../../../platform/numbering/index.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../../platform/workflow/index.js';
import { HoldPointRepository } from '../inspections/hold-point.repository.js';
import { InspectionRepository } from '../inspections/inspection.repository.js';
import { InspectionReviewers } from '../inspections/inspection.reviewers.js';
import { PlatformQualityNumbering } from '../quality.numbering.js';
import { ItpCommands } from './itp.commands.js';
import { ItpController } from './itp.controller.js';
import { ItpReads } from './itp.read.js';
import { itpRegistration } from './itp.registration.js';
import { ItpRepository } from './itp.repository.js';
import { ItpService } from './itp.service.js';
import { ItpWorkflow } from './itp.workflow.js';

const reviewers = () => new InspectionReviewers(new ParticipationRepository());

/** Inspection and test plans (design `docs/design/04-itp.md`, slice ITP-1). */
@Module({
  imports: [IdempotencyModule, MoneyGuardModule, WorkflowModule],
  controllers: [ItpController],
  providers: [
    { provide: ItpRepository, useFactory: () => new ItpRepository() },
    {
      provide: ItpReads,
      inject: [ItpRepository, WorkflowEngineService],
      useFactory: (repository: ItpRepository, engine: WorkflowEngineService) =>
        new ItpReads(repository, async (tx, instanceId, org, user) => {
          const { state } = await engine.get(tx, instanceId);
          const step = state.steps.find(
            (one) =>
              one.status === 'open' &&
              one.candidates.some(
                (candidate) => candidate.userId === user && candidate.organisationId === org,
              ),
          );
          return step ? { stepId: step.id, rowVersion: step.rowVersion } : null;
        }),
    },
    {
      provide: ItpService,
      inject: [
        ItpRepository,
        ItpReads,
        NumberingService,
        WorkflowEngineService,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: ItpRepository,
        reads: ItpReads,
        numbering: NumberingService,
        engine: WorkflowEngineService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new ItpService({
          repository,
          reads,
          wbs: new InspectionRepository(),
          holdPoints: new HoldPointRepository(),
          reviewers: reviewers(),
          numbering: new PlatformQualityNumbering(numbering),
          engine,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
    {
      provide: ItpCommands,
      inject: [ItpReads, IdempotencyService],
      useFactory: (reads: ItpReads, idempotency: IdempotencyService) =>
        new ItpCommands({ detail: (tx, caller, id) => reads.receipt(tx, caller, id) }, idempotency),
    },
    {
      provide: ItpWorkflow,
      inject: [ItpRepository],
      useFactory: (repository: ItpRepository) =>
        new ItpWorkflow(repository, reviewers(), systemClock),
    },
  ],
})
export class ItpModule implements OnModuleInit {
  constructor(
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(ItpWorkflow) private readonly plans: ItpWorkflow,
  ) {}

  onModuleInit(): void {
    this.workflows.register(itpRegistration(this.plans));
  }
}
