import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * A message was written (ADR-0020). Ids only: never a word of it, a title or a mention. What a
 * reader is shown is read from the conversation, under their own membership.
 */
export const chatMessagePostedV1 = defineEventContract({
  type: 'chat.message_posted.v1',
  aggregateType: 'chat_message',
  payload: z.strictObject({
    conversationId: z.uuid().meta({ sensitivity: 'S0' }),
    messageId: z.uuid().meta({ sensitivity: 'S0' }),
    seq: z.int().positive().meta({ sensitivity: 'S0' }),
    senderUserId: z.uuid().meta({ sensitivity: 'S0' }),
    /** The seat the sender wrote from: a reader of the conversation is bound to it. */
    senderParticipantId: z.uuid().meta({ sensitivity: 'S0' }),
    kind: z.enum(['dm', 'channel']).meta({ sensitivity: 'S0' }),
  }),
});
