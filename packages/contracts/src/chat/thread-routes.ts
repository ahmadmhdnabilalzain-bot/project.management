import { defineRoute } from '../route-contract.js';
import { BASE, COMMON, problem, TAGS } from './route-parts.js';
import {
  chatThreadListResponseSchema,
  chatThreadMessageListResponseSchema,
  chatThreadMessageSchema,
  chatThreadSchema,
} from './threads.js';

const RECORD = `${BASE}/records/{recordType}/{recordId}/threads`;

export const listChatThreadsRoute = defineRoute({
  operationId: 'listChatThreads',
  method: 'get',
  path: RECORD,
  summary: "A record's shared thread and the caller's company's own",
  tags: TAGS,
  responses: { 200: { description: 'Threads', schema: chatThreadListResponseSchema }, ...COMMON },
});

export const listChatThreadMessagesRoute = defineRoute({
  operationId: 'listChatThreadMessages',
  method: 'get',
  path: `${RECORD}/{scope}/messages`,
  summary: 'Messages of a thread',
  tags: TAGS,
  responses: {
    200: { description: 'Messages in order', schema: chatThreadMessageListResponseSchema },
    ...COMMON,
  },
});

export const postChatThreadMessageRoute = defineRoute({
  operationId: 'postChatThreadMessage',
  method: 'post',
  path: `${RECORD}/{scope}/messages`,
  summary: 'Writes in a thread (needs an Idempotency-Key)',
  tags: TAGS,
  responses: {
    201: { description: 'The message', schema: chatThreadMessageSchema },
    409: problem('The same key is still being handled'),
    422: problem('The key was used for something else'),
    429: problem('Too many messages'),
    503: problem('The message cannot be sealed now'),
    ...COMMON,
  },
});

export const markChatThreadReadRoute = defineRoute({
  operationId: 'markChatThreadRead',
  method: 'post',
  path: `${RECORD}/{scope}/read`,
  summary: 'Records how far the caller has read a thread',
  tags: TAGS,
  responses: { 200: { description: 'The thread', schema: chatThreadSchema }, ...COMMON },
});
