import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { ContractMoneyController } from './contract-money.controller.js';
import { ContractMoneyService } from './contract-money.service.js';
import { ContractDecisions } from './contract-decisions.js';
import { ContractRecords } from './contract-records.js';
import { ContractRegisterService } from './contract-register.service.js';
import { ContractCommands } from './contract.commands.js';
import { ContractController } from './contract.controller.js';

/** The contract register (design `docs/design/contracts-minimal.md`, slice P-CON-2). */
@Module({
  imports: [IdempotencyModule],
  controllers: [ContractController, ContractMoneyController],
  providers: [
    {
      provide: ContractRecords,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter) =>
        new ContractRecords(audit, new Outbox({ clock: systemClock })),
    },
    {
      provide: ContractDecisions,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(ContractDecisions.name);
        return new ContractDecisions(policy ?? {}, logger);
      },
    },
    {
      provide: ContractRegisterService,
      inject: [NumberingService, MoneyGuard, ContractRecords, ContractDecisions],
      useFactory: (
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
        records: ContractRecords,
        decisions: ContractDecisions,
      ) => new ContractRegisterService({ numbering, moneyGuard, records, decisions }),
    },
    {
      provide: ContractMoneyService,
      inject: [ContractRegisterService, ContractRecords, ContractDecisions],
      useFactory: (
        register: ContractRegisterService,
        records: ContractRecords,
        decisions: ContractDecisions,
      ) => new ContractMoneyService({ register, records, decisions }),
    },
    {
      provide: ContractCommands,
      inject: [
        ContractRegisterService,
        ContractMoneyService,
        IdempotencyService,
        ContractDecisions,
      ],
      useFactory: (
        register: ContractRegisterService,
        money: ContractMoneyService,
        idempotency: IdempotencyService,
        decisions: ContractDecisions,
      ) => new ContractCommands(register, money, idempotency, decisions),
    },
  ],
})
export class ContractsModule {}
