import { Global, Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../authz/policy.guard.js';
import { MoneyGuard } from '../money-guard/index.js';
import { Database } from '../database/database.js';
import { IdempotencyModule, IdempotencyService } from '../idempotency/index.js';
import { ProjectStageController } from './project-stage.controller.js';
import { ProjectStageService } from './project-stage.service.js';
import { ProjectStages } from './project-stages.js';

/** Global, like numbering and audit: the module that owns a stage guard injects `ProjectStages`. */
@Global()
@Module({
  imports: [IdempotencyModule],
  controllers: [ProjectStageController],
  providers: [
    {
      provide: ProjectStageService,
      inject: [
        Database,
        IdempotencyService,
        ProjectStages,
        PinoLogger,
        { token: AUTHZ_OPTIONS, optional: true },
      ],
      useFactory: (
        database: Database,
        idempotency: IdempotencyService,
        stages: ProjectStages,
        logger: PinoLogger,
        options?: DecideOptions,
      ) => {
        logger.setContext(ProjectStageService.name);
        return new ProjectStageService(database, idempotency, stages, logger, options);
      },
    },
    {
      provide: ProjectStages,
      inject: [AuditWriter, MoneyGuard],
      useFactory: (audit: AuditWriter, money: MoneyGuard) => new ProjectStages(audit, money),
    },
  ],
  exports: [ProjectStages],
})
export class ProjectStagesModule {}
