import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyModule, IdempotencyService } from '../../platform/idempotency/index.js';
import { SubmittalCommands } from './submittals/submittal.commands.js';
import { SubmittalController } from './submittals/submittal.controller.js';
import { submittalRevisionFiles } from './submittals/submittal-attachments.js';
import { SubmittalRepository } from './submittals/submittal.repository.js';
import { SubmittalFileRepository } from './submittals/submittal-file.repository.js';
import { SubmittalFileService } from './submittals/submittal-file.service.js';
import { SubmittalDraftService } from './submittals/submittal-draft.service.js';

const CLOCK = Symbol('DOCUMENT_CONTROL_CLOCK');

/**
 * Document control (spec 02, design `docs/design/02-document-control.md`). Each slice adds its
 * directory and wires it here; a table adds its class to `document-control.table-classes.ts`.
 * Registered in `modules/registry.ts`. So far: submittal drafts, their files
 * and the register.
 */
@Module({
  imports: [IdempotencyModule, AttachmentsModule],
  controllers: [SubmittalController],
  providers: [
    { provide: CLOCK, useValue: systemClock },
    { provide: SubmittalRepository, useFactory: () => new SubmittalRepository() },
    {
      provide: SubmittalDraftService,
      inject: [Database, SubmittalRepository, RecordGrantService, AuditWriter, CLOCK, PinoLogger],
      useFactory: (
        database: Database,
        repository: SubmittalRepository,
        grants: RecordGrantService,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ): SubmittalDraftService => {
        logger.setContext(SubmittalDraftService.name);
        return new SubmittalDraftService(database, repository, grants, audit, clock, logger);
      },
    },
    {
      provide: SubmittalFileService,
      inject: [SubmittalDraftService],
      useFactory: (drafts: SubmittalDraftService) =>
        new SubmittalFileService(drafts, new SubmittalFileRepository()),
    },
    {
      provide: SubmittalCommands,
      inject: [SubmittalDraftService, IdempotencyService],
      useFactory: (drafts: SubmittalDraftService, idempotency: IdempotencyService) =>
        new SubmittalCommands(drafts, idempotency),
    },
  ],
})
export class DocumentControlModule implements OnModuleInit {
  constructor(
    @Inject(AttachableRecordRegistry) private readonly files: AttachableRecordRegistry,
    @Inject(Database) private readonly database: Database,
  ) {}

  onModuleInit(): void {
    this.files.register(submittalRevisionFiles(this.database));
  }
}
