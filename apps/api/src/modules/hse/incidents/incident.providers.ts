import type { Provider } from '@nestjs/common';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { systemClock } from '../../../platform/events/clock.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { MoneyGuard } from '../../../platform/money-guard/index.js';
import { NumberingService } from '../../../platform/numbering/index.js';
import { IdempotentCommands } from '../hse.commands.js';
import { INCIDENT_COMMANDS, IncidentController } from './incident.controller.js';
import { IncidentReads } from './incident.read.js';
import { IncidentReportService } from './incident.report.service.js';
import { IncidentRepository } from './incident.repository.js';

/** Incidents and near misses (design `docs/design/04-hse-incidents.md`): part of `HseModule`. */
export const incidentControllers = [IncidentController];

export const incidentProviders: Provider[] = [
  { provide: IncidentRepository, useFactory: () => new IncidentRepository() },
  {
    provide: IncidentReads,
    inject: [IncidentRepository],
    useFactory: (repository: IncidentRepository) => new IncidentReads(repository),
  },
  {
    provide: IncidentReportService,
    inject: [IncidentRepository, NumberingService, MoneyGuard, AuditWriter],
    useFactory: (
      repository: IncidentRepository,
      numbering: NumberingService,
      moneyGuard: MoneyGuard,
      audit: AuditWriter,
    ) =>
      new IncidentReportService({
        repository,
        numbering,
        moneyGuard,
        audit,
        clock: systemClock,
      }),
  },
  {
    provide: INCIDENT_COMMANDS,
    inject: [IncidentReads, IdempotencyService],
    useFactory: (reads: IncidentReads, idempotency: IdempotencyService) =>
      new IdempotentCommands((tx, caller, id) => reads.written(tx, caller, id), idempotency),
  },
];
