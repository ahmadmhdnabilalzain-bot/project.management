/**
 * What a model says is untrusted. A candidate becomes a hint only if it answers a check of this
 * run, rests on clauses this run supplied for it, names no code or clause in its own words and
 * holds no amount of money. The rest is dropped and counted, never repaired.
 */
import { HINT_CATEGORIES, HINT_CONFIDENCES } from '@pm/contracts';
import { z } from 'zod';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { HintCheck } from '../review/hint-review.port.js';
import { namesACode } from './code-mentions.js';

export const HINT_LIMIT = 25;

/** One line of plain text: no control characters, markup or links. */
const plainLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Cf}<>]*$/u)
    .refine((text) => !/https?:|www\./iu.test(text));

const candidateSchema = z.strictObject({
  checkId: z.string(),
  category: z.enum(HINT_CATEGORIES),
  message: plainLine(280),
  sheetRef: plainLine(40).nullable(),
  confidence: z.enum(HINT_CONFIDENCES),
  clauseIds: z.array(z.string()).min(1),
});

declare const validated: unique symbol;
/** Only `validateHints` makes one, and the repository stores nothing else. */
export type ValidatedHint = z.infer<typeof candidateSchema> & {
  readonly clauses: HintCheck['clauses'];
  readonly [validated]: true;
};

export interface Validation {
  readonly hints: readonly ValidatedHint[];
  readonly dropped: number;
}

function holdsMoney(
  guard: Pick<MoneyGuard, 'check'>,
  ...texts: readonly (string | null)[]
): boolean {
  try {
    for (const text of texts) {
      if (text !== null) guard.check('message', text);
    }
    return false;
  } catch {
    return true;
  }
}

export function validateHints(
  candidates: readonly unknown[],
  checks: readonly HintCheck[],
  guard: Pick<MoneyGuard, 'check'>,
): Validation {
  const byId = new Map(checks.map((check) => [check.id, check]));
  const codeIds = checks.flatMap((check) => check.clauses.map((clause) => clause.codeId));
  const hints: ValidatedHint[] = [];
  for (const candidate of candidates) {
    const parsed = candidateSchema.safeParse(candidate);
    if (!parsed.success || hints.length >= HINT_LIMIT) continue;
    const check = byId.get(parsed.data.checkId);
    const clauseIds = new Set(parsed.data.clauseIds);
    const clauses = check?.clauses.filter((clause) => clauseIds.has(clause.clauseId)) ?? [];
    // Every clause named must be one this run supplied for this check.
    if (clauses.length !== clauseIds.size) continue;
    const { message, sheetRef } = parsed.data;
    // The reference shown is filled from the corpus, so the words can never name a different one.
    if ([message, sheetRef].some((text) => text !== null && namesACode(text, codeIds))) continue;
    if (holdsMoney(guard, message, sheetRef)) continue;
    hints.push({ ...parsed.data, clauses } as unknown as ValidatedHint);
  }
  return { hints, dropped: candidates.length - hints.length };
}
