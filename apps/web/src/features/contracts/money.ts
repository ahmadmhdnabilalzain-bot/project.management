/** Amounts are whole minor units on the wire. They are read and written here as digits, never as floats. */

/** How many decimals the currency has: 2 for dirhams, 3 for a Kuwaiti dinar. */
function decimalsOf(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

const ARABIC_DIGIT_ZERO = 0x0660;

/** Arabic digits and the Arabic decimal mark, as their Western forms. */
const western = (text: string): string =>
  text
    .replaceAll(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - ARABIC_DIGIT_ZERO))
    .replaceAll('٫', '.')
    .trim();

/**
 * The whole part: digits, or groups of exactly three after the first, with one same separator
 * throughout. A comma anywhere else may be a decimal comma, and dropping it would save a hundred
 * times the amount.
 */
const WHOLE = /^(?:\d+|[1-9]\d{0,2}(?:([,٬\s])\d{3})(?:\1\d{3})*)$/;

/** The amount in minor units, or `null` when the text is not an amount this currency can hold. */
export function parseAmount(text: string, currency: string): number | null {
  const decimals = decimalsOf(currency);
  const [whole = '', fraction = '', ...rest] = western(text).split('.');
  if (rest.length > 0 || !WHOLE.test(whole) || !/^\d*$/.test(fraction)) return null;
  if (fraction.length > decimals) return null;
  const minor = Number(`${whole.replaceAll(/\D/g, '')}${fraction.padEnd(decimals, '0')}`);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** The amount as digits with a decimal point, such as `84000000.00`. */
export function amountText(minor: number, currency: string): `${number}` {
  const decimals = decimalsOf(currency);
  // Padded without the sign, which would otherwise end up between the zeros and the digits.
  const digits = String(Math.abs(minor)).padStart(decimals + 1, '0');
  const point = digits.length - decimals;
  const fraction = decimals === 0 ? '' : `.${digits.slice(point)}`;
  const sign = minor < 0 ? '-' : '';
  return `${sign}${digits.slice(0, point)}${fraction}` as `${number}`;
}

export function formatAmount(minor: number, currency: string, locale: string): string {
  // `format` reads a string of digits exactly, so no amount passes through a float.
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(
    amountText(minor, currency),
  );
}
