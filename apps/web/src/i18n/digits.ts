/**
 * Numbers as people type them. An Arabic keyboard writes Arabic-Indic digits (or the Persian
 * forms) and the Arabic decimal mark; `Number` reads none of them.
 */
const OTHER_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

/** Arabic digits and the Arabic decimal mark, as their Western forms, without outer spaces. */
export const westernDigits = (text: string): string =>
  text
    // Both blocks start on a multiple of 16, so the low four bits are the value.
    .replaceAll(OTHER_DIGITS, (digit) => String(digit.charCodeAt(0) & 0xf))
    .replaceAll('\u066B', '.')
    .trim();

/** The quantity typed, or `NaN`: an empty field is not a count of zero. */
export function quantityOf(typed: string): number {
  const text = westernDigits(typed);
  return text === '' ? Number.NaN : Number(text);
}
