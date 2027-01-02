import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { ProjectCalendarRepository } from '../../platform/calendar/index.js';
import { Database } from '../../platform/database/database.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { ProgressRepository } from '../progress/progress.repository.js';
import { ProgrammeImportController } from './import.controller.js';
import { programmeImportAttachments } from './import.files.js';
import { ProgrammeImportRepository } from './import.repository.js';
import { ProgrammeImportService } from './import.service.js';
import { ProgrammeExportController } from './programme-export.controller.js';
import { ProgrammeOwnerController } from './programme-owner.controller.js';
import { ProgrammeOwnerService } from './programme-owner.service.js';
import { ProgrammeController } from './programme.controller.js';
import { ProgrammeRepository } from './programme.repository.js';
import { ProgrammeService } from './programme.service.js';
import { WorkBlockers, WorkBlockersModule } from '../../platform/work-blockers/work-blockers.js';
import { systemClock } from '../../platform/events/clock.js';
import { LookAheadController } from './look-ahead.controller.js';
import { LookAheadService } from './look-ahead.service.js';
import { WeeklyPlanController } from './weekly-plan.controller.js';
import { WeeklyPlanRepository } from './weekly-plan.repository.js';
import { WeeklyPlanService } from './weekly-plan.service.js';
import { ProgrammeVersionController } from './version.controller.js';
import { ProgrammeVersionRepository } from './version.repository.js';
import { ProgrammeVersionService } from './version.service.js';

/** The programme written in the app (design programme.md). */
@Module({
  imports: [AttachmentsModule, IdempotencyModule, WorkBlockersModule],
  controllers: [
    ProgrammeController,
    ProgrammeExportController,
    ProgrammeImportController,
    ProgrammeOwnerController,
    LookAheadController,
    WeeklyPlanController,
    ProgrammeVersionController,
  ],
  providers: [
    WeeklyPlanRepository,
    {
      provide: WeeklyPlanService,
      inject: [ProgrammeService, WeeklyPlanRepository, AuditWriter],
      useFactory: (programmes: ProgrammeService, plans: WeeklyPlanRepository, audit: AuditWriter) =>
        new WeeklyPlanService({ programmes, plans, audit, clock: systemClock }),
    },
    {
      provide: LookAheadService,
      inject: [ProgrammeService, WorkBlockers],
      useFactory: (programmes: ProgrammeService, blockers: WorkBlockers) =>
        new LookAheadService({ programmes, blockers, clock: systemClock }),
    },
    {
      provide: ProgrammeVersionService,
      inject: [ProgrammeService, AuditWriter],
      useFactory: (programmes: ProgrammeService, audit: AuditWriter) =>
        new ProgrammeVersionService({
          programmes,
          versions: new ProgrammeVersionRepository(),
          audit,
        }),
    },
    ProgrammeImportRepository,
    {
      provide: ProgrammeImportService,
      inject: [ProgrammeImportRepository, ProgrammeService, AuditWriter],
      useFactory: (
        imports: ProgrammeImportRepository,
        programmes: ProgrammeService,
        audit: AuditWriter,
      ) => new ProgrammeImportService({ imports, programmes, audit }),
    },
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
export class ProgrammeModule implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ProgrammeImportRepository) private readonly imports: ProgrammeImportRepository,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
  ) {}

  onModuleInit(): void {
    this.attachable.register(programmeImportAttachments(this.database, this.imports));
  }
}
