import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { KEY_PORT } from '../../platform/crypto/crypto.tokens.js';
import type { KeyPort } from '../../platform/crypto/key-port.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule, IdempotencyService } from '../../platform/idempotency/index.js';
import { ChatCommands } from './chat.commands.js';
import { ChatController } from './chat.controller.js';
import { ChatConversations } from './chat.conversations.js';
import { ChatKeys } from './chat.keys.js';
import { ChatMessages } from './chat.messages.js';

const clock = (): Date => new Date();

@Module({
  imports: [IdempotencyModule],
  controllers: [ChatController],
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
  ],
})
export class ChatModule {}
