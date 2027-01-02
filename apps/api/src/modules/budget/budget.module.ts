import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { BudgetCommands } from './budget.commands.js';
import { BudgetController } from './budget.controller.js';
import { BudgetDecisions } from './budget.decisions.js';
import { BudgetService } from './budget.service.js';

/** Cost codes and budget (`docs/design/commercial.md`, slice C-5). */
@Module({
  imports: [IdempotencyModule],
  controllers: [BudgetController],
  providers: [
    {
      provide: BudgetDecisions,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(BudgetDecisions.name);
        return new BudgetDecisions(policy ?? {}, logger);
      },
    },
    {
      provide: BudgetService,
      inject: [BudgetDecisions, AuditWriter],
      useFactory: (decisions: BudgetDecisions, audit: AuditWriter) =>
        new BudgetService({ decisions, audit, clock: systemClock }),
    },
    {
      provide: BudgetCommands,
      inject: [BudgetService, IdempotencyService, BudgetDecisions],
      useFactory: (
        budgets: BudgetService,
        idempotency: IdempotencyService,
        decisions: BudgetDecisions,
      ) => new BudgetCommands(budgets, idempotency, decisions),
    },
  ],
})
export class BudgetModule {}
