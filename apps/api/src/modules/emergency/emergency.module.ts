import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { MoneyGuard, MoneyGuardModule } from '../../platform/money-guard/index.js';
import { OrgChartRepository } from '../platform/org-chart/org-chart.repository.js';
import { EmergencyController } from './emergency.controller.js';
import { EmergencyRepository } from './emergency.repository.js';
import { EmergencyExternalService } from './emergency-external.service.js';
import { EmergencyPosterService } from './emergency-poster.service.js';
import { EmergencyService } from './emergency.service.js';
import type { EmergencyServiceDependencies } from './emergency.writes.js';

const EMERGENCY_DEPENDENCIES = Symbol('EMERGENCY_DEPENDENCIES');

/**
 * Who to call, in what order, for each kind of emergency (design
 * `docs/design/emergency-contact-tree.md`). Reads the organisation chart and writes nothing into
 * it. Registered in `modules/registry.ts`.
 */
@Module({
  imports: [IdempotencyModule, MoneyGuardModule],
  controllers: [EmergencyController],
  providers: [
    {
      provide: EMERGENCY_DEPENDENCIES,
      inject: [MoneyGuard, AuditWriter, PinoLogger],
      useFactory: (
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        logger: PinoLogger,
      ): EmergencyServiceDependencies => {
        logger.setContext('EmergencyService');
        return {
          repository: new EmergencyRepository(),
          chart: new OrgChartRepository(),
          moneyGuard,
          audit,
          clock: systemClock,
          logger,
        };
      },
    },
    {
      provide: EmergencyService,
      inject: [EMERGENCY_DEPENDENCIES],
      useFactory: (deps: EmergencyServiceDependencies) => new EmergencyService(deps),
    },
    {
      provide: EmergencyExternalService,
      inject: [EMERGENCY_DEPENDENCIES],
      useFactory: (deps: EmergencyServiceDependencies) => new EmergencyExternalService(deps),
    },
    {
      provide: EmergencyPosterService,
      inject: [EMERGENCY_DEPENDENCIES],
      useFactory: (deps: EmergencyServiceDependencies) => new EmergencyPosterService(deps),
    },
  ],
})
export class EmergencyModule {}
