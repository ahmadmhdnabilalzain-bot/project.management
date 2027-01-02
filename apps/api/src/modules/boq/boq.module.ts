import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { BoqCommands } from './boq.commands.js';
import { BoqImportService } from './boq-import.service.js';
import { BoqPriceService } from './boq-price.service.js';
import { BoqAccess } from './boq.access.js';
import { BoqController } from './boq.controller.js';
import { BoqService } from './boq.service.js';

/** The bill of quantities (`docs/design/bill-of-quantities.md`, slice BOQ-1). */
@Module({
  imports: [IdempotencyModule],
  controllers: [BoqController],
  providers: [
    {
      provide: BoqAccess,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(BoqAccess.name);
        return new BoqAccess(policy ?? {}, logger);
      },
    },
    {
      provide: BoqService,
      inject: [BoqAccess, RecordGrantService, AuditWriter],
      useFactory: (access: BoqAccess, grants: RecordGrantService, audit: AuditWriter) =>
        new BoqService({ access, grants, audit }),
    },
    {
      provide: BoqCommands,
      inject: [BoqService, IdempotencyService, BoqAccess, Database],
      useFactory: (
        bills: BoqService,
        idempotency: IdempotencyService,
        access: BoqAccess,
        database: Database,
      ) => new BoqCommands(bills, idempotency, access, database),
    },
    {
      provide: BoqImportService,
      inject: [BoqService, AuditWriter],
      useFactory: (bills: BoqService, audit: AuditWriter) => new BoqImportService(bills, audit),
    },
    {
      provide: BoqPriceService,
      inject: [BoqService, AuditWriter],
      useFactory: (bills: BoqService, audit: AuditWriter) =>
        new BoqPriceService({ bills, audit, clock: systemClock }),
    },
  ],
})
export class BoqModule {}
