import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { AssistantSettingsController } from './settings/settings.controller.js';
import { AssistantSettingsRepository } from './settings/settings.repository.js';
import { AssistantSettingsService } from './settings/settings.service.js';

/**
 * The project assistant (design `docs/design/project-assistant.md`, slice M19-1a): the AI
 * switches, the budget, the model port with its fake, the tools' executor and the answer. The
 * turn routes and the conversations come with M19-2a.
 */
@Module({
  controllers: [AssistantSettingsController],
  providers: [
    {
      provide: AssistantSettingsService,
      inject: [Database, AuditWriter, PinoLogger, APP_CONFIG],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        logger: PinoLogger,
        config: AppConfig,
      ): AssistantSettingsService => {
        logger.setContext(AssistantSettingsService.name);
        return new AssistantSettingsService({
          database,
          repository: new AssistantSettingsRepository(),
          audit,
          logger,
          sector: config.aiClientSector,
        });
      },
    },
  ],
})
export class AssistantModule {}
