import { Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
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
 * immutable published versions. Submissions join once attachments can hold their files.
 * Registered in `modules/registry.ts`.
 */
@Module({
  imports: [IdempotencyModule, MoneyGuardModule],
  controllers: [FormDefinitionController, FormVersionController, ProjectFormController],
  providers: [
    { provide: FormTemplateRepository, useFactory: () => new FormTemplateRepository() },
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
  ) {}

  onModuleInit(): void {
    setTemplateOwnerLoader((tenantId, ref) =>
      this.database.withTenant(tenantId, (tx) => this.repository.findOwner(tx, ref)),
    );
  }

  onModuleDestroy(): void {
    setTemplateOwnerLoader(undefined);
  }
}
