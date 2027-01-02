import { Module } from '@nestjs/common';
import { decide, type DecideOptions } from '@pm/policy';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../../platform/authz/index.js';
import { systemClock } from '../../../platform/events/clock.js';
import { IdempotencyModule } from '../../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { MoneyGuard } from '../../../platform/money-guard/index.js';
import { OrgChartCommands } from './org-chart.commands.js';
import { OrgChartController } from './org-chart.controller.js';
import { OrgChartRepository } from './org-chart.repository.js';
import { seatResource } from './org-chart.resource.js';
import { OrgChartService } from './org-chart.service.js';

/** The organisation chart of a project (design `staff-and-company-documents.md`, slice M11-6a). */
@Module({
  imports: [IdempotencyModule],
  controllers: [OrgChartController],
  exports: [OrgChartService],
  providers: [
    { provide: OrgChartRepository, useFactory: () => new OrgChartRepository() },
    {
      provide: OrgChartService,
      inject: [
        OrgChartRepository,
        MoneyGuard,
        AuditWriter,
        { token: AUTHZ_OPTIONS, optional: true },
      ],
      useFactory: (
        repository: OrgChartRepository,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        policy?: DecideOptions,
      ): OrgChartService =>
        new OrgChartService({
          repository,
          moneyGuard,
          audit,
          clock: systemClock,
          mayEditSeats: ({ principal, projectId }) =>
            decide({
              principal,
              permission: 'position:edit',
              resource: seatResource(principal, projectId),
              options: policy ?? {},
            }).effect === 'allow',
        }),
    },
    {
      provide: OrgChartCommands,
      inject: [OrgChartService, IdempotencyService],
      useFactory: (service: OrgChartService, idempotency: IdempotencyService): OrgChartCommands =>
        new OrgChartCommands(service, idempotency),
    },
  ],
})
export class OrgChartModule {}
