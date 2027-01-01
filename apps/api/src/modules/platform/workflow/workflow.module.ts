import { MoneyGuard } from '../../../platform/money-guard/money-guard.service.js';
import { readProjectStage } from '../../../platform/authz/project-stage-reader.js';
import { type ModuleSwitches, WORKFLOW_ENGINE_RECORD_TYPES } from '@pm/contracts';
import { Inject, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { MODULE_SWITCHES } from '../../../platform/modules/module-switches.token.js';
import { getLoggerToken, InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { CalendarService } from '../../../platform/calendar/calendar.service.js';
import { IdempotencyModule } from '../../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../../platform/idempotency/idempotency.service.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import { DecisionSigning } from '../../signatures/services/decision-signing.js';
import { StepSignatureVerifier } from '../../signatures/services/step-signature-verifier.js';
import { SigningModule } from '../../signatures/signing.module.js';
import { createWorkflowEngine } from './create-engine.js';
import { missingSignatureVerifier } from './missing-ports.js';
import { InstanceRepository } from './persistence/instance-repository.js';
import { TemplateRepository } from './persistence/template-repository.js';
import type { AssigneeResolver, ModuleRegistry, SignatureVerifier } from './ports.js';
import { StepDecisionCommands } from './step-decision.commands.js';
import { StepDecisionService } from './step-decision.service.js';
import { ClarificationCommands } from './clarification.commands.js';
import { DelegationCommands } from './delegation.commands.js';
import { DelegationController } from './delegation.controller.js';
import { DelegationService } from './delegation.service.js';
import { DelegationRepository } from './persistence/delegation-repository.js';
import { WorkItemGateway } from './persistence/work-item-gateway.js';
import { Database } from '../../../platform/database/database.js';
import { systemClock } from '../../../platform/events/clock.js';
import { StepReassignCommands } from './step-reassign.commands.js';
import { StepReassignService } from './step-reassign.service.js';
import { ProjectTemplates } from './project-templates.js';
import { WorkflowDecisionController } from './workflow-decision.controller.js';
import { WorkflowEngineService } from './workflow-engine.service.js';
import { WorkflowRegistry } from './workflow-registry.js';
import {
  WORKFLOW_ASSIGNEE_RESOLVER,
  WORKFLOW_MODULE_REGISTRY,
  WORKFLOW_RECORD_TYPES,
  WORKFLOW_SIGNATURE_VERIFIER,
} from './workflow.tokens.js';

/** One logger context for the module and its command; the decorator below registers its token. */
const LOG_CONTEXT = 'Workflow';

/**
 * The approval and workflow engine (ADR-0014) and its HTTP face. A record module imports this
 * module, injects `WorkflowRegistry` and registers its record type in `onModuleInit`.
 */
@Module({
  imports: [IdempotencyModule, SigningModule],
  controllers: [WorkflowDecisionController, DelegationController],
  providers: [
    // A factory, so that each application has its own registry: it is sealed at its start.
    { provide: WORKFLOW_RECORD_TYPES, useValue: WORKFLOW_ENGINE_RECORD_TYPES },
    {
      provide: WorkflowRegistry,
      inject: [WORKFLOW_RECORD_TYPES, MODULE_SWITCHES],
      useFactory: (recordTypes: readonly string[], switches: ModuleSwitches) =>
        new WorkflowRegistry(recordTypes, (type) => switches.isRecordTypeEnabled(type)),
    },
    {
      provide: ProjectTemplates,
      inject: [WorkflowRegistry, AuditWriter, getLoggerToken(LOG_CONTEXT)],
      useFactory: (
        registry: WorkflowRegistry,
        audit: AuditWriter,
        logger: PinoLogger,
      ): ProjectTemplates =>
        new ProjectTemplates({ registry, templates: new TemplateRepository(), audit, logger }),
    },
    { provide: WORKFLOW_MODULE_REGISTRY, useExisting: WorkflowRegistry },
    { provide: WORKFLOW_ASSIGNEE_RESOLVER, useExisting: WorkflowRegistry },
    { provide: WORKFLOW_SIGNATURE_VERIFIER, useFactory: () => new StepSignatureVerifier() },
    {
      provide: WorkflowEngineService,
      inject: [
        CalendarService,
        AuditWriter,
        getLoggerToken(LOG_CONTEXT),
        WORKFLOW_MODULE_REGISTRY,
        WORKFLOW_ASSIGNEE_RESOLVER,
        WORKFLOW_SIGNATURE_VERIFIER,
        MoneyGuard,
      ],
      useFactory: (
        calendars: CalendarService,
        audit: AuditWriter,
        logger: PinoLogger,
        modules: ModuleRegistry,
        resolver: AssigneeResolver,
        signatures: SignatureVerifier,
        moneyGuard: MoneyGuard,
      ): WorkflowEngineService =>
        createWorkflowEngine({
          calendars,
          audit,
          logger,
          modules,
          resolver,
          signatures,
          moneyGuard,
        }),
    },
    {
      provide: StepDecisionService,
      inject: [
        WorkflowEngineService,
        getLoggerToken(LOG_CONTEXT),
        WORKFLOW_MODULE_REGISTRY,
        MODULE_SWITCHES,
      ],
      useFactory: (
        engine: WorkflowEngineService,
        logger: PinoLogger,
        modules: ModuleRegistry,
        switches: ModuleSwitches,
      ): StepDecisionService =>
        new StepDecisionService({
          engine,
          instances: new InstanceRepository(),
          templates: new TemplateRepository(),
          modules,
          switches,
          stageOf: readProjectStage,
          logger,
        }),
    },
    {
      provide: StepDecisionCommands,
      inject: [
        StepDecisionService,
        WorkflowEngineService,
        DecisionSigning,
        IdempotencyService,
        getLoggerToken(LOG_CONTEXT),
      ],
      useFactory: (
        decisions: StepDecisionService,
        engine: WorkflowEngineService,
        signing: DecisionSigning,
        idempotency: IdempotencyService,
        logger: PinoLogger,
      ): StepDecisionCommands =>
        new StepDecisionCommands({ decisions, engine, signing, idempotency, logger }),
    },
    {
      provide: ClarificationCommands,
      inject: [
        StepDecisionService,
        WorkflowEngineService,
        IdempotencyService,
        getLoggerToken(LOG_CONTEXT),
      ],
      useFactory: (
        decisions: StepDecisionService,
        engine: WorkflowEngineService,
        idempotency: IdempotencyService,
        logger: PinoLogger,
      ): ClarificationCommands =>
        new ClarificationCommands({ decisions, engine, idempotency, logger }),
    },
    {
      provide: DelegationCommands,
      inject: [
        WorkflowEngineService,
        IdempotencyService,
        Database,
        AuditWriter,
        getLoggerToken(LOG_CONTEXT),
      ],
      useFactory: (
        engine: WorkflowEngineService,
        idempotency: IdempotencyService,
        database: Database,
        audit: AuditWriter,
        logger: PinoLogger,
      ): DelegationCommands => {
        const delegations = new DelegationService({
          engine,
          delegations: new DelegationRepository(),
          templates: new TemplateRepository(),
          workItems: new WorkItemGateway(),
          audit,
          logger,
          clock: systemClock,
        });
        return new DelegationCommands(delegations, idempotency, database);
      },
    },
    {
      provide: StepReassignCommands,
      inject: [
        WorkflowEngineService,
        IdempotencyService,
        getLoggerToken(LOG_CONTEXT),
        WORKFLOW_MODULE_REGISTRY,
        WORKFLOW_ASSIGNEE_RESOLVER,
        MODULE_SWITCHES,
      ],
      useFactory: (
        engine: WorkflowEngineService,
        idempotency: IdempotencyService,
        logger: PinoLogger,
        modules: ModuleRegistry,
        resolver: AssigneeResolver,
        switches: ModuleSwitches,
      ): StepReassignCommands => {
        const reassignments = new StepReassignService({
          engine,
          instances: new InstanceRepository(),
          templates: new TemplateRepository(),
          modules,
          resolver,
          companies: new ParticipationRepository(),
          switches,
          stageOf: readProjectStage,
          logger,
        });
        return new StepReassignCommands(reassignments, idempotency, logger);
      },
    },
  ],
  // A record module registers on the first and submits through the second; signing asks the third.
  exports: [WorkflowRegistry, WorkflowEngineService, StepDecisionService, ProjectTemplates],
})
export class WorkflowModule implements OnApplicationBootstrap {
  constructor(
    @Inject(WorkflowRegistry) private readonly registry: WorkflowRegistry,
    @Inject(WORKFLOW_SIGNATURE_VERIFIER) private readonly signatures: SignatureVerifier,
    @InjectPinoLogger(LOG_CONTEXT) private readonly logger: Pick<PinoLogger, 'info' | 'warn'>,
  ) {}

  /** Runs after every `onModuleInit`, so a missing registration stops the start. */
  onApplicationBootstrap(): void {
    this.registry.assertComplete();
    const missing = [
      ...(this.registry.isEmpty ? ['record module'] : []),
      ...(this.signatures === missingSignatureVerifier ? ['signature verifier'] : []),
    ];
    if (missing.length > 0) {
      this.logger.warn({ missing }, 'The workflow engine is not fully connected.');
    }
    this.logger.info(
      { recordTypes: WORKFLOW_ENGINE_RECORD_TYPES },
      'The workflow engine is ready.',
    );
  }
}
