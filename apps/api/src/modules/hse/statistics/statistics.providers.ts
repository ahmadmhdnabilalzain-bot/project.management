import type { Provider } from '@nestjs/common';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { systemClock } from '../../../platform/events/clock.js';
import { MoneyGuard } from '../../../platform/money-guard/index.js';
import { ManHoursService } from './man-hours.service.js';
import { StatisticsRepository } from './statistics.repository.js';
import { StatisticsService } from './statistics.service.js';

export { StatisticsController } from './statistics.controller.js';

export const statisticsProviders: Provider[] = [
  { provide: StatisticsRepository, useFactory: () => new StatisticsRepository() },
  {
    provide: ManHoursService,
    inject: [StatisticsRepository, MoneyGuard, AuditWriter],
    useFactory: (repository: StatisticsRepository, moneyGuard: MoneyGuard, audit: AuditWriter) =>
      new ManHoursService({ repository, moneyGuard, audit, clock: systemClock }),
  },
  {
    provide: StatisticsService,
    inject: [StatisticsRepository],
    useFactory: (repository: StatisticsRepository) =>
      new StatisticsService({ repository, clock: systemClock }),
  },
];
