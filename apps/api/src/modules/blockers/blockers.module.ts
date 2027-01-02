import { AssistantTools } from '../../platform/assistant-tools/registry.js';
import { blockerListTool } from './blocker.assistant-tool.js';
import { Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { DiscussableRecords } from '../../platform/discussions/discussable-records.js';
import { DiscussionsModule } from '../../platform/discussions/discussions.module.js';
import { blockerDiscussion } from './blocker.discussion.js';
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
    DiscussionsModule,
    IdempotencyModule,
    PinSourcesModule,
    ResponsibilityModule,
    SearchSourcesModule,
  ],
  controllers: [BlockerController],
  providers: [
    { provide: BlockerRepository, useFactory: () => new BlockerRepository() },
    { provide: BlockerSources, useFactory: () => new BlockerSources() },
    {
      provide: BlockerReading,
      inject: [BlockerRepository],
      useFactory: (repository: BlockerRepository): BlockerReading => new BlockerReading(repository),
    },
    {
      provide: BlockerService,
      inject: [
        BlockerRepository,
        BlockerSources,
        ResponsibilityResolver,
        NumberingService,
        MoneyGuard,
        AuditWriter,
        PinoLogger,
      ],
      useFactory: (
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
        });
      },
    },
    {
      provide: BlockerLifecycleService,
      inject: [BlockerRepository, MoneyGuard, AuditWriter, PinoLogger],
      useFactory: (
        repository: BlockerRepository,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        logger: PinoLogger,
      ): BlockerLifecycleService => {
        logger.setContext(BlockerLifecycleService.name);
        return new BlockerLifecycleService({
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
    @Inject(DiscussableRecords) private readonly discussable: DiscussableRecords,
    @Inject(PinSources) private readonly pins: PinSources,
    @Inject(SearchSourceRegistry) private readonly search: SearchSourceRegistry,
    @Inject(AssistantTools) private readonly tools: AssistantTools,
    @Inject(BlockerService) private readonly blockers: BlockerService,
  ) {}

  onModuleInit(): void {
    this.tools.register(blockerListTool(this.blockers, this.database));
    this.attachable.register(blockerAttachments(this.database, this.repository));
    this.discussable.register(blockerDiscussion(this.repository));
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
