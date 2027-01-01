import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { TenderAccess } from './tendering.access.js';
import { TenderCommands } from './tendering.commands.js';
import { TenderController } from './tendering.controller.js';
import { TenderRepository } from './tendering.repository.js';
import { TenderService } from './tendering.service.js';

/** Tendering (design `docs/design/tender.md`): slice T-1, tender headers of the three kinds. */
@Module({
  imports: [IdempotencyModule],
  controllers: [TenderController],
  providers: [
    { provide: TenderRepository, useFactory: () => new TenderRepository() },
    {
      provide: TenderAccess,
      inject: [TenderRepository, PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (repository: TenderRepository, logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(TenderAccess.name);
        return new TenderAccess(policy ?? {}, repository, logger);
      },
    },
    {
      provide: TenderService,
      inject: [TenderRepository, TenderAccess, MoneyGuard, AuditWriter, PinoLogger],
      useFactory: (
        repository: TenderRepository,
        access: TenderAccess,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        logger: PinoLogger,
      ): TenderService => {
        logger.setContext(TenderService.name);
        return new TenderService({
          repository,
          access,
          moneyGuard,
          audit,
          clock: systemClock,
          logger,
        });
      },
    },
    {
      provide: TenderCommands,
      inject: [TenderService, IdempotencyService],
      useFactory: (service: TenderService, idempotency: IdempotencyService): TenderCommands =>
        new TenderCommands(service, idempotency),
    },
  ],
})
export class TenderingModule {}
