import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { NumberingModule, NumberingService } from '../../platform/numbering/index.js';
import { BackChargeController } from './back-charge.controller.js';
import { BackChargeService } from './back-charge.service.js';
import { SubcontractController } from './subcontract.controller.js';
import { SubcontractCommands } from './subcontracts.commands.js';
import { SubcontractDecisions } from './subcontracts.decisions.js';
import { SubcontractService } from './subcontracts.service.js';

/** Subcontracts and back-charges (`docs/design/commercial.md`, slice C-6). */
@Module({
  imports: [IdempotencyModule, NumberingModule],
  controllers: [SubcontractController, BackChargeController],
  providers: [
    {
      provide: SubcontractDecisions,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(SubcontractDecisions.name);
        return new SubcontractDecisions(policy ?? {}, logger);
      },
    },
    {
      provide: SubcontractService,
      inject: [SubcontractDecisions, AuditWriter],
      useFactory: (decisions: SubcontractDecisions, audit: AuditWriter) =>
        new SubcontractService({ decisions, audit }),
    },
    {
      provide: BackChargeService,
      inject: [SubcontractDecisions, AuditWriter, NumberingService],
      useFactory: (
        decisions: SubcontractDecisions,
        audit: AuditWriter,
        numbering: NumberingService,
      ) => new BackChargeService({ decisions, audit, numbering, clock: systemClock }),
    },
    {
      provide: SubcontractCommands,
      inject: [IdempotencyService, SubcontractDecisions],
      useFactory: (idempotency: IdempotencyService, decisions: SubcontractDecisions) =>
        new SubcontractCommands(idempotency, decisions),
    },
  ],
})
export class SubcontractsModule {}
