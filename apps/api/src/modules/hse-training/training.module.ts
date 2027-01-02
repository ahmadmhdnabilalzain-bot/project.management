import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { observationAttachments } from './observation.attachments.js';
import { ObservationController } from './observation.controller.js';
import { ObservationService } from './observation.service.js';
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

/** Toolbox talks, inductions and safety observations (slice M08-2a). */
@Module({
  imports: [AttachmentsModule, IdempotencyModule, NumberingModule],
  controllers: [TalkController, InductionController, ObservationController],
  providers: [
    {
      provide: ObservationService,
      inject: [AuditWriter, NumberingService],
      useFactory: (audit: AuditWriter, numbering: NumberingService) =>
        new ObservationService({ audit, numbering, grants: new RecordGrantService(audit) }),
    },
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
export class HseTrainingModule implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
  ) {}

  onModuleInit(): void {
    this.attachable.register(observationAttachments(this.database));
  }
}
