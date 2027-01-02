import { Module } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { Outbox } from '../../platform/events/outbox.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyModule } from '../../platform/idempotency/index.js';
import { NumberingModule, NumberingService } from '../../platform/numbering/index.js';
import { InductionService } from './induction.service.js';
import { InductionController } from './induction.controller.js';
import { TalkController } from './talk.controller.js';
import { TalkService } from './talk.service.js';
import { setTrainingDatabase } from './training.resource.js';

/** Toolbox talks and inductions (slice M08-2a, part 1). */
@Module({
  imports: [IdempotencyModule, NumberingModule],
  controllers: [TalkController, InductionController],
  providers: [
    {
      provide: TalkService,
      inject: [Database, AuditWriter, NumberingService],
      useFactory: (database: Database, audit: AuditWriter, numbering: NumberingService) => {
        setTrainingDatabase(database);
        const grants = new RecordGrantService(audit);
        return new TalkService({ database, audit, grants, numbering });
      },
    },
    {
      provide: InductionService,
      inject: [Database, AuditWriter, NumberingService],
      useFactory: (database: Database, audit: AuditWriter, numbering: NumberingService) => {
        const grants = new RecordGrantService(audit);
        const outbox = new Outbox();
        return new InductionService({ database, audit, grants, numbering, outbox });
      },
    },
  ],
})
export class HseTrainingModule {}
