import { Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { planPartiesLoader, setPlanLoader } from './plan.resource.js';
import { WeightSetController } from './weight-set.controller.js';
import { WeightSetRepository } from './weight-set.repository.js';
import { WeightSetService } from './weight-set.service.js';
import { openProgressGate, PROGRESS_GATE, type ProgressGate } from './progress-gate.js';
import { ProgressCommands } from './progress.commands.js';
import { ProgressController } from './progress.controller.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { ProgressRepository } from './progress.repository.js';
import { setScopeLoaders } from './progress.resource.js';
import { progressLeavesLoader, progressScopeLoader } from './progress.scope-loader.js';
import { ProgressReadController } from './progress-read.controller.js';
import { ProgressReadRepository } from './progress-read.repository.js';
import { ProgressReadService } from './progress-read.service.js';
import { ProgressService } from './progress.service.js';

const CLOCK = Symbol('PROGRESS_CLOCK');

/** Progress claims, their verification and the live reads (design `live-progress-report.md`, slice M04-2a). */
@Module({
  imports: [IdempotencyModule],
  controllers: [ProgressController, ProgressReadController, WeightSetController],
  providers: [
    { provide: CLOCK, useValue: systemClock },
    { provide: PROGRESS_GATE, useValue: openProgressGate },
    { provide: ProgressRepository, useFactory: () => new ProgressRepository() },
    { provide: ProgressReadRepository, useFactory: () => new ProgressReadRepository() },
    {
      provide: ProgressReadService,
      inject: [Database, ProgressReadRepository, CLOCK, CursorSigner],
      useFactory: (
        database: Database,
        repository: ProgressReadRepository,
        clock: Clock,
        cursors: CursorSigner,
      ) => new ProgressReadService({ database, repository, clock, cursors }),
    },
    { provide: WeightSetRepository, useFactory: () => new WeightSetRepository() },
    {
      provide: WeightSetService,
      inject: [WeightSetRepository, ProgressRepository, AuditWriter, CLOCK, CursorSigner],
      useFactory: (
        repository: WeightSetRepository,
        participants: ProgressRepository,
        audit: AuditWriter,
        clock: Clock,
        cursors: CursorSigner,
      ) =>
        new WeightSetService({
          repository,
          participants,
          audit,
          outbox: new Outbox({ clock }),
          clock,
          cursors,
        }),
    },
    {
      provide: ProgressCommands,
      inject: [
        ProgressRepository,
        AuditWriter,
        PROGRESS_GATE,
        CLOCK,
        IdempotencyService,
        PinoLogger,
      ],
      useFactory: (
        repository: ProgressRepository,
        audit: AuditWriter,
        gate: ProgressGate,
        clock: Clock,
        idempotency: IdempotencyService,
        logger: PinoLogger,
      ): ProgressCommands => {
        logger.setContext(ProgressService.name);
        const service = new ProgressService({
          repository,
          audit,
          outbox: new Outbox({ clock }),
          gate,
          clock,
          logger,
        });
        return new ProgressCommands(service, idempotency);
      },
    },
  ],
})
export class ProgressModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ProgressRepository) private readonly repository: ProgressRepository,
    @Inject(ProgressReadRepository) private readonly reads: ProgressReadRepository,
  ) {}

  onModuleInit(): void {
    setScopeLoaders({
      scope: progressScopeLoader(this.database, this.repository),
      leaves: progressLeavesLoader(this.database, this.repository, this.reads),
    });
    setPlanLoader(planPartiesLoader(this.database, this.repository));
  }

  onModuleDestroy(): void {
    setScopeLoaders(undefined);
    setPlanLoader(undefined);
  }
}
