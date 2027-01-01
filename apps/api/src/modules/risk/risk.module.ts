import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { systemClock } from '../../platform/events/clock.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { RiskCostService } from './risk-cost.service.js';
import { RiskCommands } from './risk.commands.js';
import { RiskController } from './risk.controller.js';
import { RiskDecisions } from './risk.decisions.js';
import { RiskService } from './risk.service.js';

/** The risk register (`docs/design/commercial.md`, slice C-1). */
@Module({
  imports: [IdempotencyModule],
  controllers: [RiskController],
  providers: [
    {
      provide: RiskDecisions,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(RiskDecisions.name);
        return new RiskDecisions(policy ?? {}, logger);
      },
    },
    {
      provide: RiskService,
      inject: [RiskDecisions, RecordGrantService, AuditWriter, MoneyGuard],
      useFactory: (
        decisions: RiskDecisions,
        grants: RecordGrantService,
        audit: AuditWriter,
        moneyGuard: MoneyGuard,
      ) => new RiskService({ decisions, grants, audit, moneyGuard, clock: systemClock }),
    },
    {
      provide: RiskCostService,
      inject: [RiskDecisions, AuditWriter],
      useFactory: (decisions: RiskDecisions, audit: AuditWriter) =>
        new RiskCostService({ decisions, audit, clock: systemClock }),
    },
    {
      provide: RiskCommands,
      inject: [RiskService, IdempotencyService, RiskDecisions],
      useFactory: (
        risks: RiskService,
        idempotency: IdempotencyService,
        decisions: RiskDecisions,
      ) => new RiskCommands(risks, idempotency, decisions),
    },
  ],
})
export class RiskModule {}
