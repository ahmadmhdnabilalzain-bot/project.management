import { Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { CalendarService } from '../../platform/calendar/index.js';
import { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { planPartiesLoader, setPlanLoader } from './plan.resource.js';
import { WeightSetController } from './weight-set.controller.js';
import { WeightSetRepository } from './weight-set.repository.js';
import { WeightSetService } from './weight-set.service.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { ProjectStructureModule } from '../project-structure/project-structure.module.js';
import { ProjectStructureService } from '../project-structure/project-structure.service.js';
import { BaselineImportController } from './baseline/import.controller.js';
import { baselineImportAttachments } from './baseline/import.files.js';
import { BaselineImportRepository } from './baseline/import.repository.js';
import { BaselineImportService } from './baseline/import.service.js';
import { ProgrammeWriter } from './baseline/programme.writer.js';
import { BaselineController } from './baseline/baseline.controller.js';
import { BaselineRepository } from './baseline/baseline.repository.js';
import { BaselineService } from './baseline/baseline.service.js';
import { openProgressGate, PROGRESS_GATE, type ProgressGate } from './progress-gate.js';
import { ProgressCommands } from './progress.commands.js';
import { ProgressController } from './progress.controller.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { ProgressRepository } from './progress.repository.js';
import { setScopeLoaders } from './progress.resource.js';
import { progressLeavesLoader, progressScopeLoader } from './progress.scope-loader.js';
import { ProgressReadController } from './progress-read.controller.js';
import { ProgressReadRepository } from './progress-read.repository.js';
import { ProgressReadService } from './progress-read.service.js';
import { ProgressService } from './progress.service.js';
import { SeriesReadService } from './series/series-read.service.js';
import { SeriesRepository } from './series/series.repository.js';

import { AlertController } from './alerts/alert.controller.js';
import { AlertReadService } from './alerts/alert-read.service.js';
import { AlertRepository } from './alerts/alert.repository.js';
import { evaluatorOf } from './alerts/evaluator.js';
import { MilestoneController } from './milestones/milestone.controller.js';
import { MilestoneRepository } from './milestones/milestone.repository.js';
import { MilestoneService } from './milestones/milestone.service.js';

import { NumberingModule, NumberingService } from '../../platform/numbering/index.js';
import { ProgressReportController } from './reports/report.controller.js';
import { ProgressReportRepository } from './reports/report.repository.js';
import { ProgressReportService } from './reports/report.service.js';

const CLOCK = Symbol('PROGRESS_CLOCK');

/** Progress claims, their verification and the live reads (design `live-progress-report.md`, slice M04-2a). */
@Module({
  imports: [AttachmentsModule, IdempotencyModule, NumberingModule, ProjectStructureModule],
  controllers: [
    ProgressController,
    ProgressReadController,
    WeightSetController,
    BaselineImportController,
    BaselineController,
    MilestoneController,
    AlertController,
    ProgressReportController,
  ],
  providers: [
    { provide: CLOCK, useValue: systemClock },
    { provide: PROGRESS_GATE, useValue: openProgressGate },
    { provide: ProgressRepository, useFactory: () => new ProgressRepository() },
    { provide: ProgressReadRepository, useFactory: () => new ProgressReadRepository() },
    {
      provide: ProgressReadService,
      inject: [Database, ProgressReadRepository, CLOCK, CursorSigner],
      useFactory: (
        database: Database,
        repository: ProgressReadRepository,
        clock: Clock,
        cursors: CursorSigner,
      ) => new ProgressReadService({ database, repository, clock, cursors }),
    },
    {
      provide: SeriesReadService,
      inject: [Database, ProgressReadRepository, CLOCK],
      useFactory: (database: Database, reads: ProgressReadRepository, clock: Clock) =>
        new SeriesReadService({ database, reads, series: new SeriesRepository(), clock }),
    },
    { provide: WeightSetRepository, useFactory: () => new WeightSetRepository() },
    {
      provide: WeightSetService,
      inject: [WeightSetRepository, ProgressRepository, AuditWriter, CLOCK, CursorSigner],
      useFactory: (
        repository: WeightSetRepository,
        participants: ProgressRepository,
        audit: AuditWriter,
        clock: Clock,
        cursors: CursorSigner,
      ) =>
        new WeightSetService({
          repository,
          participants,
          audit,
          outbox: new Outbox({ clock }),
          clock,
          cursors,
        }),
    },
    { provide: BaselineImportRepository, useFactory: () => new BaselineImportRepository() },
    {
      provide: BaselineImportService,
      inject: [
        BaselineImportRepository,
        ProgressRepository,
        ProjectStructureService,
        WeightSetService,
        AuditWriter,
      ],
      useFactory: (
        imports: BaselineImportRepository,
        participants: ProgressRepository,
        structure: ProjectStructureService,
        weightSets: WeightSetService,
        audit: AuditWriter,
      ) =>
        new BaselineImportService({
          imports,
          participants,
          writer: new ProgrammeWriter(imports, structure.wbs, weightSets),
          audit,
        }),
    },
    {
      provide: BaselineService,
      inject: [WeightSetRepository, ProgressRepository, AuditWriter, CLOCK, CursorSigner],
      useFactory: (
        weights: WeightSetRepository,
        participants: ProgressRepository,
        audit: AuditWriter,
        clock: Clock,
        cursors: CursorSigner,
      ) =>
        new BaselineService({
          baselines: new BaselineRepository(),
          weights,
          participants,
          audit,
          outbox: new Outbox({ clock }),
          cursors,
        }),
    },
    {
      provide: MilestoneService,
      inject: [CalendarService, AuditWriter, CLOCK],
      useFactory: (calendars: CalendarService, audit: AuditWriter, clock: Clock) =>
        new MilestoneService({
          milestones: new MilestoneRepository(),
          evaluator: evaluatorOf(new Outbox({ clock }), () => clock.now()),
          calendars,
          audit,
          clock,
        }),
    },
    {
      provide: ProgressReportService,
      inject: [
        Database,
        ProgressReadRepository,
        ProgressReadService,
        SeriesReadService,
        MilestoneService,
        NumberingService,
        AuditWriter,
        CLOCK,
      ],
      useFactory: (
        database: Database,
        reads: ProgressReadRepository,
        progress: ProgressReadService,
        series: SeriesReadService,
        milestones: MilestoneService,
        numbering: NumberingService,
        audit: AuditWriter,
        clock: Clock,
      ) =>
        new ProgressReportService({
          database,
          reports: new ProgressReportRepository(),
          reads,
          progress,
          series,
          milestones,
          numbering,
          audit,
          clock,
        }),
    },
    {
      provide: AlertReadService,
      inject: [Database, ProgressReadRepository, ProgressRepository],
      useFactory: (
        database: Database,
        reads: ProgressReadRepository,
        repository: ProgressRepository,
      ) =>
        new AlertReadService({
          database,
          reads,
          mainContractors: (tx, projectId) => repository.mainContractors(tx, projectId),
          alerts: new AlertRepository(),
          milestones: new MilestoneRepository(),
        }),
    },
    {
      provide: ProgressCommands,
      inject: [
        ProgressRepository,
        AuditWriter,
        PROGRESS_GATE,
        CLOCK,
        IdempotencyService,
        PinoLogger,
      ],
      useFactory: (
        repository: ProgressRepository,
        audit: AuditWriter,
        gate: ProgressGate,
        clock: Clock,
        idempotency: IdempotencyService,
        logger: PinoLogger,
      ): ProgressCommands => {
        logger.setContext(ProgressService.name);
        const service = new ProgressService({
          repository,
          audit,
          outbox: new Outbox({ clock }),
          gate,
          clock,
          logger,
        });
        return new ProgressCommands(service, idempotency);
      },
    },
  ],
})
export class ProgressModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ProgressRepository) private readonly repository: ProgressRepository,
    @Inject(ProgressReadRepository) private readonly reads: ProgressReadRepository,
    @Inject(BaselineImportRepository) private readonly imports: BaselineImportRepository,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
  ) {}

  onModuleInit(): void {
    setScopeLoaders({
      scope: progressScopeLoader(this.database, this.repository),
      leaves: progressLeavesLoader(this.database, this.repository, this.reads),
    });
    setPlanLoader(planPartiesLoader(this.database, this.repository));
    this.attachable.register(
      baselineImportAttachments(this.database, this.imports, this.repository),
    );
  }

  onModuleDestroy(): void {
    setScopeLoaders(undefined);
    setPlanLoader(undefined);
  }
}
