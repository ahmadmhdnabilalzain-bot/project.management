import type { BidContent } from './bid.contract.js';

export interface BillLine {
  readonly id: string;
  /** Up to four decimals, as text. */
  readonly quantity: string;
  readonly isProvisional: boolean;
}

export interface BidCriterion {
  readonly id: string;
  readonly isPassFail: boolean;
}

const QUANTITY_DECIMALS = 4;
const QUANTITY_SCALE = 10n ** BigInt(QUANTITY_DECIMALS);

const passFailIds = (criteria: readonly BidCriterion[]) =>
  new Set(criteria.filter((criterion) => criterion.isPassFail).map((criterion) => criterion.id));

/** The paths of what names no line of the bill and no pass-or-fail criterion of this tender. */
export function unknownReferences(
  content: BidContent,
  bill: readonly BillLine[],
  criteria: readonly BidCriterion[],
): string[] {
  const lines = new Set(bill.map((line) => line.id));
  const asked = passFailIds(criteria);
  return [
    ...content.commercial.lines.flatMap((line, index) =>
      lines.has(line.itemId) ? [] : [`commercial.lines.${String(index)}.itemId`],
    ),
    ...content.technical.passFail.flatMap((answer, index) =>
      asked.has(answer.criterionId) ? [] : [`technical.passFail.${String(index)}.criterionId`],
    ),
  ];
}

/**
 * What a submission still lacks: a price or a reason for each line that is not provisional, and an
 * answer to each pass-or-fail criterion. A path names the line or criterion by its id.
 */
export function missingForSubmit(
  content: BidContent,
  bill: readonly BillLine[],
  criteria: readonly BidCriterion[],
): string[] {
  const priced = new Set(content.commercial.lines.map((line) => line.itemId));
  const answered = new Set(content.technical.passFail.map((answer) => answer.criterionId));
  return [
    ...bill
      .filter((line) => !line.isProvisional && !priced.has(line.id))
      .map((line) => `commercial.lines.${line.id}`),
    ...[...passFailIds(criteria)]
      .filter((id) => !answered.has(id))
      .map((id) => `technical.passFail.${id}`),
  ];
}

/** A quantity in ten-thousandths, exactly. */
function scaled(quantity: string): bigint {
  const [whole = '0', fraction = ''] = quantity.split('.');
  return BigInt(whole) * QUANTITY_SCALE + BigInt(fraction.padEnd(QUANTITY_DECIMALS, '0'));
}

/** Quantity times rate, rounded half up to a fils. The one place a line is rounded. */
export function lineAmountMinor(quantity: string, unitRateMinor: string): bigint {
  const amount = scaled(quantity) * BigInt(unitRateMinor);
  return (amount + QUANTITY_SCALE / 2n) / QUANTITY_SCALE;
}

/** The sum of quantity times rate, each line rounded half up to a fils. */
export function totalMinor(content: BidContent, bill: readonly BillLine[]): string {
  const quantities = new Map(bill.map((line) => [line.id, line.quantity]));
  return content.commercial.lines
    .reduce((total, line) => {
      if (line.unitRateMinor === undefined) return total;
      return total + lineAmountMinor(quantities.get(line.itemId) ?? '0', line.unitRateMinor);
    }, 0n)
    .toString();
}
