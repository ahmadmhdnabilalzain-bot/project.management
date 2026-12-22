import type { z } from 'zod';
import { MONEY_GUARD_MAX_LENGTH, scanForMoney, TOO_LONG_RULE } from './scan.js';

/** The stable problem code of the guard (docs/api/conventions.md section 6.3). */
export const MONEY_IN_TEXT = 'MONEY_IN_TEXT' as const;

/**
 * Marker the refinement puts on its Zod issue so the API's validation pipe can turn it into
 * `422 MONEY_IN_TEXT` with `params.field` (and not a generic `400 VALIDATION_FAILED`).
 */
export const MONEY_GUARD_ISSUE_MARKER = 'moneyGuard' as const;

export const MONEY_IN_TEXT_MESSAGE =
  'This text appears to contain an amount or a price. Put the amount on a contract record and tick "has cost". If AED means a defibrillator, write "defibrillator".';

export const TEXT_TOO_LONG_MESSAGE = 'This text is too long. Please shorten it.';

/**
 * Applies the money guard to a free-text string field of a WSH, GRT or TND record:
 *
 * ```ts
 * title: moneyFreeText(z.string().trim().min(1).max(200)),
 * ```
 *
 * The issue carries the rule id (never the text) so logs and tests can name the row that fired.
 * CON fields are exempt, so a CON contract never wraps its fields in this helper.
 *
 * The schema must declare `.max()` within `MONEY_GUARD_MAX_LENGTH`: a longer value is refused by
 * that bound and is never scanned. A schema without one fails when the contract is loaded.
 */
export function moneyFreeText<S extends z.ZodString>(schema: S): S {
  const limit = schema.maxLength;
  if (limit === null || limit > MONEY_GUARD_MAX_LENGTH) {
    throw new TypeError(
      `moneyFreeText needs a schema with max() of at most ${String(MONEY_GUARD_MAX_LENGTH)}.`,
    );
  }
  return schema.superRefine((value, context) => {
    if (value.length > limit) {
      return; // Already refused by the schema's own maximum.
    }
    const result = scanForMoney(value);
    if (!result.clean && result.match.ruleId === TOO_LONG_RULE) {
      // Within the schema's maximum, but over it once compatibility characters are unfolded.
      // No marker: the writer is told the text is too long, not that it holds an amount.
      context.addIssue({ code: 'custom', message: TEXT_TOO_LONG_MESSAGE });
    } else if (!result.clean) {
      context.addIssue({
        code: 'custom',
        message: MONEY_IN_TEXT_MESSAGE,
        params: { [MONEY_GUARD_ISSUE_MARKER]: result.match.ruleId },
      });
    }
  });
}

/** True for a Zod issue raised by `moneyFreeText`. */
export function isMoneyGuardIssue(issue: z.core.$ZodIssue): boolean {
  return (
    issue.code === 'custom' &&
    typeof issue.params === 'object' &&
    MONEY_GUARD_ISSUE_MARKER in issue.params
  );
}

/** The guard row id a `moneyFreeText` issue carries, or undefined for any other issue. */
export function moneyGuardRuleOf(issue: z.core.$ZodIssue): string | undefined {
  if (!isMoneyGuardIssue(issue) || issue.code !== 'custom') {
    return undefined;
  }
  const rule: unknown = issue.params?.[MONEY_GUARD_ISSUE_MARKER];
  return typeof rule === 'string' ? rule : undefined;
}
