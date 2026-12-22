import { Global, Module } from '@nestjs/common';
import { AuditWriter } from '../audit/audit-writer.js';
import { MoneyGuard } from '../money-guard/index.js';
import { ProjectStages } from './project-stages.js';

/** Global, like numbering and audit: the module that owns a stage guard injects `ProjectStages`. */
@Global()
@Module({
  providers: [
    {
      provide: ProjectStages,
      inject: [AuditWriter, MoneyGuard],
      useFactory: (audit: AuditWriter, money: MoneyGuard) => new ProjectStages(audit, money),
    },
  ],
  exports: [ProjectStages],
})
export class ProjectStagesModule {}
