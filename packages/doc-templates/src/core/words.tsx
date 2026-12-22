/**
 * A person's own words inside a sheet of one language. They read in the sheet's direction
 * unless the other script clearly dominates them; every run in the other script is isolated,
 * so that it cannot reorder the words around it.
 */
import type { ReactElement, ReactNode } from 'react';
import type { DocumentLocale } from './types.js';

type Direction = 'ltr' | 'rtl';

/** Letters of the other script, for each letter of the sheet's own, before a text turns. */
const DOMINANCE = 2;

const LETTERS: Readonly<Record<Direction, RegExp>> = {
  ltr: /\p{Script=Latin}/gu,
  rtl: /(?=\p{L})\p{Script=Arabic}/gu,
};

/** A run of one script, with the digits and the joining marks inside it. */
const RUNS: Readonly<Record<Direction, RegExp>> = {
  ltr: /([\p{Script=Latin}\p{Nd}]+(?:(?:[-./_]| +)[\p{Script=Latin}\p{Nd}]+)*)/gu,
  rtl: /(\p{Script=Arabic}+(?: +\p{Script=Arabic}+)*)/gu,
};

const count = (text: string, direction: Direction): number =>
  text.match(LETTERS[direction])?.length ?? 0;

export function directionOf(text: string, locale: DocumentLocale): Direction {
  const own: Direction = locale === 'ar' ? 'rtl' : 'ltr';
  const other: Direction = own === 'ltr' ? 'rtl' : 'ltr';
  return count(text, other) > DOMINANCE * count(text, own) ? other : own;
}

/** The text with each run of the script that runs against `direction` in its own isolate. */
function isolateForeign(text: string, direction: Direction): ReactNode[] {
  const foreign: Direction = direction === 'ltr' ? 'rtl' : 'ltr';
  // `split` with one capture group puts the runs at the odd places.
  return text
    .split(RUNS[foreign])
    .map((part, i) => (i % 2 === 1 && count(part, foreign) > 0 ? <bdi key={i}>{part}</bdi> : part));
}

export function Words({
  locale,
  children,
}: {
  locale: DocumentLocale;
  children: string;
}): ReactElement {
  const direction = directionOf(children, locale);
  return <bdi dir={direction}>{isolateForeign(children, direction)}</bdi>;
}
