/**
 * The platform money guard (docs/api/conventions.md section 7.8, leader ruling R7): free text of
 * a WSH, GRT or TND record must not carry a price. The engine and its table live here so the
 * API refines request bodies with it and the web can warn before submit. Modules never write
 * their own check or their own problem code.
 */
export { BARE_FIGURE_RULE } from './bare-figure.js';
export { GUARD_TABLE, type GuardRow, type TokenScript } from './guard-table.js';
export { MAGNITUDES, type MagnitudeRow } from './magnitudes.js';
export { normaliseForMoneyScan, type NormalisedText } from './normalize.js';
export {
  createMoneyScanner,
  isMoneyFree,
  MONEY_GUARD_MAX_LENGTH,
  scanForMoney,
  type MoneyMatch,
  type MoneyScanner,
  type MoneyScanResult,
} from './scan.js';
export {
  isMoneyGuardIssue,
  MONEY_GUARD_ISSUE_MARKER,
  MONEY_IN_TEXT,
  MONEY_IN_TEXT_MESSAGE,
  moneyFreeText,
  moneyGuardRuleOf,
} from './zod.js';
