import { Module } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { ProjectCalendarRepository } from '../../platform/calendar/index.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { ProgressRepository } from '../progress/progress.repository.js';
import { ProgrammeOwnerController } from './programme-owner.controller.js';
import { ProgrammeOwnerService } from './programme-owner.service.js';
import { ProgrammeController } from './programme.controller.js';
import { ProgrammeRepository } from './programme.repository.js';
import { ProgrammeService } from './programme.service.js';

/** The programme written in the app (design programme.md). */
@Module({
  imports: [IdempotencyModule],
  controllers: [ProgrammeController, ProgrammeOwnerController],
  providers: [
    {
      provide: ProgrammeOwnerService,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter) =>
        new ProgrammeOwnerService({
          repository: new ProgrammeRepository(),
          participants: new ProgressRepository(),
          audit,
        }),
    },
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
