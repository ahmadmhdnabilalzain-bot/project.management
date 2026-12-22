import { MONEY_GUARD_MAX_LENGTH, type MoneyScanResult, scanForMoney } from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import { RequestValidationError } from '../errors/request-validation.error.js';
import { MoneyInTextError } from './money-in-text.error.js';

/** A free-text value as a module holds it: absent, null and empty text hold no amount. */
export type FreeText = string | null | undefined;

/**
 * The one platform money guard (leader ruling R7, conventions section 7.8). Modules call it on
 * every free-text field of a WSH, GRT or TND record BEFORE any state change, and never write their
 * own check or their own problem code. CON fields are exempt, so a CON route does not call it.
 *
 * Request bodies parsed through `moneyFreeText` in `@pm/contracts` are already covered by the
 * validation pipe. Call the guard directly for text that does not arrive as a request field
 * (model-generated hint messages, text edited before an adopt, engine comments).
 *
 * The scan itself is pure and lives in `@pm/contracts` so the web can warn before submit. A
 * refusal logs the field and the rule row, never the text.
 */
export class MoneyGuard {
  constructor(private readonly logger: Pick<PinoLogger, 'warn'>) {}

  /** The typed result, with no side effect: which row fired and where in the original text. */
  scan(text: string): MoneyScanResult {
    return scanForMoney(text);
  }

  /**
   * Throws `MoneyInTextError` (422) when `text` carries an amount; `params.field` names `field`.
   * A text above the guard's maximum length is refused unscanned with 400 `VALIDATION_FAILED`.
   */
  check(field: string, text: FreeText): void {
    if (text === null || text === undefined || text === '') {
      return;
    }
    if (text.length > MONEY_GUARD_MAX_LENGTH) {
      throw new RequestValidationError([
        { path: field, message: `At most ${String(MONEY_GUARD_MAX_LENGTH)} characters.` },
      ]);
    }
    const result = scanForMoney(text);
    if (!result.clean) {
      this.logger.warn({ field, ruleId: result.match.ruleId }, 'Money guard refused free text');
      throw new MoneyInTextError(field, result.match.ruleId);
    }
  }

  /** Checks several fields in the order given and refuses on the first that carries an amount. */
  checkAll(fields: Readonly<Record<string, FreeText>>): void {
    for (const [field, text] of Object.entries(fields)) {
      this.check(field, text);
    }
  }
}
