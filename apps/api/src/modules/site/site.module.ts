import { Inject, Module, type OnModuleInit } from '@nestjs/common';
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
import { ActionsController } from './actions/actions.controller.js';
import { ActionsRepository } from './actions/actions.repository.js';
import { ActionsService } from './actions/actions.service.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { meetingActionFiles } from './actions/action-attachments.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { MinutesApproval } from './minutes/approval/minutes-approval.js';
import {
  buildMinutesWorkflow,
  minutesRegistration,
} from './minutes/approval/minutes.registration.js';
import { CommentsRepository } from './minutes/comments/comments.repository.js';
import { MinutesComments } from './minutes/comments/comments.service.js';
import { MinutesController } from './minutes/minutes.controller.js';
import { MinutesRepository } from './minutes/minutes.repository.js';
import { MinutesService } from './minutes/minutes.service.js';
import { WeatherEntryService } from './weather/weather-entry.service.js';
import { WeatherIngestService } from './weather/weather-ingest.service.js';
import { WeatherRepository } from './weather/weather.repository.js';
import { WeatherService } from './weather/weather.service.js';

/**
 * Site: reporting settings, station readings and typed weather (design 03, slice M06-1a). The daily
 * site report comes in later slices of the same directory. `WeatherService.days` is the
 * `WeatherDays` port (P-11).
 */
@Module({
  imports: [AttachmentsModule, IdempotencyModule, WorkflowModule],
  controllers: [
    SiteController,
    MeetingController,
    MeetingScreenController,
    MyMeetingsController,
    MinutesController,
    ActionsController,
  ],
  providers: [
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
    { provide: ActionsRepository, useFactory: () => new ActionsRepository() },
    {
      provide: ActionsService,
      inject: [
        Database,
        ActionsRepository,
        MinutesRepository,
        SiteSettingsRepository,
        AuditWriter,
        CursorSigner,
      ],
      useFactory: (
        database: Database,
        actions: ActionsRepository,
        minutes: MinutesRepository,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
        cursors: CursorSigner,
      ): ActionsService =>
        new ActionsService({
          database,
          actions,
          minutes,
          settings,
          audit,
          cursors,
          outbox: new Outbox(),
          now: () => new Date(),
        }),
    },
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
        ActionsRepository,
        WorkflowEngineService,
        CalendarService,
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
        actions: ActionsRepository,
        engine: WorkflowEngineService,
        calendar: CalendarService,
      ): MinutesService =>
        new MinutesService({
          calendar,
          comments: new CommentsRepository(),
          approval: new MinutesApproval(engine, minutes),
          database,
          minutes,
          meetings,
          settings,
          grants,
          numbering,
          shortCodes,
          audit,
          actions,
          now: () => new Date(),
        }),
    },
    {
      provide: MinutesComments,
      inject: [
        Database,
        MinutesRepository,
        SiteSettingsRepository,
        RecordGrantService,
        AuditWriter,
      ],
      useFactory: (
        database: Database,
        minutes: MinutesRepository,
        settings: SiteSettingsRepository,
        grants: RecordGrantService,
        audit: AuditWriter,
      ): MinutesComments =>
        new MinutesComments({
          database,
          minutes,
          comments: new CommentsRepository(),
          settings,
          grants,
          audit,
          now: () => new Date(),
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
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(Database) private readonly database: Database,
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
  ) {}

  onModuleInit(): void {
    this.attachable.register(meetingActionFiles(this.database));
    this.workflows.register(minutesRegistration(buildMinutesWorkflow()));
  }
}
