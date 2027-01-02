import type { ModuleSwitches } from '@pm/contracts';
import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AssistantTools } from '../../platform/assistant-tools/registry.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/idempotency.service.js';
import { AiBudgetRepository } from './budget/budget.repository.js';
import { AiBudgetService } from './budget/budget.service.js';
import { AssistantChatController } from './chat/chat.controller.js';
import { MODULE_SWITCHES } from '../../platform/modules/module-switches.token.js';
import { AssistantAskService } from './chat/ask.service.js';
import { ConversationRepository } from './chat/conversation.repository.js';
import { AssistantConversationService } from './chat/conversation.service.js';
import { AssistantModelSource } from './model/model-source.js';
import { AssistantSettingsController } from './settings/settings.controller.js';
import { AssistantSettingsRepository } from './settings/settings.repository.js';
import { AssistantSettingsService } from './settings/settings.service.js';

/**
 * The project assistant (design `docs/design/project-assistant.md`, slices M19-1a and M19-2a):
 * the AI switches, the budget, the model port, the answer, and each person's conversations. The
 * tools come from the modules that own the records, through `AssistantTools`.
 */
@Module({
  imports: [IdempotencyModule],
  controllers: [AssistantSettingsController, AssistantChatController],
  providers: [
    { provide: AssistantModelSource, useFactory: () => new AssistantModelSource() },
    {
      provide: AssistantConversationService,
      inject: [Database, AuditWriter],
      useFactory: (database: Database, audit: AuditWriter): AssistantConversationService =>
        new AssistantConversationService({
          database,
          conversations: new ConversationRepository(),
          audit,
        }),
    },
    {
      provide: AssistantAskService,
      inject: [
        Database,
        AuditWriter,
        AssistantTools,
        AssistantModelSource,
        PinoLogger,
        APP_CONFIG,
        MODULE_SWITCHES,
        IdempotencyService,
      ],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        tools: AssistantTools,
        models: AssistantModelSource,
        logger: PinoLogger,
        config: AppConfig,
        switches: ModuleSwitches,
        idempotency: IdempotencyService,
      ): AssistantAskService => {
        logger.setContext(AssistantAskService.name);
        const usage = new AiBudgetRepository();
        return new AssistantAskService({
          database,
          conversations: new ConversationRepository(),
          settings: new AssistantSettingsRepository(),
          budget: new AiBudgetService({ database, repository: usage, audit }),
          usage,
          tools,
          models,
          audit,
          idempotency,
          logger,
          sector: config.aiClientSector,
          switches,
        });
      },
    },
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
