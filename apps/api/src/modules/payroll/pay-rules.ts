/**
 * The statutory figures of a month, read from the released labour pack (ADR-0006). A production
 * installation refuses a pack a professional has not checked: it then pays nobody, on purpose.
 */
import { PAYROLL_PROBLEM_CODES } from '@pm/contracts';
import { type PayRules, payRulesFrom } from '@pm/payroll';
import { type RuleRegistry, UnverifiedPackError } from '@pm/rules';
import { DomainError } from '../../platform/errors/domain-error.js';

/** The rule registry of payroll. Its own token: other modules hold their own. */
export const PAY_RULE_REGISTRY = Symbol('PAY_RULE_REGISTRY');

/** The figures in force on the last day of the month that is paid. */
export function payRulesAt(registry: RuleRegistry, lastDay: string): PayRules {
  try {
    return payRulesFrom((key) =>
      registry.resolve(key, { jurisdiction: { level: 'federal' }, at: lastDay }),
    );
  } catch (error) {
    if (!(error instanceof UnverifiedPackError)) throw error;
    throw new DomainError(
      PAYROLL_PROBLEM_CODES.payRulesUnverified,
      422,
      'The labour rules are not yet verified, so no pay can be worked out here.',
      { cause: error },
    );
  }
}
