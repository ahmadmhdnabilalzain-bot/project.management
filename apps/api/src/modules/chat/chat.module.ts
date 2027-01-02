import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { KEY_PORT } from '../../platform/crypto/crypto.tokens.js';
import type { KeyPort } from '../../platform/crypto/key-port.js';
import { Outbox } from '../../platform/events/outbox.js';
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
import { DiscussableRecords } from './discussable-records.js';

const clock = (): Date => new Date();

@Module({
  imports: [IdempotencyModule],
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
      inject: [ChatConversations, AuditWriter],
      useFactory: (conversations: ChatConversations, audit: AuditWriter): ChatChannels =>
        new ChatChannels({ conversations, audit, clock }),
    },
    {
      provide: ChatMessages,
      inject: [ChatConversations, ChatKeys, AuditWriter],
      useFactory: (
        conversations: ChatConversations,
        keys: ChatKeys,
        audit: AuditWriter,
      ): ChatMessages =>
        new ChatMessages({ conversations, keys, audit, outbox: new Outbox(), clock }),
    },
    {
      provide: ChatCommands,
      inject: [ChatMessages, IdempotencyService],
      useFactory: (messages: ChatMessages, idempotency: IdempotencyService): ChatCommands =>
        new ChatCommands(messages, idempotency),
    },
    DiscussableRecords,
    {
      provide: ChatThreads,
      inject: [DiscussableRecords, ChatKeys, AuditWriter],
      useFactory: (records: DiscussableRecords, keys: ChatKeys, audit: AuditWriter): ChatThreads =>
        new ChatThreads({ records, keys, audit, clock }),
    },
    {
      provide: ChatThreadCommands,
      inject: [ChatThreads, IdempotencyService],
      useFactory: (threads: ChatThreads, idempotency: IdempotencyService): ChatThreadCommands =>
        new ChatThreadCommands(threads, idempotency),
    },
  ],
  exports: [DiscussableRecords],
})
export class ChatModule {}
