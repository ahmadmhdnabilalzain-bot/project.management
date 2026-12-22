import { Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { openProgressGate, PROGRESS_GATE, type ProgressGate } from './progress-gate.js';
import { ProgressCommands } from './progress.commands.js';
import { ProgressController } from './progress.controller.js';
import { ProgressRepository } from './progress.repository.js';
import { setScopeLoader } from './progress.resource.js';
import { progressScopeLoader } from './progress.scope-loader.js';
import { ProgressService } from './progress.service.js';

const CLOCK = Symbol('PROGRESS_CLOCK');

/** Progress claims and their verification (design `live-progress-report.md`, slice M04-2a). */
@Module({
  imports: [IdempotencyModule],
  controllers: [ProgressController],
  providers: [
    { provide: CLOCK, useValue: systemClock },
    { provide: PROGRESS_GATE, useValue: openProgressGate },
    { provide: ProgressRepository, useFactory: () => new ProgressRepository() },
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
  ) {}

  onModuleInit(): void {
    setScopeLoader(progressScopeLoader(this.database, this.repository));
  }

  onModuleDestroy(): void {
    setScopeLoader(undefined);
  }
}
