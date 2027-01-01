import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { systemClock } from '../../../platform/events/clock.js';
import { Outbox } from '../../../platform/events/outbox.js';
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
import { InspectionRepository } from '../inspections/inspection.repository.js';
import { InspectionReviewers } from '../inspections/inspection.reviewers.js';
import { PlatformQualityNumbering } from '../quality.numbering.js';
import { NcrChoiceReads } from './ncr.choices.js';
import { NcrViews } from './ncr.view.js';
import { NcrCloseService } from './ncr-close.service.js';
import { NcrCostController } from './ncr-cost.controller.js';
import { NcrCostRepository } from './ncr-cost.repository.js';
import { NcrCostService } from './ncr-cost.service.js';
import { NcrDraftService } from './ncr-draft.service.js';
import { NcrResponseService } from './ncr-response.service.js';
import { NcrActions } from './ncr.actions.js';
import { NcrWrites } from './ncr.changes.js';
import { NcrCommands } from './ncr.commands.js';
import { NcrController } from './ncr.controller.js';
import { NcrReads } from './ncr.read.js';
import { ncrRegistration } from './ncr.registration.js';
import { NcrRepository } from './ncr.repository.js';
import { NcrWorkflow } from './ncr.workflow.js';

const reviewers = () => new InspectionReviewers(new ParticipationRepository());

/** Non-conformance reports (design `docs/design/04-quality.md` §2.6, §3.3). */
@Module({
  imports: [IdempotencyModule, MoneyGuardModule, WorkflowModule],
  controllers: [NcrController, NcrCostController],
  providers: [
    { provide: NcrRepository, useFactory: () => new NcrRepository() },
    {
      provide: NcrReads,
      inject: [NcrRepository, WorkflowEngineService],
      useFactory: (repository: NcrRepository, engine: WorkflowEngineService) =>
        new NcrReads(
          repository,
          new InspectionRepository(),
          async (tx, instanceId, org, user) => {
            const { state } = await engine.get(tx, instanceId);
            const step = state.steps.find(
              (one) =>
                one.status === 'open' &&
                one.candidates.some(
                  (candidate) => candidate.userId === user && candidate.organisationId === org,
                ),
            );
            return step ? { stepId: step.id, rowVersion: step.rowVersion } : null;
          },
          new NcrViews(new InspectionRepository(), new NcrCostRepository()),
        ),
    },
    {
      provide: NcrChoiceReads,
      inject: [NcrRepository],
      useFactory: (repository: NcrRepository) =>
        new NcrChoiceReads(repository, new InspectionRepository()),
    },
    {
      provide: NcrWrites,
      inject: [NcrRepository, NcrReads, AuditWriter],
      useFactory: (repository: NcrRepository, reads: NcrReads, audit: AuditWriter) =>
        new NcrWrites({ repository, reads, audit, clock: systemClock }),
    },
    {
      provide: NcrDraftService,
      inject: [NcrRepository, NcrWrites, NumberingService, MoneyGuard],
      useFactory: (
        repository: NcrRepository,
        writes: NcrWrites,
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
      ) =>
        new NcrDraftService({
          repository,
          writes,
          inspections: new InspectionRepository(),
          reviewers: reviewers(),
          numbering: new PlatformQualityNumbering(numbering),
          moneyGuard,
          outbox: new Outbox(),
          clock: systemClock,
        }),
    },
    {
      provide: NcrResponseService,
      inject: [NcrRepository, NcrWrites, NumberingService, WorkflowEngineService, MoneyGuard],
      useFactory: (
        repository: NcrRepository,
        writes: NcrWrites,
        numbering: NumberingService,
        engine: WorkflowEngineService,
        moneyGuard: MoneyGuard,
      ) =>
        new NcrResponseService({
          repository,
          writes,
          inspections: new InspectionRepository(),
          numbering: new PlatformQualityNumbering(numbering),
          engine,
          moneyGuard,
          clock: systemClock,
        }),
    },
    {
      provide: NcrCostService,
      inject: [NcrReads, NcrWrites, MoneyGuard],
      useFactory: (reads: NcrReads, writes: NcrWrites, moneyGuard: MoneyGuard) =>
        new NcrCostService({
          costs: new NcrCostRepository(),
          reads,
          writes,
          moneyGuard,
          clock: systemClock,
        }),
    },
    {
      provide: NcrCloseService,
      inject: [NcrRepository, NcrWrites, MoneyGuard],
      useFactory: (repository: NcrRepository, writes: NcrWrites, moneyGuard: MoneyGuard) =>
        new NcrCloseService({
          repository,
          writes,
          costs: new NcrCostRepository(),
          inspections: new InspectionRepository(),
          moneyGuard,
          outbox: new Outbox(),
          clock: systemClock,
        }),
    },
    {
      provide: NcrCommands,
      inject: [NcrReads, IdempotencyService],
      useFactory: (reads: NcrReads, idempotency: IdempotencyService) =>
        new NcrCommands(reads, idempotency),
    },
    {
      provide: NcrActions,
      inject: [NcrCommands, NcrReads],
      useFactory: (commands: NcrCommands, reads: NcrReads) => new NcrActions(commands, reads),
    },
    {
      provide: NcrWorkflow,
      inject: [NcrRepository],
      useFactory: (repository: NcrRepository) =>
        new NcrWorkflow(repository, reviewers(), systemClock),
    },
  ],
})
export class NcrModule implements OnModuleInit {
  constructor(
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(NcrWorkflow) private readonly ncrs: NcrWorkflow,
  ) {}

  onModuleInit(): void {
    this.workflows.register(ncrRegistration(this.ncrs));
  }
}
