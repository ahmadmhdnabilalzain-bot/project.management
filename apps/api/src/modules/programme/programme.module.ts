import { Module } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { ProjectCalendarRepository } from '../../platform/calendar/index.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { ProgressRepository } from '../progress/progress.repository.js';
import { ProgrammeExportController } from './programme-export.controller.js';
import { ProgrammeController } from './programme.controller.js';
import { ProgrammeRepository } from './programme.repository.js';
import { ProgrammeService } from './programme.service.js';

/** The programme written in the app (design programme.md). */
@Module({
  imports: [IdempotencyModule],
  controllers: [ProgrammeController, ProgrammeExportController],
  providers: [
    {
      provide: ProgrammeService,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter) =>
        new ProgrammeService({
          repository: new ProgrammeRepository(),
          calendars: new ProjectCalendarRepository(),
          participants: new ProgressRepository(),
          audit,
        }),
    },
  ],
})
export class ProgrammeModule {}
