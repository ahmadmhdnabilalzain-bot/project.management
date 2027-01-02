import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { KEY_PORT } from '../../platform/crypto/crypto.tokens.js';
import type { KeyPort } from '../../platform/crypto/key-port.js';
import { DiscussableRecords } from '../../platform/discussions/discussable-records.js';
import { DiscussionsModule } from '../../platform/discussions/discussions.module.js';
import { Outbox } from '../../platform/events/outbox.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { IdempotencyModule, IdempotencyService } from '../../platform/idempotency/index.js';
import { ChatCommands } from './chat.commands.js';
import { ChatChannelController } from './chat.channel.controller.js';
import { ChatChannels } from './chat.channels.js';
import { ChatController } from './chat.controller.js';
import { ChatConversations } from './chat.conversations.js';
import { ChatKeys } from './chat.keys.js';
import { ChatMessages } from './chat.messages.js';
import { ChatThreadCommands } from './chat.thread.commands.js';
import { ChatThreadController } from './chat.thread.controller.js';
import { ChatThreads } from './chat.threads.js';

const clock = (): Date => new Date();

@Module({
  imports: [DiscussionsModule, IdempotencyModule],
  controllers: [ChatController, ChatChannelController, ChatThreadController],
  providers: [
    {
      provide: ChatKeys,
      inject: [KEY_PORT],
      useFactory: (keyPort: KeyPort): ChatKeys => new ChatKeys(keyPort),
    },
    {
      provide: ChatConversations,
      inject: [AuditWriter, PinoLogger],
      useFactory: (audit: AuditWriter, logger: PinoLogger): ChatConversations => {
        logger.setContext(ChatConversations.name);
        return new ChatConversations({ audit, logger, clock });
      },
    },
    {
      provide: ChatChannels,
      inject: [ChatConversations, AuditWriter, MoneyGuard],
      useFactory: (
        conversations: ChatConversations,
        audit: AuditWriter,
        moneyGuard: MoneyGuard,
      ): ChatChannels => new ChatChannels({ conversations, audit, clock, moneyGuard }),
    },
    {
      provide: ChatMessages,
      inject: [ChatConversations, ChatKeys, AuditWriter, MoneyGuard],
      useFactory: (
        conversations: ChatConversations,
        keys: ChatKeys,
        audit: AuditWriter,
        moneyGuard: MoneyGuard,
      ): ChatMessages =>
        new ChatMessages({
          conversations,
          keys,
          audit,
          outbox: new Outbox(),
          moneyGuard,
          clock,
        }),
    },
    {
      provide: ChatCommands,
      inject: [ChatMessages, IdempotencyService],
      useFactory: (messages: ChatMessages, idempotency: IdempotencyService): ChatCommands =>
        new ChatCommands(messages, idempotency),
    },
    {
      provide: ChatThreads,
      inject: [DiscussableRecords, ChatKeys, AuditWriter, MoneyGuard],
      useFactory: (
        records: DiscussableRecords,
        keys: ChatKeys,
        audit: AuditWriter,
        moneyGuard: MoneyGuard,
      ): ChatThreads => new ChatThreads({ records, keys, audit, moneyGuard, clock }),
    },
    {
      provide: ChatThreadCommands,
      inject: [ChatThreads, IdempotencyService],
      useFactory: (threads: ChatThreads, idempotency: IdempotencyService): ChatThreadCommands =>
        new ChatThreadCommands(threads, idempotency),
    },
  ],
})
export class ChatModule {}
