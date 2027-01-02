import { AssistantTools } from '../../platform/assistant-tools/registry.js';
import { blockerListTool } from './blocker.assistant-tool.js';
import { Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { ResponsibilityModule } from '../platform/responsibility/responsibility.module.js';
import { ResponsibilityResolver } from '../platform/responsibility/responsibility.port.js';
import { WorkflowEngineService } from '../platform/workflow/index.js';
import { WorkflowModule } from '../platform/workflow/workflow.module.js';
import { WorkflowRegistry } from '../platform/workflow/workflow-registry.js';
import { BlockerFlow } from './blocker.flow.js';
import { blockerRegistration, buildBlockerWorkflow } from './blocker.registration.js';
import { BlockerWorkflow } from './blocker.workflow.js';
import { blockerAttachments } from './blocker.attachments.js';
import { PinSources, PinSourcesModule } from '../../platform/pins/pin-sources.js';
import { SearchSourceRegistry, SearchSourcesModule } from '../../platform/search/index.js';
import { blockerSearchSource } from './blocker.search.js';
import { BlockerAccess } from './blocker.access.js';
import { BlockerCommands } from './blocker.commands.js';
import { blockerPinSource } from './blocker.pins.js';
import { BlockerController } from './blocker.controller.js';
import { BlockerEditing } from './blocker.editing.js';
import { BlockerLifecycleService } from './blocker.lifecycle.service.js';
import { BlockerReading } from './blocker.reading.js';
import { BlockerRepository } from './blocker.repository.js';
import { setLocationLoader } from './blocker.resource.js';
import { BlockerService } from './blocker.service.js';
import { Blockers, BlockerSources } from './blockers.port.js';

/**
 * The cross-party blocker register (design `docs/design/blocker-register.md`, slice M05-1a).
 * Other modules use the `Blockers` port and register their source records on `BlockerSources`;
 * none touches the tables. Registered in `modules/registry.ts`.
 */
@Module({
  imports: [
    AttachmentsModule,
    IdempotencyModule,
    PinSourcesModule,
    ResponsibilityModule,
    WorkflowModule,
    SearchSourcesModule,
  ],
  controllers: [BlockerController],
  providers: [
    { provide: BlockerRepository, useFactory: () => new BlockerRepository() },
    { provide: BlockerSources, useFactory: () => new BlockerSources() },
    {
      provide: BlockerReading,
      inject: [BlockerRepository, BlockerFlow],
      useFactory: (repository: BlockerRepository, flow: BlockerFlow): BlockerReading =>
        new BlockerReading(repository, flow),
    },
    {
      provide: BlockerWorkflow,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter): BlockerWorkflow => buildBlockerWorkflow(audit),
    },
    {
      provide: BlockerFlow,
      inject: [WorkflowEngineService, BlockerWorkflow, BlockerRepository],
      useFactory: (
        engine: WorkflowEngineService,
        workflow: BlockerWorkflow,
        repository: BlockerRepository,
      ): BlockerFlow => new BlockerFlow(engine, workflow, repository),
    },
    {
      provide: BlockerService,
      inject: [
        BlockerFlow,
        BlockerRepository,
        BlockerSources,
        ResponsibilityResolver,
        NumberingService,
        MoneyGuard,
        AuditWriter,
        PinoLogger,
      ],
      useFactory: (
        flow: BlockerFlow,
        repository: BlockerRepository,
        sources: BlockerSources,
        holders: ResponsibilityResolver,
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        logger: PinoLogger,
      ): BlockerService => {
        logger.setContext(BlockerService.name);
        return new BlockerService({
          repository,
          sources,
          holders,
          numbering,
          moneyGuard,
          audit,
          outbox: new Outbox(),
          clock: systemClock,
          logger,
          flow,
        });
      },
    },
    {
      provide: BlockerLifecycleService,
      inject: [BlockerFlow, BlockerRepository, MoneyGuard, AuditWriter, PinoLogger],
      useFactory: (
        flow: BlockerFlow,
        repository: BlockerRepository,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        logger: PinoLogger,
      ): BlockerLifecycleService => {
        logger.setContext(BlockerLifecycleService.name);
        return new BlockerLifecycleService({
          flow,
          repository,
          moneyGuard,
          audit,
          outbox: new Outbox(),
          clock: systemClock,
          logger,
        });
      },
    },
    {
      provide: BlockerEditing,
      inject: [BlockerRepository, MoneyGuard, AuditWriter, PinoLogger],
      useFactory: (
        repository: BlockerRepository,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        logger: PinoLogger,
      ): BlockerEditing => {
        logger.setContext(BlockerEditing.name);
        return new BlockerEditing({ repository, moneyGuard, audit, clock: systemClock, logger });
      },
    },
    {
      provide: BlockerCommands,
      inject: [BlockerService, BlockerLifecycleService, IdempotencyService],
      useFactory: (
        service: BlockerService,
        lifecycle: BlockerLifecycleService,
        idempotency: IdempotencyService,
      ): BlockerCommands => new BlockerCommands(service, lifecycle, idempotency),
    },
    { provide: Blockers, useExisting: BlockerService },
  ],
  exports: [Blockers, BlockerSources],
})
export class BlockersModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(BlockerRepository) private readonly repository: BlockerRepository,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(PinSources) private readonly pins: PinSources,
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(BlockerWorkflow) private readonly workflow: BlockerWorkflow,
    @Inject(SearchSourceRegistry) private readonly search: SearchSourceRegistry,
    @Inject(AssistantTools) private readonly tools: AssistantTools,
    @Inject(BlockerService) private readonly blockers: BlockerService,
  ) {}

  onModuleInit(): void {
    this.workflows.register(blockerRegistration(this.workflow));
    this.tools.register(blockerListTool(this.blockers, this.database));
    this.attachable.register(blockerAttachments(this.database, this.repository));
    this.pins.register(blockerPinSource(this.repository, new BlockerAccess(this.repository)));
    this.search.register(blockerSearchSource(this.repository));
    setLocationLoader((tenantId, projectId, locationId) =>
      this.database.withScope({ tenantId, projectId }, (tx) =>
        this.repository.locationPath(tx, projectId, locationId),
      ),
    );
  }

  onModuleDestroy(): void {
    setLocationLoader(undefined);
  }
}
