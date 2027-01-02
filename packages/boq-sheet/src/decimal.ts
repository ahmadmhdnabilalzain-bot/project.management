/**
 * Exact arithmetic for quantities and money. A quantity is a `bigint` scaled by its number of
 * decimals, money is whole minor units. No value here is ever a floating number.
 */

export const QUANTITY_SCALE = 4;
export const MONEY_SCALE = 2;
export const MAX_MINOR = 9_000_000_000_000_000n;
/** `numeric(18,4)`: 14 digits before the point. */
const MAX_WHOLE_DIGITS = 14;

const PLAIN = /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d*))?$/;

/** Arabic-Indic digits and separators read as their ASCII forms. */
export function asciiDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replaceAll('٫', '.')
    .replaceAll('٬', ',');
}

/** The number as a `bigint` of `scale` decimals, or `undefined` when it is not exactly that. */
export function parseDecimal(text: string, scale: number): bigint | undefined {
  const match = PLAIN.exec(asciiDigits(text.trim()));
  if (match === null) return undefined;
  const whole = (match[1] ?? '').replaceAll(',', '');
  const fraction = match[2] ?? '';
  if (whole.length > MAX_WHOLE_DIGITS || /[1-9]/.test(fraction.slice(scale))) return undefined;
  return BigInt(whole + fraction.slice(0, scale).padEnd(scale, '0'));
}

export function formatDecimal(value: bigint, scale: number): string {
  const digits = value.toString().padStart(scale + 1, '0');
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, '');
  const whole = digits.slice(0, digits.length - scale);
  return fraction === '' ? whole : `${whole}.${fraction}`;
}

/** Quantity (4 decimals) times rate (fils), rounded half up to one minor unit. */
export function amountMinor(quantity: bigint, rateMinor: bigint): bigint {
  const unit = 10n ** BigInt(QUANTITY_SCALE);
  const amount = (quantity * rateMinor + unit / 2n) / unit;
  if (amount > MAX_MINOR) throw new RangeError('The amount is past the largest the product holds.');
  return amount;
}
