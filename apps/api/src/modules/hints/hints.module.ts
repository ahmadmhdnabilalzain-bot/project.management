import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { AssistantSettingsRepository } from '../assistant/settings/settings.repository.js';
import { AssistantSettingsService } from '../assistant/settings/settings.service.js';
import { loadCatalogue } from './catalogue/catalogue.js';
import { HINTS } from './hints.feature.js';
import { HINT_SETTINGS, HintSettingsController } from './settings/hint-settings.controller.js';

/** The check catalogue, read once: a catalogue that is not well formed stops the start. */
export const HINT_CATALOGUE = Symbol('HINT_CATALOGUE');

/**
 * The AI hints (design `docs/design/ai-review-hints.md`, slice M20-1a): their switches, the check
 * catalogue and the clause port. No run is made yet; that is M20-2a.
 */
@Module({
  controllers: [HintSettingsController],
  providers: [
    { provide: HINT_CATALOGUE, useFactory: () => loadCatalogue() },
    {
      provide: HINT_SETTINGS,
      inject: [Database, AuditWriter, PinoLogger, APP_CONFIG],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        logger: PinoLogger,
        config: AppConfig,
      ): AssistantSettingsService => {
        logger.setContext('HintSettings');
        return new AssistantSettingsService({
          database,
          repository: new AssistantSettingsRepository(HINTS),
          audit,
          logger,
          sector: config.aiClientSector,
        });
      },
    },
  ],
})
export class HintsModule {}
