import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard, MoneyGuardModule } from '../../platform/money-guard/index.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { ParticipationRepository } from '../auth-session/index.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { HseLimitController } from './limits/hse-limit.controller.js';
import { HseLimitRepository } from './limits/hse-limit.repository.js';
import { HseLimitService } from './limits/hse-limit.service.js';
import { incidentControllers, incidentProviders } from './incidents/incident.providers.js';
import { StatisticsController, statisticsProviders } from './statistics/statistics.providers.js';
import { permitAttachments } from './permits/permit.attachments.js';
import { PermitCommands } from './permits/permit.commands.js';
import { PermitController } from './permits/permit.controller.js';
import { PermitEvaluation } from './permits/permit.evaluation.js';
import { PermitLifecycle } from './permits/permit.lifecycle.service.js';
import { PermitRenewal } from './permits/permit.renewal.service.js';
import { permitRegistration } from './permits/permit.parts.js';
import { PermitReads } from './permits/permit.read.js';
import { PermitRepository } from './permits/permit.repository.js';
import { PermitRequests } from './permits/permit.requests.js';
import { PermitReviewers } from './permits/permit.reviewers.js';
import { PermitService } from './permits/permit.service.js';
import { PermitTransitions } from './permits/permit.transitions.js';
import { PermitWorkflow } from './permits/permit.workflow.js';

/**
 * Health, safety and environment (spec 04, designs `docs/design/04-hse-*.md`). Permits to work are
 * built (`permits/`); incidents are wired from `incidents/`. Registered in `modules/registry.ts`.
 */
@Module({
  imports: [AttachmentsModule, IdempotencyModule, MoneyGuardModule, WorkflowModule],
  controllers: [PermitController, HseLimitController, StatisticsController, ...incidentControllers],
  providers: [
    ...incidentProviders,
    ...statisticsProviders,
    { provide: PermitRepository, useFactory: () => new PermitRepository() },
    { provide: HseLimitRepository, useFactory: () => new HseLimitRepository() },
    {
      provide: HseLimitService,
      inject: [HseLimitRepository, MoneyGuard, AuditWriter],
      useFactory: (repository: HseLimitRepository, moneyGuard: MoneyGuard, audit: AuditWriter) =>
        new HseLimitService({ repository, moneyGuard, audit, clock: systemClock }),
    },
    {
      provide: PermitEvaluation,
      inject: [PermitRepository, HseLimitRepository],
      useFactory: (repository: PermitRepository, limits: HseLimitRepository) =>
        new PermitEvaluation(repository, limits),
    },
    {
      provide: PermitTransitions,
      inject: [PermitRepository, AuditWriter],
      useFactory: (repository: PermitRepository, audit: AuditWriter) =>
        new PermitTransitions({ repository, audit, outbox: new Outbox() }),
    },
    {
      provide: PermitReads,
      inject: [PermitRepository, PermitEvaluation, WorkflowEngineService],
      useFactory: (
        repository: PermitRepository,
        evaluation: PermitEvaluation,
        engine: WorkflowEngineService,
      ) =>
        new PermitReads({
          repository,
          evaluation,
          clock: systemClock,
          openStepOf: async (tx, instanceId, organisationId, userId) => {
            const { state } = await engine.get(tx, instanceId);
            for (const step of state.steps.filter((one) => one.status === 'open')) {
              const deciders = await engine.mayDecide(tx, instanceId, step.id);
              const mine = deciders.some(
                (one) => one.userId === userId && one.organisationId === organisationId,
              );
              if (mine) return { stepId: step.id, stepKey: step.key, rowVersion: step.rowVersion };
            }
            return null;
          },
        }),
    },
    {
      provide: PermitService,
      inject: [
        PermitRepository,
        PermitReads,
        HseLimitRepository,
        NumberingService,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: PermitRepository,
        reads: PermitReads,
        limits: HseLimitRepository,
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new PermitService({
          repository,
          reads,
          limits,
          numbering,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
    {
      provide: PermitLifecycle,
      inject: [
        PermitRepository,
        PermitReads,
        PermitEvaluation,
        PermitTransitions,
        WorkflowEngineService,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: PermitRepository,
        reads: PermitReads,
        evaluation: PermitEvaluation,
        transitions: PermitTransitions,
        engine: WorkflowEngineService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new PermitLifecycle({
          repository,
          reads,
          evaluation,
          transitions,
          engine,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
    {
      provide: PermitRenewal,
      inject: [PermitRepository, PermitReads, PermitEvaluation, PermitTransitions, AuditWriter],
      useFactory: (
        repository: PermitRepository,
        reads: PermitReads,
        evaluation: PermitEvaluation,
        transitions: PermitTransitions,
        audit: AuditWriter,
      ) =>
        new PermitRenewal({
          repository,
          reads,
          evaluation,
          transitions,
          audit,
          clock: systemClock,
        }),
    },
    {
      provide: PermitCommands,
      inject: [PermitReads, IdempotencyService],
      useFactory: (reads: PermitReads, idempotency: IdempotencyService) =>
        new PermitCommands(reads, idempotency),
    },
    {
      provide: PermitRequests,
      inject: [Database, PermitReads, PermitCommands],
      useFactory: (database: Database, reads: PermitReads, commands: PermitCommands) =>
        new PermitRequests(database, reads, commands),
    },
    {
      provide: PermitWorkflow,
      inject: [PermitRepository, PermitEvaluation, PermitTransitions],
      useFactory: (
        repository: PermitRepository,
        evaluation: PermitEvaluation,
        transitions: PermitTransitions,
      ) =>
        new PermitWorkflow({
          repository,
          evaluation,
          transitions,
          reviewers: new PermitReviewers(new ParticipationRepository()),
          clock: systemClock,
        }),
    },
  ],
})
export class HseModule implements OnModuleInit {
  constructor(
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(PermitWorkflow) private readonly permits: PermitWorkflow,
    @Inject(AttachableRecordRegistry) private readonly attachables: AttachableRecordRegistry,
    @Inject(Database) private readonly database: Database,
    @Inject(PermitRepository) private readonly repository: PermitRepository,
  ) {}

  onModuleInit(): void {
    this.workflows.register(permitRegistration(this.permits));
    this.attachables.register(permitAttachments(this.database, this.repository));
  }
}
