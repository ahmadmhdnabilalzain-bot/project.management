/** How a project marks the revisions of a sheet (design 02 §2.3). */
import type { RevisionScheme } from '@pm/contracts';

const SHAPES: Readonly<Record<RevisionScheme, RegExp>> = {
  numeric: /^\d{1,3}$/,
  alphabetic: /^[A-Z]{1,2}$/,
  preliminary_contract: /^[PC]\d{1,3}$/,
};

const tidy = (marking: string) => marking.trim().toUpperCase();

export const inScheme = (scheme: RevisionScheme, marking: string): boolean =>
  SHAPES[scheme].test(tidy(marking));

const padded = (value: number, width: number) => String(value).padStart(width, '0');

function afterLetters(letters: string): string {
  if (letters === '') return 'A';
  const last = letters.charCodeAt(letters.length - 1);
  const head = letters.slice(0, -1);
  return last === 'Z'.charCodeAt(0)
    ? `${afterLetters(head)}A`
    : head + String.fromCharCode(last + 1);
}

/**
 * The markings that may follow one. A preliminary sheet may also become the first contract sheet.
 * Empty when the marking is not of the scheme: there is then nothing to expect.
 */
export function nextMarkings(scheme: RevisionScheme, marking: string): readonly string[] {
  const now = tidy(marking);
  if (!SHAPES[scheme].test(now)) return [];
  if (scheme === 'numeric') return [padded(Number(now) + 1, now.length)];
  if (scheme === 'alphabetic') return [afterLetters(now)];
  const [letter = '', digits = ''] = [now.slice(0, 1), now.slice(1)];
  const next = `${letter}${padded(Number(digits) + 1, digits.length)}`;
  return letter === 'P' ? [next, `C${padded(1, digits.length)}`] : [next];
}
