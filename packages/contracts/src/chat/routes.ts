import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  chatConversationListResponseSchema,
  chatConversationSchema,
  chatMemberListResponseSchema,
  chatMessageListResponseSchema,
  chatMessageSchema,
  chatRecipientsResponseSchema,
} from './messages.js';

const TAGS = ['chat'];
const BASE = '/v1/projects/{projectId}/chat';

const problem = (description: string) => ({
  description,
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});

const COMMON = {
  400: problem('The request does not match the contract'),
  401: problem('No signed-in person'),
  403: problem('Not allowed'),
  404: problem('Not found, or not yours to see'),
} as const;

export const listChatRecipientsRoute = defineRoute({
  operationId: 'listChatRecipients',
  method: 'get',
  path: `${BASE}/recipients`,
  summary: 'The people the caller may start a conversation with',
  tags: TAGS,
  responses: { 200: { description: 'People', schema: chatRecipientsResponseSchema }, ...COMMON },
});

export const listChatConversationsRoute = defineRoute({
  operationId: 'listChatConversations',
  method: 'get',
  path: `${BASE}/conversations`,
  summary: "The caller's conversations, the newest first",
  tags: TAGS,
  responses: {
    200: { description: 'Conversations', schema: chatConversationListResponseSchema },
    ...COMMON,
  },
});

export const getChatConversationRoute = defineRoute({
  operationId: 'getChatConversation',
  method: 'get',
  path: `${BASE}/conversations/{conversationId}`,
  summary: 'One conversation of the caller, by its id',
  tags: TAGS,
  responses: {
    200: { description: 'The conversation', schema: chatConversationSchema },
    ...COMMON,
  },
});

export const openDirectMessageRoute = defineRoute({
  operationId: 'openDirectMessage',
  method: 'post',
  path: `${BASE}/dms`,
  summary: 'Opens the direct message with a person, making it if there is none',
  tags: TAGS,
  responses: {
    200: { description: 'The conversation there already was', schema: chatConversationSchema },
    201: { description: 'A new conversation', schema: chatConversationSchema },
    422: problem('No such person to write to'),
    429: problem('Too many new conversations'),
    ...COMMON,
  },
});

export const listChatMessagesRoute = defineRoute({
  operationId: 'listChatMessages',
  method: 'get',
  path: `${BASE}/conversations/{conversationId}/messages`,
  summary: 'Messages of a conversation',
  tags: TAGS,
  responses: {
    200: { description: 'Messages in order', schema: chatMessageListResponseSchema },
    ...COMMON,
  },
});

export const postChatMessageRoute = defineRoute({
  operationId: 'postChatMessage',
  method: 'post',
  path: `${BASE}/conversations/{conversationId}/messages`,
  summary: 'Writes a message (needs an Idempotency-Key)',
  tags: TAGS,
  responses: {
    201: { description: 'The message', schema: chatMessageSchema },
    409: problem('The same key is still being handled'),
    422: problem('The conversation is read only, or the key was used for something else'),
    429: problem('Too many messages'),
    503: problem('The message cannot be sealed now'),
    ...COMMON,
  },
});

export const editChatMessageRoute = defineRoute({
  operationId: 'editChatMessage',
  method: 'patch',
  path: `${BASE}/messages/{messageId}`,
  summary: "Changes one's own message, within the edit window (needs If-Match)",
  tags: TAGS,
  responses: {
    200: { description: 'The message', schema: chatMessageSchema },
    409: problem('The message changed, or the window closed'),
    422: problem('The conversation is read only'),
    428: problem('If-Match is required'),
    429: problem('Too many edits'),
    ...COMMON,
  },
});

export const deleteChatMessageRoute = defineRoute({
  operationId: 'deleteChatMessage',
  method: 'delete',
  path: `${BASE}/messages/{messageId}`,
  summary: "Removes one's own message, within the edit window (needs If-Match)",
  tags: TAGS,
  responses: {
    200: { description: 'What is left of the message', schema: chatMessageSchema },
    409: problem('The message changed, or the window closed'),
    428: problem('If-Match is required'),
    ...COMMON,
  },
});

export const markChatReadRoute = defineRoute({
  operationId: 'markChatRead',
  method: 'put',
  path: `${BASE}/conversations/{conversationId}/read`,
  summary: 'Records how far the caller has read',
  tags: TAGS,
  responses: {
    200: { description: 'The conversation', schema: chatConversationSchema },
    ...COMMON,
  },
});

export const createChatChannelRoute = defineRoute({
  operationId: 'createChatChannel',
  method: 'post',
  path: `${BASE}/channels`,
  summary: 'Opens a project channel; the caller becomes its administrator',
  tags: TAGS,
  responses: {
    201: { description: 'The channel', schema: chatConversationSchema },
    422: problem('No such person to write to'),
    429: problem('Too many new conversations'),
    ...COMMON,
  },
});

export const listChatMembersRoute = defineRoute({
  operationId: 'listChatMembers',
  method: 'get',
  path: `${BASE}/conversations/{conversationId}/members`,
  summary: 'Who is in a conversation',
  tags: TAGS,
  responses: {
    200: { description: 'Members in order of name', schema: chatMemberListResponseSchema },
    ...COMMON,
  },
});

export const putChatChannelMemberRoute = defineRoute({
  operationId: 'putChatChannelMember',
  method: 'put',
  path: `${BASE}/channels/{conversationId}/members/{userId}`,
  summary: "Adds a person to a channel, or sets their role (the channel's administrator)",
  tags: TAGS,
  responses: {
    200: { description: 'The members now', schema: chatMemberListResponseSchema },
    409: problem('The channel would be left without an administrator, or changed meanwhile'),
    422: problem('No such person to add'),
    ...COMMON,
  },
});

export const removeChatChannelMemberRoute = defineRoute({
  operationId: 'removeChatChannelMember',
  method: 'delete',
  path: `${BASE}/channels/{conversationId}/members/{userId}`,
  summary: "Leaves a channel, or takes a person out of it (the channel's administrator)",
  tags: TAGS,
  responses: {
    204: { description: 'The person is not in the channel', schema: z.never() },
    409: problem('The last administrator names another first'),
    ...COMMON,
  },
});

export const CHAT_ROUTES = [
  createChatChannelRoute,
  listChatMembersRoute,
  putChatChannelMemberRoute,
  removeChatChannelMemberRoute,
  listChatRecipientsRoute,
  listChatConversationsRoute,
  getChatConversationRoute,
  openDirectMessageRoute,
  listChatMessagesRoute,
  postChatMessageRoute,
  editChatMessageRoute,
  deleteChatMessageRoute,
  markChatReadRoute,
] as const;
