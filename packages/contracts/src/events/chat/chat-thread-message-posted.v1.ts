import { z } from 'zod';
import { CHAT_RECORD_TYPES, CHAT_THREAD_SCOPES } from '../../chat/constants.js';
import { defineEventContract } from '../contract.js';

/** A message was written on a record's thread (ADR-0020 D3a). Ids only: never a word of it. */
export const chatThreadMessagePostedV1 = defineEventContract({
  type: 'chat.thread_message_posted.v1',
  aggregateType: 'chat_thread_message',
  payload: z.strictObject({
    recordType: z.enum(CHAT_RECORD_TYPES).meta({ sensitivity: 'S0' }),
    recordId: z.uuid().meta({ sensitivity: 'S0' }),
    /** Which of the record's threads: a reader of an internal one is the writer's own company. */
    scope: z.enum(CHAT_THREAD_SCOPES).meta({ sensitivity: 'S0' }),
    messageId: z.uuid().meta({ sensitivity: 'S0' }),
    seq: z.int().positive().meta({ sensitivity: 'S0' }),
    senderUserId: z.uuid().meta({ sensitivity: 'S0' }),
    senderParticipantId: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
