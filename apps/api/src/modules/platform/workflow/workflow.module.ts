import { Module, type OnModuleInit } from '@nestjs/common';
import type { ModuleSwitches } from '@pm/contracts';
import { MODULE_SWITCHES } from '../../../platform/modules/module-switches.token.js';
import { getLoggerToken, InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { CalendarService } from '../../../platform/calendar/calendar.service.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { IdempotencyModule } from '../../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../../platform/idempotency/idempotency.service.js';
import {
  MISSING_WORKFLOW_PORTS,
  missingAssigneeResolver,
  missingModuleRegistry,
  missingSignatureVerifier,
} from './missing-ports.js';
import { InstanceRepository } from './persistence/instance-repository.js';
import { TemplateRepository } from './persistence/template-repository.js';
import type { AssigneeResolver, ModuleRegistry, SignatureVerifier } from './ports.js';
import { WorkItemGateway } from './persistence/work-item-gateway.js';
import { StepDecisionCommands } from './step-decision.commands.js';
import { StepDecisionService } from './step-decision.service.js';
import { tenantCalendarSource } from './tenant-business-calendar.js';
import { WorkflowDecisionController } from './workflow-decision.controller.js';
import { WorkflowEngineService } from './workflow-engine.service.js';
import {
  WORKFLOW_ASSIGNEE_RESOLVER,
  WORKFLOW_MODULE_REGISTRY,
  WORKFLOW_SIGNATURE_VERIFIER,
} from './workflow.tokens.js';

/** One logger context for the module and its command; the decorator below registers its token. */
const LOG_CONTEXT = 'Workflow';

/** The HTTP face of the approval and workflow engine (ADR-0014). */
@Module({
  imports: [IdempotencyModule],
  controllers: [WorkflowDecisionController],
  providers: [
    { provide: WORKFLOW_MODULE_REGISTRY, useValue: missingModuleRegistry },
    { provide: WORKFLOW_ASSIGNEE_RESOLVER, useValue: missingAssigneeResolver },
    { provide: WORKFLOW_SIGNATURE_VERIFIER, useValue: missingSignatureVerifier },
    {
      provide: StepDecisionCommands,
      inject: [
        CalendarService,
        AuditWriter,
        IdempotencyService,
        getLoggerToken(LOG_CONTEXT),
        WORKFLOW_MODULE_REGISTRY,
        WORKFLOW_ASSIGNEE_RESOLVER,
        WORKFLOW_SIGNATURE_VERIFIER,
        MODULE_SWITCHES,
      ],
      useFactory: (
        calendars: CalendarService,
        audit: AuditWriter,
        idempotency: IdempotencyService,
        logger: PinoLogger,
        modules: ModuleRegistry,
        resolver: AssigneeResolver,
        signatures: SignatureVerifier,
        switches: ModuleSwitches,
      ): StepDecisionCommands => {
        const instances = new InstanceRepository();
        const templates = new TemplateRepository();
        const engine = new WorkflowEngineService({
          instances,
          templates,
          workItems: new WorkItemGateway(),
          modules,
          resolver,
          calendars: tenantCalendarSource(calendars),
          outbox: new Outbox(),
          audit,
          signatures,
        });
        const decisions = new StepDecisionService({
          engine,
          instances,
          templates,
          modules,
          switches,
          logger,
        });
        return new StepDecisionCommands(decisions, idempotency, logger);
      },
    },
  ],
})
export class WorkflowModule implements OnModuleInit {
  constructor(@InjectPinoLogger(LOG_CONTEXT) private readonly logger: Pick<PinoLogger, 'warn'>) {}

  onModuleInit(): void {
    this.logger.warn(
      { missingPorts: MISSING_WORKFLOW_PORTS },
      'The workflow engine is not fully connected: decisions answer 503 until these are wired.',
    );
  }
}
