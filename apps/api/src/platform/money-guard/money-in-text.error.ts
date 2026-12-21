import { MONEY_IN_TEXT_MESSAGE, PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

/**
 * A free-text field of a WSH, GRT or TND record carries an amount or a price (422
 * `MONEY_IN_TEXT`, conventions section 7.8). The client learns the field name and nothing else:
 * the text, the matched span and the rule row stay out of the response, because the text is the
 * very thing that must not travel to a party that cannot see prices. The row id goes to the log.
 */
export class MoneyInTextError extends DomainError {
  /** The guard row that fired, for the log only. Never sent to the client. */
  readonly ruleId: string;

  constructor(field: string, ruleId: string) {
    super(PROBLEM_CODES.moneyInText, 422, MONEY_IN_TEXT_MESSAGE, { clientParams: { field } });
    this.ruleId = ruleId;
  }
}
