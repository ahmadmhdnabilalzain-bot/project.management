import { Module } from '@nestjs/common';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { PinoLogger } from 'nestjs-pino';
import { HINTS_PROCESSING_LOCATION, HINTS_STATEMENT_VERSION } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { AssistantSettingsRepository } from '../assistant/settings/settings.repository.js';
import { AssistantSettingsService } from '../assistant/settings/settings.service.js';
import { CodeBasisController } from './code-basis.controller.js';
import { CodeBasisRepository } from './code-basis.repository.js';
import { CodeBasisService } from './code-basis.service.js';
import { HINT_SETTINGS, HintSettingsController } from './hint-settings.controller.js';
import { HintSwitchRepository } from './hint-switch.repository.js';
import { HintSwitchService } from './hint-switch.service.js';

/** Hints on submittals (M20): the switches, and the codes a project is built to. */
@Module({
  controllers: [CodeBasisController, HintSettingsController],
  providers: [
    {
      provide: HINT_SETTINGS,
      inject: [Database, AuditWriter, PinoLogger, APP_CONFIG],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        logger: PinoLogger,
        config: AppConfig,
      ): AssistantSettingsService =>
        new AssistantSettingsService({
          database,
          repository: new AssistantSettingsRepository('hints'),
          audit,
          logger,
          sector: config.aiClientSector,
          statement: {
            version: HINTS_STATEMENT_VERSION,
            processingLocation: HINTS_PROCESSING_LOCATION,
          },
        }),
    },
    {
      provide: HintSwitchService,
      inject: [Database, AuditWriter, PinoLogger, APP_CONFIG],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        logger: PinoLogger,
        config: AppConfig,
      ): HintSwitchService => {
        logger.setContext(HintSwitchService.name);
        return new HintSwitchService({
          database,
          repository: new HintSwitchRepository(),
          audit,
          logger,
          sector: config.aiClientSector,
        });
      },
    },
    {
      provide: CodeBasisService,
      inject: [Database, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        logger: PinoLogger,
      ): CodeBasisService => {
        logger.setContext(CodeBasisService.name);
        return new CodeBasisService(database, new CodeBasisRepository(), audit, logger);
      },
    },
  ],
})
export class HintsModule {}
