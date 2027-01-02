import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import { ASSISTANT_LIMITS } from './limits.js';

/** Asking the assistant about one project (design §3 and §6.2). */
export const bilingualSchema = z.object({ en: z.string(), ar: z.string() });

export const answerRecordSchema = z.object({
  recordType: z.string(),
  recordId: z.uuid(),
  ref: z.string(),
  title: z.string().optional(),
  /** The record's status code, as its own screen knows it. */
  status: z.string().optional(),
  facts: z.array(z.object({ label: bilingualSchema, value: z.string() })).optional(),
  /** The record's page in the app; absent while the record has no screen. */
  path: z.string().optional(),
});

export const ANSWER_NOTICES = [
  'read_only',
  'general_knowledge',
  'other_project',
  'not_available',
  'dont_know',
  'could_not_read',
  'withheld',
  'truncated',
] as const;

export const answerPartSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('records'), records: z.array(answerRecordSchema) }),
  z.object({ kind: z.literal('nothing_recorded'), text: bilingualSchema }),
  z.object({ kind: z.literal('notice'), code: z.enum(ANSWER_NOTICES), text: bilingualSchema }),
]);

export const TURN_UNAVAILABLE_REASONS = [
  'refusal',
  'timeout',
  'budget',
  'provider_error',
  'invalid_output',
] as const;

export const ASSISTANT_TURN_STATUSES = ['running', 'done', 'unavailable'] as const;

export const askAssistantRequestSchema = z.strictObject({
  /** Absent: the question starts a conversation. */
  conversationId: z.uuid().optional(),
  question: z.string().trim().min(1).max(ASSISTANT_LIMITS.questionLength),
});
export type AskAssistantRequest = z.infer<typeof askAssistantRequestSchema>;

const answerSchema = z.object({ parts: z.array(answerPartSchema), asOf: z.iso.datetime() });

export const assistantTurnSchema = z.object({
  turnId: z.uuid(),
  conversationId: z.uuid(),
  question: z.string(),
  askedAt: z.iso.datetime(),
  status: z.enum(ASSISTANT_TURN_STATUSES),
  /** Present when `done`: every line of it was written by the application. */
  answer: answerSchema.optional(),
  unavailableReason: z.enum(TURN_UNAVAILABLE_REASONS).optional(),
});
export type AssistantTurnResponse = z.infer<typeof assistantTurnSchema>;

export const assistantConversationSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  lastTurnAt: z.iso.datetime(),
  rowVersion: z.number().int(),
});
export type AssistantConversationSummary = z.infer<typeof assistantConversationSchema>;

export const assistantConversationListSchema = z.object({
  items: z.array(assistantConversationSchema),
});

export const assistantConversationDetailSchema = assistantConversationSchema.extend({
  turns: z.array(assistantTurnSchema),
});
export type AssistantConversationDetail = z.infer<typeof assistantConversationDetailSchema>;

export const renameAssistantConversationRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(ASSISTANT_LIMITS.conversationTitleCharacters),
});
export type RenameAssistantConversationRequest = z.infer<
  typeof renameAssistantConversationRequestSchema
>;

export const ASSISTANT_FEEDBACK_REASONS = [
  'missing_record',
  'wrong_record',
  'out_of_date',
  'not_understood',
  'other',
] as const;

export const assistantFeedbackRequestSchema = z.strictObject({
  verdict: z.enum(['useful', 'wrong']),
  reason: z.enum(ASSISTANT_FEEDBACK_REASONS).optional(),
});
export type AssistantFeedbackRequest = z.infer<typeof assistantFeedbackRequestSchema>;

export const assistantDeletionSchema = z.object({ deleted: z.number().int() });
export type AssistantDeletion = z.infer<typeof assistantDeletionSchema>;

export const ASSISTANT_AVAILABILITY = [
  'ok',
  'not_enabled',
  'statement_pending',
  'budget_exhausted',
  'no_model',
] as const;

export const assistantStatusSchema = z.object({
  available: z.boolean(),
  reason: z.enum(ASSISTANT_AVAILABILITY),
  /** How long a conversation is kept; 0 means nothing is kept. */
  retentionDays: z.number().int(),
});
export type AssistantStatusResponse = z.infer<typeof assistantStatusSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const getAssistantStatusRoute = defineRoute({
  operationId: 'getAssistantStatus',
  method: 'get',
  path: '/v1/projects/{projectId}/assistant/status',
  summary: 'Whether the assistant can be asked on this project',
  tags: ['assistant'],
  responses: { 200: { description: 'The state.', schema: assistantStatusSchema } },
});

export const askAssistantRoute = defineRoute({
  operationId: 'askAssistant',
  method: 'post',
  path: '/v1/projects/{projectId}/assistant/turns',
  summary: 'Ask the assistant a question about this project',
  tags: ['assistant'],
  idempotency: 'required',
  responses: {
    201: { description: 'The answer.', schema: assistantTurnSchema },
    409: problem('IDEMPOTENCY_KEY_REUSED: this key already asked another question.'),
    422: problem(
      'ASSISTANT_NOT_ENABLED, ASSISTANT_BUDGET_EXHAUSTED, ASSISTANT_TURN_IN_PROGRESS, ' +
        'ASSISTANT_ANSWER_NOT_KEPT or REFERENCE_INVALID.',
    ),
    429: problem('RATE_LIMITED: too many questions in the last hour.'),
  },
});

const conversationsPath = '/v1/projects/{projectId}/assistant/conversations';
const conversationPath = `${conversationsPath}/{conversationId}` as const;

export const listAssistantConversationsRoute = defineRoute({
  operationId: 'listAssistantConversations',
  method: 'get',
  path: conversationsPath,
  summary: 'The caller’s own conversations on this project',
  tags: ['assistant'],
  responses: {
    200: { description: 'Newest first.', schema: assistantConversationListSchema },
  },
});

export const getAssistantConversationRoute = defineRoute({
  operationId: 'getAssistantConversation',
  method: 'get',
  path: conversationPath,
  summary: 'One of the caller’s conversations, with its turns',
  tags: ['assistant'],
  responses: {
    200: { description: 'The conversation.', schema: assistantConversationDetailSchema },
  },
});

export const renameAssistantConversationRoute = defineRoute({
  operationId: 'renameAssistantConversation',
  method: 'patch',
  path: conversationPath,
  summary: 'Rename a conversation',
  tags: ['assistant'],
  responses: {
    200: { description: 'The conversation.', schema: assistantConversationSchema },
    409: problem('STALE_VERSION: changed since it was read.'),
  },
});

export const deleteAssistantConversationRoute = defineRoute({
  operationId: 'deleteAssistantConversation',
  method: 'delete',
  path: conversationPath,
  summary: 'Delete one conversation',
  tags: ['assistant'],
  responses: { 200: { description: 'Deleted.', schema: assistantDeletionSchema } },
});

export const deleteAssistantConversationsRoute = defineRoute({
  operationId: 'deleteAssistantConversations',
  method: 'delete',
  path: conversationsPath,
  summary: 'Delete every conversation of the caller on this project',
  tags: ['assistant'],
  responses: { 200: { description: 'Deleted.', schema: assistantDeletionSchema } },
});

export const giveAssistantFeedbackRoute = defineRoute({
  operationId: 'giveAssistantFeedback',
  method: 'put',
  path: '/v1/projects/{projectId}/assistant/turns/{turnId}/feedback',
  summary: 'Say whether an answer was useful or wrong',
  tags: ['assistant'],
  responses: { 200: { description: 'Noted.', schema: assistantFeedbackRequestSchema } },
});

export const ASSISTANT_CHAT_ROUTES = [
  getAssistantStatusRoute,
  askAssistantRoute,
  listAssistantConversationsRoute,
  getAssistantConversationRoute,
  renameAssistantConversationRoute,
  deleteAssistantConversationRoute,
  deleteAssistantConversationsRoute,
  giveAssistantFeedbackRoute,
] as const;
