import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import type { ModuleSwitches } from '@pm/contracts';
import { MODULE_SWITCHES } from '../../platform/modules/module-switches.token.js';
import { ParticipationRepository } from '../auth-session/index.js';
import {
  InstanceRepository,
  openStepOf,
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { reportSectionAttachments } from './reports/report.attachments.js';
import { ReportSubmitService } from './reports/report-submit.service.js';
import { reportRegistration, ReportWorkflow } from './reports/report.workflow.js';
import { ReportAmendmentService } from './reports/report-amendment.service.js';
import { ReportSectionService } from './reports/report-section.service.js';
import { ReportHindranceService } from './reports/report-hindrance.service.js';
import { ReportNoteService } from './reports/report-note.service.js';
import { ReportVisitorService } from './reports/report-visitor.service.js';
import { ReportBlockerLinkService } from './reports/report-blocker-link.service.js';
import { ReportBlockerLinkController } from './reports/report-blocker-link.controller.js';
import {
  BlockerVisibility,
  BlockerVisibilityModule,
} from '../../platform/blocker-visibility/blocker-visibility.js';
import { ReportHindranceController } from './reports/report-hindrance.controller.js';
import { ReportNoteController } from './reports/report-note.controller.js';
import { ReportVisitorController } from './reports/report-visitor.controller.js';
import { ReportController } from './reports/report.controller.js';
import { ReportRepository } from './reports/report.repository.js';
import { ReportService } from './reports/report.service.js';
import { ReportComplianceService } from './reports/report-compliance.service.js';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { Outbox } from '../../platform/events/outbox.js';
import { SiteSettingsRepository } from './site-settings.repository.js';
import { SiteSettingsService } from './site-settings.service.js';
import { SiteController } from './site.controller.js';
import { WeatherEntryRepository } from './weather/weather-entry.repository.js';
import { CalendarService } from '../../platform/calendar/index.js';
import { RecordGrantService } from '../../platform/grants/index.js';
import { IdempotencyModule, IdempotencyService } from '../../platform/idempotency/index.js';
import { MeetingCommands } from './meetings/meeting.commands.js';
import { NumberingService, PartyShortCodes } from '../../platform/numbering/index.js';
import { MeetingController } from './meetings/meeting.controller.js';
import { MeetingGenerator } from './meetings/meeting-generator.js';
import { MeetingScreenController } from './meetings/meeting-screen.controller.js';
import { MeetingScreenRepository } from './meetings/meeting-screen.repository.js';
import { MeetingScreenService } from './meetings/meeting-screen.service.js';
import { MeetingSeriesService } from './meetings/meeting-series.service.js';
import { MeetingRepository } from './meetings/meeting.repository.js';
import { MeetingService } from './meetings/meeting.service.js';
import { MyMeetingsController } from './meetings/my-meetings.controller.js';
import { MyMeetingsRepository } from './meetings/my-meetings.repository.js';
import { MyMeetingsService } from './meetings/my-meetings.service.js';
import { MinutesController } from './minutes/minutes.controller.js';
import { MinutesRepository } from './minutes/minutes.repository.js';
import { MinutesService } from './minutes/minutes.service.js';
import { WeatherEntryService } from './weather/weather-entry.service.js';
import { WeatherIngestService } from './weather/weather-ingest.service.js';
import { WeatherRepository } from './weather/weather.repository.js';
import { WeatherService } from './weather/weather.service.js';

/**
 * Site: reporting settings, station readings and typed weather (design 03, slice M06-1a), and the
 * daily site report (M06-6a, in `reports/`). `WeatherService.days` is the
 * `WeatherDays` port (P-11).
 */
@Module({
  imports: [IdempotencyModule, AttachmentsModule, WorkflowModule, BlockerVisibilityModule],
  controllers: [
    SiteController,
    MeetingController,
    MeetingScreenController,
    MyMeetingsController,
    MinutesController,
    ReportController,
    ReportHindranceController,
    ReportNoteController,
    ReportVisitorController,
    ReportBlockerLinkController,
  ],
  providers: [
    {
      provide: ReportRepository,
      inject: [BlockerVisibility],
      useFactory: (blockers: BlockerVisibility) => new ReportRepository(blockers),
    },
    {
      provide: ReportComplianceService,
      inject: [Database, ReportRepository, SiteSettingsRepository, CalendarService],
      useFactory: (
        database: Database,
        reports: ReportRepository,
        settings: SiteSettingsRepository,
        calendar: CalendarService,
      ): ReportComplianceService =>
        new ReportComplianceService({ database, reports, settings, calendar }),
    },
    {
      provide: ReportService,
      inject: [
        Database,
        ReportRepository,
        SiteSettingsRepository,
        WeatherEntryRepository,
        AuditWriter,
        CalendarService,
        PartyShortCodes,
        WorkflowEngineService,
        CursorSigner,
      ],
      useFactory: (
        database: Database,
        reports: ReportRepository,
        settings: SiteSettingsRepository,
        entries: WeatherEntryRepository,
        audit: AuditWriter,
        calendar: CalendarService,
        shortCodes: PartyShortCodes,
        engine: WorkflowEngineService,
        cursors: CursorSigner,
      ): ReportService =>
        new ReportService({
          cursors,
          database,
          reports,
          settings,
          entries,
          audit,
          calendar,
          shortCodes,
          openStepOf: openStepOf(engine),
        }),
    },
    { provide: InstanceRepository, useFactory: () => new InstanceRepository() },
    { provide: ParticipationRepository, useFactory: () => new ParticipationRepository() },
    {
      provide: ReportWorkflow,
      inject: [ParticipationRepository],
      useFactory: (participations: ParticipationRepository): ReportWorkflow =>
        new ReportWorkflow(participations),
    },
    {
      provide: ReportSubmitService,
      inject: [
        Database,
        ReportRepository,
        SiteSettingsRepository,
        WeatherEntryRepository,
        AuditWriter,
        CalendarService,
        WorkflowEngineService,
        InstanceRepository,
        MODULE_SWITCHES,
      ],
      useFactory: (
        database: Database,
        reports: ReportRepository,
        settings: SiteSettingsRepository,
        entries: WeatherEntryRepository,
        audit: AuditWriter,
        calendar: CalendarService,
        engine: WorkflowEngineService,
        instances: InstanceRepository,
        switches: ModuleSwitches,
      ): ReportSubmitService =>
        new ReportSubmitService({
          database,
          reports,
          settings,
          entries,
          audit,
          calendar,
          engine,
          instances,
          switches,
        }),
    },
    {
      provide: ReportAmendmentService,
      inject: [Database, ReportRepository, SiteSettingsRepository, AuditWriter],
      useFactory: (
        database: Database,
        reports: ReportRepository,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
      ): ReportAmendmentService => new ReportAmendmentService(database, reports, settings, audit),
    },
    {
      provide: ReportSectionService,
      inject: [Database, ReportRepository, SiteSettingsRepository, AuditWriter],
      useFactory: (
        database: Database,
        reports: ReportRepository,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
      ): ReportSectionService => new ReportSectionService(database, reports, settings, audit),
    },
    {
      provide: ReportHindranceService,
      inject: [Database, ReportRepository, SiteSettingsRepository, AuditWriter],
      useFactory: (
        database: Database,
        reports: ReportRepository,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
      ): ReportHindranceService => new ReportHindranceService(database, reports, settings, audit),
    },
    {
      provide: ReportNoteService,
      inject: [Database, ReportRepository, SiteSettingsRepository, AuditWriter],
      useFactory: (
        database: Database,
        reports: ReportRepository,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
      ): ReportNoteService => new ReportNoteService(database, reports, settings, audit),
    },
    {
      provide: ReportVisitorService,
      inject: [Database, ReportRepository, SiteSettingsRepository, AuditWriter],
      useFactory: (
        database: Database,
        reports: ReportRepository,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
      ): ReportVisitorService => new ReportVisitorService(database, reports, settings, audit),
    },
    {
      provide: ReportBlockerLinkService,
      inject: [Database, ReportRepository, SiteSettingsRepository, AuditWriter],
      useFactory: (
        database: Database,
        reports: ReportRepository,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
      ): ReportBlockerLinkService =>
        new ReportBlockerLinkService(database, reports, settings, audit),
    },
    { provide: SiteSettingsRepository, useFactory: () => new SiteSettingsRepository() },
    { provide: WeatherRepository, useFactory: () => new WeatherRepository() },
    { provide: WeatherEntryRepository, useFactory: () => new WeatherEntryRepository() },
    { provide: MeetingRepository, useFactory: () => new MeetingRepository() },
    { provide: MyMeetingsRepository, useFactory: () => new MyMeetingsRepository() },
    { provide: MeetingScreenRepository, useFactory: () => new MeetingScreenRepository() },
    {
      provide: MeetingScreenService,
      inject: [
        Database,
        MeetingService,
        MeetingRepository,
        MeetingScreenRepository,
        SiteSettingsRepository,
        CalendarService,
      ],
      useFactory: (
        database: Database,
        meetings: MeetingService,
        records: MeetingRepository,
        screens: MeetingScreenRepository,
        settings: SiteSettingsRepository,
        calendar: CalendarService,
      ): MeetingScreenService =>
        new MeetingScreenService(database, meetings, records, screens, settings, calendar),
    },
    {
      provide: MyMeetingsService,
      inject: [Database, MyMeetingsRepository],
      useFactory: (database: Database, repository: MyMeetingsRepository): MyMeetingsService =>
        new MyMeetingsService(database, repository),
    },
    { provide: MinutesRepository, useFactory: () => new MinutesRepository() },
    {
      provide: MinutesService,
      inject: [
        Database,
        MinutesRepository,
        MeetingRepository,
        SiteSettingsRepository,
        RecordGrantService,
        NumberingService,
        PartyShortCodes,
        AuditWriter,
      ],
      useFactory: (
        database: Database,
        minutes: MinutesRepository,
        meetings: MeetingRepository,
        settings: SiteSettingsRepository,
        grants: RecordGrantService,
        numbering: NumberingService,
        shortCodes: PartyShortCodes,
        audit: AuditWriter,
      ): MinutesService =>
        new MinutesService({
          database,
          minutes,
          meetings,
          settings,
          grants,
          numbering,
          shortCodes,
          audit,
        }),
    },
    {
      provide: MeetingGenerator,
      inject: [
        MeetingRepository,
        NumberingService,
        RecordGrantService,
        AuditWriter,
        CalendarService,
        PartyShortCodes,
      ],
      useFactory: (
        repository: MeetingRepository,
        numbering: NumberingService,
        grants: RecordGrantService,
        audit: AuditWriter,
        calendar: CalendarService,
        shortCodes: PartyShortCodes,
      ): MeetingGenerator =>
        new MeetingGenerator(repository, numbering, grants, audit, calendar, shortCodes),
    },
    {
      provide: MeetingCommands,
      inject: [IdempotencyService, MeetingService, PinoLogger],
      useFactory: (
        idempotency: IdempotencyService,
        meetings: MeetingService,
        logger: PinoLogger,
      ): MeetingCommands => {
        logger.setContext(MeetingCommands.name);
        return new MeetingCommands(idempotency, meetings, logger);
      },
    },
    {
      provide: MeetingSeriesService,
      inject: [MeetingRepository, MeetingGenerator, SiteSettingsRepository, AuditWriter],
      useFactory: (
        repository: MeetingRepository,
        generator: MeetingGenerator,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
      ): MeetingSeriesService => {
        return new MeetingSeriesService(repository, generator, settings, audit);
      },
    },
    {
      provide: MeetingService,
      inject: [
        Database,
        MeetingRepository,
        MeetingGenerator,
        MeetingSeriesService,
        SiteSettingsRepository,
        AuditWriter,
        CalendarService,
      ],
      useFactory: (
        database: Database,
        repository: MeetingRepository,
        generator: MeetingGenerator,
        series: MeetingSeriesService,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
        calendar: CalendarService,
      ): MeetingService =>
        new MeetingService(database, repository, generator, series, settings, audit, calendar),
    },
    {
      provide: WeatherEntryService,
      inject: [Database, WeatherEntryRepository, SiteSettingsRepository, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        entries: WeatherEntryRepository,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
        logger: PinoLogger,
      ): WeatherEntryService => {
        logger.setContext(WeatherEntryService.name);
        return new WeatherEntryService(database, entries, settings, audit, logger);
      },
    },
    {
      provide: SiteSettingsService,
      inject: [Database, SiteSettingsRepository, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        repository: SiteSettingsRepository,
        audit: AuditWriter,
        logger: PinoLogger,
      ): SiteSettingsService => {
        logger.setContext(SiteSettingsService.name);
        return new SiteSettingsService(database, repository, audit, logger);
      },
    },
    {
      provide: WeatherService,
      inject: [Database, WeatherRepository, SiteSettingsRepository, WeatherEntryRepository],
      useFactory: (
        database: Database,
        readings: WeatherRepository,
        settings: SiteSettingsRepository,
        entries: WeatherEntryRepository,
      ): WeatherService => new WeatherService(database, readings, settings, entries),
    },
    {
      provide: WeatherIngestService,
      inject: [Database, WeatherRepository, SiteSettingsRepository, APP_CONFIG],
      useFactory: (
        database: Database,
        readings: WeatherRepository,
        settings: SiteSettingsRepository,
        config: AppConfig,
      ): WeatherIngestService =>
        new WeatherIngestService(
          database,
          readings,
          settings,
          new Outbox(),
          config.deploymentProfile,
        ),
    },
  ],
  exports: [WeatherService, WeatherIngestService],
})
export class SiteModule implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ReportRepository) private readonly reports: ReportRepository,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(ReportWorkflow) private readonly reportWorkflow: ReportWorkflow,
  ) {}

  onModuleInit(): void {
    this.attachable.register(reportSectionAttachments(this.database, this.reports));
    this.workflows.register(reportRegistration(this.reportWorkflow));
  }
}
