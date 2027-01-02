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
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { DocumentControlModule } from '../document-control/document-control.module.js';
import { MarkupService } from '../document-control/markup/markup.service.js';
import { HintActionController } from './actions/hint-action.controller.js';
import { HintActionService } from './actions/hint-action.service.js';
import { HintReader } from './runs/hint-reading.js';
import { AssistantSettingsRepository } from '../assistant/settings/settings.repository.js';
import { AssistantSettingsService } from '../assistant/settings/settings.service.js';
import { type Catalogue, loadCatalogue } from './catalogue/catalogue.js';
import { HINTS } from './hints.feature.js';
import { HintCheckSettingsService } from './monitoring/check-settings.service.js';
import { HINT_SETTINGS, HintSettingsController } from './settings/hint-settings.controller.js';

/** The check catalogue, read once: a catalogue that is not well formed stops the start. */
export const HINT_CATALOGUE = Symbol('HINT_CATALOGUE');

/**
 * The AI hints (design `docs/design/ai-review-hints.md`, slice M20-1a): their switches, the check
 * catalogue and the clause port. No run is made yet; that is M20-2a.
 */
@Module({
  imports: [MoneyGuardModule, IdempotencyModule, DocumentControlModule],
  controllers: [HintSettingsController, HintRunController, HintActionController],
  providers: [
    {
      provide: HintActionService,
      inject: [Database, MarkupService, IdempotencyService, AuditWriter, APP_CONFIG],
      useFactory: (
        database: Database,
        comments: MarkupService,
        idempotency: IdempotencyService,
        audit: AuditWriter,
        config: AppConfig,
      ): HintActionService =>
        new HintActionService({
          reader: new HintReader({
            database,
            sector: config.aiClientSector,
            stops: config.hintStops,
            corpus: inventedCorpus(),
            model: createFakeReviewAdapter(),
          }),
          comments,
          idempotency,
          audit,
        }),
    },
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
          stops: config.hintStops,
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
      provide: HintCheckSettingsService,
      inject: [Database, AuditWriter, APP_CONFIG, HINT_CATALOGUE],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        config: AppConfig,
        catalogue: Catalogue,
      ): HintCheckSettingsService =>
        new HintCheckSettingsService({ database, audit, catalogue, stops: config.hintStops }),
    },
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
