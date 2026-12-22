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
import { NumberingService } from '../../platform/numbering/numbering.service.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { SubmittalReviewersRepository } from './submittals/submittal-reviewers.repository.js';
import { SubmittalSubmitService } from './submittals/submittal-submit.service.js';
import { SubmittalWorkflow } from './submittals/submittal.workflow.js';
import { SUBMITTAL_RECORD_TYPE } from './submittals/submittal.schema.js';
import { SubmittalDraftService } from './submittals/submittal-draft.service.js';

const CLOCK = Symbol('DOCUMENT_CONTROL_CLOCK');

/**
 * Document control (spec 02, design `docs/design/02-document-control.md`). Each slice adds its
 * directory and wires it here; a table adds its class to `document-control.table-classes.ts`.
 * Registered in `modules/registry.ts`. So far: submittal drafts, their files
 * and the register.
 */
@Module({
  imports: [IdempotencyModule, AttachmentsModule, WorkflowModule],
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
    { provide: SubmittalReviewersRepository, useFactory: () => new SubmittalReviewersRepository() },
    {
      provide: SubmittalWorkflow,
      inject: [RecordGrantService, SubmittalReviewersRepository],
      useFactory: (grants: RecordGrantService, reviewers: SubmittalReviewersRepository) =>
        new SubmittalWorkflow(grants, reviewers),
    },
    {
      provide: SubmittalSubmitService,
      inject: [
        SubmittalRepository,
        SubmittalReviewersRepository,
        SubmittalWorkflow,
        WorkflowEngineService,
        AuditWriter,
        CLOCK,
        PinoLogger,
      ],
      useFactory: (
        repository: SubmittalRepository,
        reviewers: SubmittalReviewersRepository,
        workflow: SubmittalWorkflow,
        engine: WorkflowEngineService,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) =>
        new SubmittalSubmitService({
          repository,
          reviewers,
          workflow,
          engine,
          numbering: new NumberingService(logger),
          audit,
          clock,
          logger,
        }),
    },
    {
      provide: SubmittalCommands,
      inject: [SubmittalDraftService, IdempotencyService, SubmittalSubmitService],
      useFactory: (
        drafts: SubmittalDraftService,
        idempotency: IdempotencyService,
        sending: SubmittalSubmitService,
      ) => new SubmittalCommands(drafts, idempotency, sending),
    },
  ],
})
export class DocumentControlModule implements OnModuleInit {
  constructor(
    @Inject(AttachableRecordRegistry) private readonly files: AttachableRecordRegistry,
    @Inject(Database) private readonly database: Database,
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(SubmittalWorkflow) private readonly submittalWorkflow: SubmittalWorkflow,
  ) {}

  onModuleInit(): void {
    this.files.register(submittalRevisionFiles(this.database));
    this.workflows.register({
      recordType: SUBMITTAL_RECORD_TYPE,
      module: this.submittalWorkflow,
      resolver: this.submittalWorkflow,
    });
  }
}
