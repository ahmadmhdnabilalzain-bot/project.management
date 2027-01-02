/** What a person types for a term, as the whole numbers the wire carries. Never through a float. */
import { TERM_DAYS_MAX } from '@pm/contracts';

const ARABIC_DIGIT_ZERO = 0x0660;

const western = (text: string): string =>
  text
    .replaceAll(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - ARABIC_DIGIT_ZERO))
    .replaceAll('٫', '.')
    .trim();

export function parseDays(text: string): number | null {
  const digits = western(text);
  if (!/^\d{1,4}$/.test(digits)) return null;
  const days = Number(digits);
  return days >= 1 && days <= TERM_DAYS_MAX ? days : null;
}

/** A percentage with up to two decimals, as basis points: `2.5` is 250. */
export function parseRate(text: string): number | null {
  const parts = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(western(text));
  if (parts === null) return null;
  const points = Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'));
  return points <= 10_000 ? points : null;
}

/** Basis points as the percentage a person reads: 250 is `2.5`. */
export function rateText(points: number): string {
  const fraction = String(points % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return `${String(Math.trunc(points / 100))}${fraction === '' ? '' : `.${fraction}`}`;
}
