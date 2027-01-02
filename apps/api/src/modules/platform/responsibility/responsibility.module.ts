import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { systemClock } from '../../../platform/events/clock.js';
import { IdempotencyModule } from '../../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { MoneyGuard } from '../../../platform/money-guard/index.js';
import { ResponsibilityCommands } from './responsibility.commands.js';
import { ResponsibilityController } from './responsibility.controller.js';
import { ResponsibilityResolver } from './responsibility.port.js';
import { ResponsibilityDirectoryReader } from './responsibility.directory.js';
import { ResponsibilityDirectoryRepository } from './responsibility.directory.repository.js';
import { ResponsibilityRepository } from './responsibility.repository.js';
import { ResponsibilityService } from './responsibility.service.js';

/**
 * The responsibility matrix (design `docs/design/responsibility-matrix.md`, slice M05-3a). Other
 * modules ask the `ResponsibilityResolver` port; none touches the table.
 */
@Module({
  imports: [IdempotencyModule],
  controllers: [ResponsibilityController],
  providers: [
    { provide: ResponsibilityRepository, useFactory: () => new ResponsibilityRepository() },
    {
      provide: ResponsibilityService,
      inject: [ResponsibilityRepository, MoneyGuard, AuditWriter, PinoLogger],
      useFactory: (
        repository: ResponsibilityRepository,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        logger: PinoLogger,
      ): ResponsibilityService => {
        logger.setContext(ResponsibilityService.name);
        return new ResponsibilityService({
          repository,
          moneyGuard,
          audit,
          clock: systemClock,
          logger,
        });
      },
    },
    {
      provide: ResponsibilityCommands,
      inject: [ResponsibilityService, IdempotencyService],
      useFactory: (
        service: ResponsibilityService,
        idempotency: IdempotencyService,
      ): ResponsibilityCommands => new ResponsibilityCommands(service, idempotency),
    },
    {
      provide: ResponsibilityDirectoryReader,
      inject: [ResponsibilityService],
      useFactory: (service: ResponsibilityService): ResponsibilityDirectoryReader =>
        new ResponsibilityDirectoryReader(service, new ResponsibilityDirectoryRepository()),
    },
    { provide: ResponsibilityResolver, useExisting: ResponsibilityService },
  ],
  exports: [ResponsibilityResolver],
})
export class ResponsibilityModule {}
