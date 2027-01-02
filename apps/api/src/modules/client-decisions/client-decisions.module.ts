import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { CalendarService, DrizzleCalendarSettings } from '../../platform/calendar/index.js';
import { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { NumberingModule, NumberingService } from '../../platform/numbering/index.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { SearchSourceRegistry, SearchSourcesModule } from '../../platform/search/index.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { DecisionAnswering } from './decision-answering.service.js';
import { DecisionLifecycleController } from './decision-lifecycle.controller.js';
import { DecisionLifecycle } from './decision-lifecycle.service.js';
import { DecisionSteps } from './decision-steps.js';
import { DecisionQuestionController } from './decision-question.controller.js';
import { DecisionQuestions } from './decision-question.service.js';
import { DecisionPartsService } from './decision-parts.service.js';
import { buildDecisionWorkflow, decisionRegistration } from './decision.registration.js';
import { DecisionWorkflow } from './decision.workflow.js';
import { decisionFiles } from './decision.attachments.js';
import { DecisionCommands } from './decision.commands.js';
import { DecisionController } from './decision.controller.js';
import { buildClientDecisions, ClientDecisions } from './decision.reads.js';
import { DECISION_CLOCK } from './decision.http.js';
import { DecisionRepository } from './decision.repository.js';
import { decisionSearchSource } from './decision.search.js';
import { DecisionService } from './decision.service.js';
import {
  type ApprovalSignatures,
  DECISION_APPROVAL_SIGNATURES,
  UNSIGNED_APPROVALS_REFUSED,
} from './decision.signing.js';

/**
 * The decisions asked of the client (design `client-decisions-and-owner-brief.md`): drafts with
 * their options, links and files, and their way to an answer through the approval engine.
 */
@Module({
  imports: [
    AttachmentsModule,
    IdempotencyModule,
    NumberingModule,
    WorkflowModule,
    SearchSourcesModule,
  ],
  controllers: [DecisionQuestionController, DecisionController, DecisionLifecycleController],
  providers: [
    { provide: DECISION_CLOCK, useValue: systemClock },
    { provide: DecisionRepository, useFactory: () => new DecisionRepository() },
    {
      provide: DecisionService,
      inject: [
        Database,
        DecisionRepository,
        RecordGrantService,
        AuditWriter,
        DECISION_CLOCK,
        PinoLogger,
      ],
      useFactory: (
        database: Database,
        repository: DecisionRepository,
        grants: RecordGrantService,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) => {
        logger.setContext(DecisionService.name);
        const calendars = new CalendarService(new DrizzleCalendarSettings());
        return new DecisionService({
          database,
          repository,
          grants,
          audit,
          calendar: (tx) => calendars.forTenant(tx),
          clock,
          logger,
        });
      },
    },
    {
      provide: ClientDecisions,
      inject: [Database, DecisionRepository, DECISION_CLOCK],
      useFactory: buildClientDecisions,
    },
    {
      provide: DecisionPartsService,
      inject: [DecisionService, DecisionRepository, DECISION_CLOCK],
      useFactory: (decisions: DecisionService, repository: DecisionRepository, clock: Clock) =>
        new DecisionPartsService(decisions, repository, clock),
    },
    {
      provide: DecisionSteps,
      inject: [DecisionService, DecisionRepository, DECISION_CLOCK, PinoLogger],
      useFactory: (
        decisions: DecisionService,
        repository: DecisionRepository,
        clock: Clock,
        logger: PinoLogger,
      ) => new DecisionSteps({ decisions, repository, clock, logger }),
    },
    {
      provide: DecisionQuestions,
      inject: [DecisionSteps, DECISION_CLOCK],
      useFactory: (steps: DecisionSteps, clock: Clock) => new DecisionQuestions(steps, clock),
    },
    {
      provide: DecisionAnswering,
      inject: [DecisionSteps, DecisionService, WorkflowEngineService],
      useFactory: (
        steps: DecisionSteps,
        decisions: DecisionService,
        engine: WorkflowEngineService,
      ) => new DecisionAnswering({ steps, decisions, engine }),
    },
    {
      provide: DecisionLifecycle,
      inject: [
        DecisionSteps,
        DecisionService,
        DecisionRepository,
        WorkflowEngineService,
        RecordGrantService,
        NumberingService,
        DECISION_CLOCK,
      ],
      useFactory: (
        steps: DecisionSteps,
        decisions: DecisionService,
        repository: DecisionRepository,
        engine: WorkflowEngineService,
        grants: RecordGrantService,
        numbering: NumberingService,
        clock: Clock,
      ) =>
        new DecisionLifecycle({
          steps,
          decisions,
          repository,
          engine,
          grants,
          numbering,
          clock,
        }),
    },
    { provide: DECISION_APPROVAL_SIGNATURES, useValue: UNSIGNED_APPROVALS_REFUSED },
    {
      provide: DecisionWorkflow,
      inject: [AuditWriter, DECISION_CLOCK, DECISION_APPROVAL_SIGNATURES],
      useFactory: (audit: AuditWriter, clock: Clock, signatures: ApprovalSignatures) =>
        buildDecisionWorkflow(audit, clock, signatures),
    },
    {
      provide: DecisionCommands,
      inject: [DecisionService, IdempotencyService, DECISION_CLOCK],
      useFactory: (decisions: DecisionService, idempotency: IdempotencyService, clock: Clock) =>
        new DecisionCommands(decisions, idempotency, clock),
    },
  ],
  exports: [ClientDecisions],
})
export class ClientDecisionsModule implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(DecisionWorkflow) private readonly workflow: DecisionWorkflow,
    @Inject(SearchSourceRegistry) private readonly search: SearchSourceRegistry,
  ) {}

  onModuleInit(): void {
    this.attachable.register(decisionFiles(this.database));
    this.workflows.register(decisionRegistration(this.workflow));
    this.search.register(decisionSearchSource(new DecisionRepository()));
  }
}
