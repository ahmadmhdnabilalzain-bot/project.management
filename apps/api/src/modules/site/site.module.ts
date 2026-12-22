import { Module } from '@nestjs/common';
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
import { NumberingService } from '../../platform/numbering/index.js';
import { MeetingController } from './meetings/meeting.controller.js';
import { MeetingGenerator } from './meetings/meeting-generator.js';
import { MeetingRepository } from './meetings/meeting.repository.js';
import { MeetingService } from './meetings/meeting.service.js';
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
  controllers: [SiteController, MeetingController],
  providers: [
    { provide: SiteSettingsRepository, useFactory: () => new SiteSettingsRepository() },
    { provide: WeatherRepository, useFactory: () => new WeatherRepository() },
    { provide: WeatherEntryRepository, useFactory: () => new WeatherEntryRepository() },
    { provide: MeetingRepository, useFactory: () => new MeetingRepository() },
    {
      provide: MeetingGenerator,
      inject: [
        MeetingRepository,
        NumberingService,
        RecordGrantService,
        AuditWriter,
        CalendarService,
      ],
      useFactory: (
        repository: MeetingRepository,
        numbering: NumberingService,
        grants: RecordGrantService,
        audit: AuditWriter,
        calendar: CalendarService,
      ): MeetingGenerator => new MeetingGenerator(repository, numbering, grants, audit, calendar),
    },
    {
      provide: MeetingService,
      inject: [
        Database,
        MeetingRepository,
        MeetingGenerator,
        SiteSettingsRepository,
        AuditWriter,
        PinoLogger,
        CalendarService,
      ],
      useFactory: (
        database: Database,
        repository: MeetingRepository,
        generator: MeetingGenerator,
        settings: SiteSettingsRepository,
        audit: AuditWriter,
        logger: PinoLogger,
        calendar: CalendarService,
      ): MeetingService => {
        logger.setContext(MeetingService.name);
        return new MeetingService(
          database,
          repository,
          generator,
          settings,
          audit,
          logger,
          calendar,
        );
      },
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
export class SiteModule {}
