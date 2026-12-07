import { type PipeTransform } from '@nestjs/common';
import { isMoneyGuardIssue, moneyGuardRuleOf } from '@pm/contracts';
import type { ZodType, z } from 'zod';
import { RequestValidationError } from '../errors/request-validation.error.js';
import { MoneyInTextError } from '../money-guard/money-in-text.error.js';

/**
 * Parses (not just validates) a request part against a contract schema.
 * Handlers then receive the typed, trimmed value, never raw input.
 *
 * A body that is well-formed except for an amount in a `moneyFreeText` field is a business-rule
 * failure, `422 MONEY_IN_TEXT` naming the first such field. Any other issue wins and gives the
 * usual `400 VALIDATION_FAILED`, so a client fixes the shape first.
 *
 * Usage: `@Body(new ZodValidationPipe(createProjectSchema)) body: CreateProject`.
 */
export class ZodValidationPipe<S extends ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const issues = result.error.issues;
      const first = issues[0];
      if (first !== undefined && issues.every((issue) => isMoneyGuardIssue(issue))) {
        throw new MoneyInTextError(
          first.path.map(String).join('.'),
          moneyGuardRuleOf(first) ?? 'unknown',
        );
      }
      throw RequestValidationError.fromZod(result.error);
    }
    return result.data;
  }
}
