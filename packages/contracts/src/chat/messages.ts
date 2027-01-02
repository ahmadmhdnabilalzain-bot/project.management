import { z } from 'zod';
import { LIST_CURSOR_MAX } from '../route-contract.js';
import {
  CHAT_BODY_MAX,
  CHAT_CHANNEL_FOUNDERS_MAX,
  CHAT_CHANNEL_TITLE_MAX,
  CHAT_MEMBER_ROLES,
  CHAT_FORBIDDEN_CHARACTERS,
  CHAT_KINDS,
  CHAT_LIST_DEFAULT,
  CHAT_LIST_MAX,
  CHAT_PAGE_DEFAULT,
  CHAT_PAGE_MAX,
} from './constants.js';

/** Characters as a person counts them: code points, not UTF-16 units. */
const lengthOf = (text: string): number => Array.from(text).length;

/** Plain text, stored in NFC. Length is counted in characters, not in UTF-16 units. */
export const chatBodySchema = z
  .string()
  .transform((text) => text.normalize('NFC'))
  .refine((text) => text.trim().length > 0, 'A message cannot be empty.')
  .refine((text) => lengthOf(text) <= CHAT_BODY_MAX, `At most ${CHAT_BODY_MAX} characters.`)
  .refine((text) => !CHAT_FORBIDDEN_CHARACTERS.test(text), 'Direction overrides are not allowed.');

export const openDirectMessageRequestSchema = z.strictObject({ targetUserId: z.uuid() });
export type OpenDirectMessageRequest = z.infer<typeof openDirectMessageRequestSchema>;

export const createChannelRequestSchema = z.strictObject({
  title: z
    .string()
    .transform((text) => text.normalize('NFC').trim())
    .refine((text) => text.length > 0, 'A channel has a name.')
    .refine(
      (text) => lengthOf(text) <= CHAT_CHANNEL_TITLE_MAX,
      `At most ${CHAT_CHANNEL_TITLE_MAX} characters.`,
    )
    .refine(
      (text) => !CHAT_FORBIDDEN_CHARACTERS.test(text),
      'Direction overrides are not allowed.',
    ),
  /** The people beside the caller, who becomes the channel's administrator. */
  memberIds: z.array(z.uuid()).max(CHAT_CHANNEL_FOUNDERS_MAX),
});
export type CreateChannelRequest = z.input<typeof createChannelRequestSchema>;

export const putChannelMemberRequestSchema = z.strictObject({ role: z.enum(CHAT_MEMBER_ROLES) });
export type PutChannelMemberRequest = z.infer<typeof putChannelMemberRequestSchema>;

export const postMessageRequestSchema = z.strictObject({
  body: chatBodySchema,
  /** Made by the client, for ordering and local de-duplication only. */
  clientMsgId: z.uuid(),
  clientCreatedAt: z.iso.datetime().optional(),
});
export type PostMessageRequest = z.input<typeof postMessageRequestSchema>;

export const editMessageRequestSchema = z.strictObject({ body: chatBodySchema });
export type EditMessageRequest = z.input<typeof editMessageRequestSchema>;

export const markReadRequestSchema = z.strictObject({ lastReadSeq: z.number().int().min(0) });
export type MarkReadRequest = z.infer<typeof markReadRequestSchema>;

export const chatPersonSchema = z.object({
  userId: z.uuid(),
  name: z.string(),
  organisationName: z.string(),
  organisationNameAr: z.string().nullable(),
  partyType: z.string(),
});
export type ChatPerson = z.infer<typeof chatPersonSchema>;

export const chatRecipientsResponseSchema = z.object({ items: z.array(chatPersonSchema) });
export type ChatRecipientsResponse = z.infer<typeof chatRecipientsResponseSchema>;

export const chatMemberSchema = chatPersonSchema.extend({
  role: z.enum(CHAT_MEMBER_ROLES),
  /** False when the person can no longer be written to: their seat or their company ended. */
  active: z.boolean(),
  /** The caller may take this person out of the channel. */
  mayRemove: z.boolean(),
});
export type ChatMember = z.infer<typeof chatMemberSchema>;

export const chatMemberListResponseSchema = z.object({
  items: z.array(chatMemberSchema),
  /** Who the caller may add; empty unless they administer the channel. */
  addable: z.array(chatPersonSchema),
  /** With the client side in the channel, a contractor changes only their own company's people. */
  ownCompanyOnly: z.boolean(),
});
export type ChatMemberListResponse = z.infer<typeof chatMemberListResponseSchema>;

/** Messages written while the reader's company was not in the channel: they are not shown. */
export const chatHiddenPeriodSchema = z.object({
  /** The first message shown after them. */
  beforeSeq: z.number().int(),
  /** When the company left; `null` when it had not yet joined. */
  from: z.iso.datetime().nullable(),
  to: z.iso.datetime(),
});
export type ChatHiddenPeriod = z.infer<typeof chatHiddenPeriodSchema>;

export const chatConversationSchema = z.object({
  id: z.uuid(),
  kind: z.enum(CHAT_KINDS),
  /** A channel's name; `null` for a direct message, which is named by the other person. */
  title: z.string().nullable(),
  counterpart: chatPersonSchema.nullable(),
  /** The caller cannot write here any more; the history stays readable. */
  readOnly: z.boolean(),
  lastSeq: z.number().int(),
  lastMessageAt: z.iso.datetime().nullable(),
  lastReadSeq: z.number().int(),
  unread: z.number().int(),
  unreadCapped: z.boolean(),
  /** Grows with every message, edit and deletion: ask for the messages changed since it. */
  lastChangeNo: z.number().int(),
  /** Empty for a direct message and for a company that was there from the start. */
  hidden: z.array(chatHiddenPeriodSchema),
});
export type ChatConversation = z.infer<typeof chatConversationSchema>;

export const listConversationsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(CHAT_LIST_MAX).default(CHAT_LIST_DEFAULT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListConversationsQuery = z.infer<typeof listConversationsQuerySchema>;

export const chatConversationListResponseSchema = z.object({
  items: z.array(chatConversationSchema),
  /** Send it back to read the next page; `null` on the last. */
  nextCursor: z.string().nullable(),
});
export type ChatConversationListResponse = z.infer<typeof chatConversationListResponseSchema>;

export const chatMessageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  seq: z.number().int(),
  changeNo: z.number().int(),
  senderUserId: z.uuid(),
  senderName: z.string(),
  clientMsgId: z.uuid(),
  /** `null` once deleted: the text stays sealed until retention ends. */
  body: z.string().nullable(),
  createdAt: z.iso.datetime(),
  clientCreatedAt: z.iso.datetime().nullable(),
  editedAt: z.iso.datetime().nullable(),
  deletedAt: z.iso.datetime().nullable(),
  rowVersion: z.number().int(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const listMessagesQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(CHAT_PAGE_MAX).default(CHAT_PAGE_DEFAULT),
    /** Older messages: those with a lower `seq`. */
    before: z.coerce.number().int().min(1).optional(),
    /** Synchronise: messages written, edited or deleted after this change number. */
    changedAfter: z.coerce.number().int().min(0).optional(),
  })
  .refine(
    ({ before, changedAfter }) => before === undefined || changedAfter === undefined,
    'Ask for older messages or for changes, not both.',
  );
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;

export const chatMessageListResponseSchema = z.object({
  items: z.array(chatMessageSchema),
  /** More of what was asked for remains. */
  more: z.boolean(),
});
export type ChatMessageListResponse = z.infer<typeof chatMessageListResponseSchema>;
