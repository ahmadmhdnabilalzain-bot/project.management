import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { SecurityCommands } from './securities.commands.js';
import { BondController } from './bond.controller.js';
import { PolicyController } from './insurance-policy.controller.js';
import { SecurityDecisions } from './securities.decisions.js';
import { BondService, PolicyService } from './securities.services.js';

const service = <T>(provide: new (deps: ConstructorParameters<typeof BondService>[0]) => T) => ({
  provide,
  inject: [SecurityDecisions, AuditWriter, MoneyGuard],
  useFactory: (decisions: SecurityDecisions, audit: AuditWriter, moneyGuard: MoneyGuard) =>
    new provide({ decisions, audit, moneyGuard, clock: systemClock }),
});

/** Bonds and insurance (`docs/design/commercial.md`, slice C-2). */
@Module({
  imports: [IdempotencyModule],
  controllers: [BondController, PolicyController],
  providers: [
    {
      provide: SecurityDecisions,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(SecurityDecisions.name);
        return new SecurityDecisions(policy ?? {}, logger);
      },
    },
    service(BondService),
    service(PolicyService),
    {
      provide: SecurityCommands,
      inject: [IdempotencyService, SecurityDecisions],
      useFactory: (idempotency: IdempotencyService, decisions: SecurityDecisions) =>
        new SecurityCommands(idempotency, decisions),
    },
  ],
})
export class SecuritiesModule {}
