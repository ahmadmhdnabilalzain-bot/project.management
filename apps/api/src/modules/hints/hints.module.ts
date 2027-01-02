import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { Outbox } from '../../platform/events/outbox.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { MoneyGuardModule } from '../../platform/money-guard/index.js';
import { AiBudgetRepository } from '../assistant/budget/budget.repository.js';
import { AiBudgetService } from '../assistant/budget/budget.service.js';
import { inventedCorpus } from './corpus/invented-corpus.js';
import { createFakeReviewAdapter } from './review/fake-review.adapter.js';
import { HintRunController } from './runs/hint-run.controller.js';
import { HintRunService } from './runs/hint-run.service.js';
import { AssistantSettingsRepository } from '../assistant/settings/settings.repository.js';
import { AssistantSettingsService } from '../assistant/settings/settings.service.js';
import { type Catalogue, loadCatalogue } from './catalogue/catalogue.js';
import { HINTS } from './hints.feature.js';
import { HINT_SETTINGS, HintSettingsController } from './settings/hint-settings.controller.js';

/** The check catalogue, read once: a catalogue that is not well formed stops the start. */
export const HINT_CATALOGUE = Symbol('HINT_CATALOGUE');

/**
 * The AI hints (design `docs/design/ai-review-hints.md`, slice M20-1a): their switches, the check
 * catalogue and the clause port. No run is made yet; that is M20-2a.
 */
@Module({
  imports: [MoneyGuardModule],
  controllers: [HintSettingsController, HintRunController],
  providers: [
    {
      provide: HintRunService,
      inject: [Database, AuditWriter, PinoLogger, APP_CONFIG, HINT_CATALOGUE],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        logger: PinoLogger,
        config: AppConfig,
        catalogue: Catalogue,
      ): HintRunService => {
        logger.setContext('Hints');
        const repository = new AiBudgetRepository(HINTS);
        return new HintRunService({
          database,
          audit,
          logger,
          catalogue,
          sector: config.aiClientSector,
          corpus: inventedCorpus(),
          model: createFakeReviewAdapter(),
          budget: new AiBudgetService({ database, repository, audit }),
          grants: new RecordGrantService(audit),
          outbox: new Outbox(),
        });
      },
    },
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
