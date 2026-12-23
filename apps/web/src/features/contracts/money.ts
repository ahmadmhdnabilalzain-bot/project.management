/** Amounts are whole minor units on the wire. They are read and written here as digits, never as floats. */

/** How many decimals the currency has: 2 for dirhams, 3 for a Kuwaiti dinar. */
function decimalsOf(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

const ARABIC_DIGIT_ZERO = 0x0660;

/** What a person may type: Arabic digits and separators, spaces and grouping commas. */
const plain = (text: string): string =>
  text
    .replaceAll(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - ARABIC_DIGIT_ZERO))
    .replaceAll('٫', '.')
    .replaceAll(/[\s,٬]/g, '');

/** The amount in minor units, or `null` when the text is not an amount this currency can hold. */
export function parseAmount(text: string, currency: string): number | null {
  const decimals = decimalsOf(currency);
  const match = /^(\d+)(?:\.(\d*))?$/.exec(plain(text));
  if (!match) return null;
  const [, whole = '', fraction = ''] = match;
  if (fraction.length > decimals) return null;
  const minor = Number(`${whole}${fraction.padEnd(decimals, '0')}`);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** The amount as digits with a decimal point, such as `84000000.00`. */
export function amountText(minor: number, currency: string): `${number}` {
  const decimals = decimalsOf(currency);
  const digits = String(minor).padStart(decimals + 1, '0');
  const point = digits.length - decimals;
  const fraction = decimals === 0 ? '' : `.${digits.slice(point)}`;
  return `${digits.slice(0, point)}${fraction}` as `${number}`;
}

export function formatAmount(minor: number, currency: string, locale: string): string {
  // `format` reads a string of digits exactly, so no amount passes through a float.
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(
    amountText(minor, currency),
  );
}
