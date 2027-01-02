import { BUDGET_AMOUNT_MAX } from '@pm/contracts';
import { formatAmount, parseAmount } from '../contracts/money';

/** The amount a budget field holds, or `null` when it is not one the budget takes. */
export function readAmount(text: string, currency: string): number | null {
  const minor = parseAmount(text, currency);
  return minor === null || minor > BUDGET_AMOUNT_MAX ? null : minor;
}

/** An amount that may be below nothing, such as what is left to complete. */
export function formatSigned(minor: number, currency: string, locale: string): string {
  const amount = formatAmount(Math.abs(minor), currency, locale);
  // The sign stays with its number in Arabic text.
  return minor < 0 ? `\u2066-\u2069${amount}` : amount;
}
