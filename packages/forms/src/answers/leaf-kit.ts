import { z } from 'zod';
import { ANSWER_CODES, type AnswerCode } from './codes.js';

/** Turns a wire answer into its canonical form, or records the code of what is wrong. */
export type Leaf = z.ZodType;

/** Reports `code` from inside a transform and stops it. */
export function refuse(ctx: z.RefinementCtx, code: AnswerCode): never {
  ctx.addIssue({ code: 'custom', message: code, params: { answerCode: code } });
  return z.NEVER;
}

export const isRepeated = (items: readonly string[]): boolean =>
  new Set(items).size !== items.length;

/** Lower case is the canonical form (RFC 9562): one id must never pass as two. */
export const uuid = z.uuid().transform((id) => id.toLowerCase());

/** An ordered list of distinct ids, at most `max`. */
export function idList(max: number) {
  const list = z.array(uuid).meta({ maxItems: max });
  return list.transform((ids, ctx) => {
    if (isRepeated(ids)) return refuse(ctx, ANSWER_CODES.invalid);
    return ids.length > max ? refuse(ctx, ANSWER_CODES.attachmentCount) : ids;
  });
}
