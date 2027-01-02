/** The steps of a decision after its draft: what each is given and answers (design §3.2). */
import { z } from 'zod';
import { defineRoute } from '../route-contract.js';
import { changed, forbidden, hidden, ITEM, lang, problem, tags, text } from './route-parts.js';
import { decisionDetailSchema } from './routes.js';
import { DECISION_DUE_REASONS } from './values.js';

const detail = (description: string) => ({ description, schema: decisionDetailSchema });

export const answerDecisionRequestSchema = z.strictObject({
  /** For a choice: the option taken. */
  selectedOptionId: z.uuid().optional(),
  /** For a question: the answer. For a choice: an optional note. */
  note: text().optional(),
  noteLang: lang.optional(),
});
export type AnswerDecisionRequest = z.infer<typeof answerDecisionRequestSchema>;

export const returnDecisionRequestSchema = z.strictObject({ comment: text() });
export type ReturnDecisionRequest = z.infer<typeof returnDecisionRequestSchema>;

export const withdrawDecisionRequestSchema = z.strictObject({ reason: text() });
export type WithdrawDecisionRequest = z.infer<typeof withdrawDecisionRequestSchema>;

export const askDecisionQuestionRequestSchema = z.strictObject({
  question: text(),
  lang: lang.optional(),
});
export type AskDecisionQuestionRequest = z.infer<typeof askDecisionQuestionRequestSchema>;

export const replyDecisionQuestionRequestSchema = z.strictObject({
  reply: text(),
  lang: lang.optional(),
});
export type ReplyDecisionQuestionRequest = z.infer<typeof replyDecisionQuestionRequestSchema>;

export const supersedeDecisionRequestSchema = z.strictObject({
  dueDate: z.iso.date(),
  dueReasonCode: z.enum(DECISION_DUE_REASONS),
});
export type SupersedeDecisionRequest = z.infer<typeof supersedeDecisionRequestSchema>;

const lifecycleStep = (operationId: string, verb: string, status: 200 | 201, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${ITEM}/${verb}`,
    summary: `${summary} Needs \`Idempotency-Key\`.`,
    tags,
    responses: {
      [status]: detail('The decision'),
      400: problem('Invalid request or missing key'),
      403: forbidden,
      404: hidden,
      409: changed,
      422: problem('The decision does not allow this step now'),
      428: problem('`If-Match` is missing'),
    },
  });

export const submitDecisionRoute = lifecycleStep(
  'submitClientDecision',
  'submit',
  200,
  'Send a draft, or a returned decision again, to the owner. Needs `If-Match`.',
);
export const answerDecisionRoute = lifecycleStep(
  'answerClientDecision',
  'answer',
  200,
  'Choose an option, or answer. The company asked does this. Needs `If-Match`.',
);
export const returnDecisionRoute = lifecycleStep(
  'returnClientDecision',
  'return',
  200,
  'Ask for different options, with the reason. Needs `If-Match`.',
);
export const askDecisionQuestionRoute = lifecycleStep(
  'askClientDecisionQuestion',
  'question',
  200,
  'Ask one question before deciding. The company asked does this. Needs `If-Match`.',
);
export const replyDecisionQuestionRoute = lifecycleStep(
  'replyClientDecisionQuestion',
  'reply',
  200,
  'Reply to the question of the company asked. Needs `If-Match`.',
);
export const withdrawDecisionRoute = lifecycleStep(
  'withdrawClientDecision',
  'withdraw',
  200,
  'Take a request back, with the reason. Needs `If-Match`.',
);
export const supersedeDecisionRoute = lifecycleStep(
  'supersedeClientDecision',
  'supersede',
  201,
  'Start a new draft that replaces a decided one.',
);
