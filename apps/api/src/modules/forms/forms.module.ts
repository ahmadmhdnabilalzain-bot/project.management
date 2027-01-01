import { Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { systemClock } from '../../platform/events/clock.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { SignableRecords } from '../signatures/services/signable-records.js';
import { SigningModule } from '../signatures/signing.module.js';
import { formSubmissionFiles } from './submissions/submission.attachments.js';
import { SubmissionContent } from './submissions/submission.content.js';
import { SubmissionController } from './submissions/submission.controller.js';
import { submissionProviders } from './submissions/submission.providers.js';
import { SubmissionRepository } from './submissions/submission.repository.js';
import { projectOfSubmission, submissionSigningPort } from './submissions/submission.signable.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/index.js';
import { MoneyGuard, MoneyGuardModule } from '../../platform/money-guard/index.js';
import { FormDefinitionController } from './form-definition.controller.js';
import { FormDefinitionService } from './form-definition.service.js';
import { FormPublishService } from './form-publish.service.js';
import { FormTemplateRepository } from './form-template.repository.js';
import { setTemplateOwnerLoader } from './form-template.resource.js';
import { FormVersionController } from './form-version.controller.js';
import { FormVersionService } from './form-version.service.js';
import { ProjectFormController } from './project-form.controller.js';
import { ProjectFormService } from './project-form.service.js';
import { SystemFormSeeder } from './seed/system-form-seeder.js';

/**
 * The forms builder (design `docs/design/forms-builder.md`): form definitions, their drafts and
 * immutable published versions, and the filled-in forms of each project (`submissions/`).
 * Registered in `modules/registry.ts`.
 */
@Module({
  imports: [AttachmentsModule, IdempotencyModule, MoneyGuardModule, SigningModule],
  controllers: [
    FormDefinitionController,
    FormVersionController,
    ProjectFormController,
    SubmissionController,
  ],
  providers: [
    { provide: FormTemplateRepository, useFactory: () => new FormTemplateRepository() },
    ...submissionProviders,
    {
      provide: FormDefinitionService,
      inject: [Database, FormTemplateRepository, MoneyGuard, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        repository: FormTemplateRepository,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        logger: PinoLogger,
      ): FormDefinitionService => {
        logger.setContext(FormDefinitionService.name);
        return new FormDefinitionService(database, repository, moneyGuard, audit, logger);
      },
    },
    {
      provide: FormPublishService,
      inject: [FormTemplateRepository, AuditWriter, PinoLogger],
      useFactory: (
        repository: FormTemplateRepository,
        audit: AuditWriter,
        logger: PinoLogger,
      ): FormPublishService => {
        logger.setContext(FormPublishService.name);
        return new FormPublishService(repository, audit, new Outbox(), logger);
      },
    },
    {
      // No route calls it: whoever installs or upgrades a client's copy does.
      provide: SystemFormSeeder,
      inject: [Database, FormTemplateRepository, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        repository: FormTemplateRepository,
        audit: AuditWriter,
        logger: PinoLogger,
      ): SystemFormSeeder => {
        logger.setContext(SystemFormSeeder.name);
        return new SystemFormSeeder(database, repository, audit, new Outbox(), logger);
      },
    },
    {
      provide: ProjectFormService,
      inject: [Database, FormTemplateRepository],
      useFactory: (database: Database, repository: FormTemplateRepository): ProjectFormService =>
        new ProjectFormService(database, repository),
    },
    {
      provide: FormVersionService,
      inject: [Database, FormTemplateRepository, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        repository: FormTemplateRepository,
        audit: AuditWriter,
        logger: PinoLogger,
      ): FormVersionService => {
        logger.setContext(FormVersionService.name);
        return new FormVersionService(database, repository, audit, logger);
      },
    },
  ],
})
export class FormsModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(FormTemplateRepository) private readonly repository: FormTemplateRepository,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(SignableRecords) private readonly signable: SignableRecords,
    @Inject(SubmissionRepository) private readonly submissions: SubmissionRepository,
    @Inject(SubmissionContent) private readonly content: SubmissionContent,
  ) {}

  onModuleInit(): void {
    this.attachable.register(formSubmissionFiles(this.database));
    this.signable.register(
      submissionSigningPort(this.submissions, this.content, projectOfSubmission, systemClock),
    );
    setTemplateOwnerLoader((tenantId, ref) =>
      this.database.withTenant(tenantId, (tx) => this.repository.findOwner(tx, ref)),
    );
  }

  onModuleDestroy(): void {
    setTemplateOwnerLoader(undefined);
  }
}
