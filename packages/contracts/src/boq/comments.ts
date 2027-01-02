/**
 * The comments of a bill's review and the answers to them (U-46). A comment the consultant may read
 * carries no amount; a comment on a price is read by the employer and the contractor only.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { BOQ_COMMENT_MAX, BOQ_COMMENT_STATUSES } from './values.js';

/** Controls other than a tab and a line break: the database holds no NUL, and none is seen. */
// eslint-disable-next-line no-control-regex -- the rule is what this pattern is for.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const words = z
  .string()
  .trim()
  .min(1)
  .max(BOQ_COMMENT_MAX)
  .refine((value) => !CONTROL.test(value), 'must not contain control characters');
const withoutAmounts = moneyFreeText(words);

/** `itemId` is an item of the revision under review; null for the revision as a whole. */
const about = { itemId: z.uuid().nullable() };

export const raiseBoqCommentSchema = z.discriminatedUnion('onPrice', [
  z.strictObject({ ...about, onPrice: z.literal(false), body: withoutAmounts }),
  z.strictObject({ ...about, onPrice: z.literal(true), body: words }),
]);
export type RaiseBoqComment = z.infer<typeof raiseBoqCommentSchema>;

/** Checked against the kind of the comment by the server: only a price comment may hold amounts. */
export const answerBoqCommentSchema = z.strictObject({ answer: words });
export type AnswerBoqComment = z.infer<typeof answerBoqCommentSchema>;
export const boqAnswerWithoutAmountsSchema = z.strictObject({ answer: withoutAmounts });

export const decideBoqAnswerSchema = z.strictObject({ accepted: z.boolean() });
export type DecideBoqAnswer = z.infer<typeof decideBoqAnswerSchema>;

export const BOQ_COMMENT_ACTIONS = ['answer', 'decide'] as const;
export type BoqCommentAction = (typeof BOQ_COMMENT_ACTIONS)[number];

export const boqCommentSchema = z.strictObject({
  id: z.uuid(),
  onPrice: z.boolean(),
  /** The revision it was raised on. */
  revisionNo: z.int().min(1),
  /** The item in the latest revision the caller reads, if it is still there. */
  itemId: z.uuid().nullable(),
  itemNo: z.string().nullable(),
  body: z.string(),
  status: z.enum(BOQ_COMMENT_STATUSES),
  answer: z.string().nullable(),
  actions: z.array(z.enum(BOQ_COMMENT_ACTIONS)),
  /** For `If-Match` on the next change of this comment. */
  rowVersion: z.int().min(1),
});
export type BoqComment = z.infer<typeof boqCommentSchema>;

export const boqCommentListSchema = z.strictObject({ comments: z.array(boqCommentSchema) });
export type BoqCommentList = z.infer<typeof boqCommentListSchema>;
