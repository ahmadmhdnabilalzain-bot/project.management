import { z } from 'zod';
import { CHAT_RECORD_TYPES, CHAT_THREAD_SCOPES } from './constants.js';

export const chatThreadParamsSchema = z.object({
  recordType: z.enum(CHAT_RECORD_TYPES),
  scope: z.enum(CHAT_THREAD_SCOPES),
});
export type ChatThreadScope = (typeof CHAT_THREAD_SCOPES)[number];
export type ChatRecordType = (typeof CHAT_RECORD_TYPES)[number];

/** One of the two threads of a record, as the reader stands in it. */
export const chatThreadSchema = z.object({
  /** `shared` is read by everyone who sees the record; `internal` by the reader's company only. */
  scope: z.enum(CHAT_THREAD_SCOPES),
  lastSeq: z.number().int(),
  lastMessageAt: z.iso.datetime().nullable(),
  lastReadSeq: z.number().int(),
  unread: z.number().int(),
  unreadCapped: z.boolean(),
  /** Grows with every message: ask for the messages changed since it. */
  lastChangeNo: z.number().int(),
});
export type ChatThread = z.infer<typeof chatThreadSchema>;

export const chatThreadListResponseSchema = z.object({ items: z.array(chatThreadSchema) });
export type ChatThreadListResponse = z.infer<typeof chatThreadListResponseSchema>;

export const chatThreadMessageSchema = z.object({
  id: z.uuid(),
  seq: z.number().int(),
  changeNo: z.number().int(),
  senderUserId: z.uuid(),
  senderName: z.string(),
  /** The company the sender wrote for: a record's thread has several. */
  organisationName: z.string(),
  organisationNameAr: z.string().nullable(),
  clientMsgId: z.uuid(),
  body: z.string(),
  createdAt: z.iso.datetime(),
  clientCreatedAt: z.iso.datetime().nullable(),
});
export type ChatThreadMessage = z.infer<typeof chatThreadMessageSchema>;

export const chatThreadMessageListResponseSchema = z.object({
  items: z.array(chatThreadMessageSchema),
  /** More of what was asked for remains. */
  more: z.boolean(),
});
export type ChatThreadMessageListResponse = z.infer<typeof chatThreadMessageListResponseSchema>;
