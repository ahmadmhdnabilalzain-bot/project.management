import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { Outbox } from '../../platform/events/outbox.js';
import { SiteSettingsRepository } from './site-settings.repository.js';
import { SiteSettingsService } from './site-settings.service.js';
import { SiteController } from './site.controller.js';
import { WeatherIngestService } from './weather/weather-ingest.service.js';
import { WeatherRepository } from './weather/weather.repository.js';
import { WeatherService } from './weather/weather.service.js';

/**
 * Site: reporting settings and weather readings (design 03, slice M06-1a). The daily site report
 * and its typed weather come in later slices of the same directory. `WeatherService.days` is the
 * `WeatherDays` port (P-11).
 */
@Module({
  controllers: [SiteController],
  providers: [
    { provide: SiteSettingsRepository, useFactory: () => new SiteSettingsRepository() },
    { provide: WeatherRepository, useFactory: () => new WeatherRepository() },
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
      inject: [Database, WeatherRepository, SiteSettingsRepository],
      useFactory: (
        database: Database,
        readings: WeatherRepository,
        settings: SiteSettingsRepository,
      ): WeatherService => new WeatherService(database, readings, settings),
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
