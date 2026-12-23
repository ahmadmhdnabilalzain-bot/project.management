/** The shape of each field's value. A text that does not have it is not a value of the field. */
import { clean, labelForm, latinDigits } from './normalize.js';
import type { Field } from './types.js';

export const VALUE_MAX_LENGTH = 200;

export interface Value {
  readonly value: string;
  readonly isoDate?: string;
  readonly isAmbiguous?: boolean;
}

/** Letters and digits in one or a few parts, and at least one digit. No sentence. */
const NUMBER = /^(?=.*\d)[\p{L}\d]+(?:\s?[-_/.]\s?[\p{L}\d]+)*$/u;
const REVISION = /^(?:[A-Z]{1,2}|[A-Z]?\d{1,3}|[A-Z]\d{1,2}[A-Z]?|[\u0621-\u064A])$/;
const RATIO = /1\s?:\s?\d{1,5}/;
const NO_SCALE = new Set(
  ['nts', 'n t s', 'not to scale', 'as shown', 'as indicated', 'بدون مقياس', 'كما هو موضح'].map(
    labelForm,
  ),
);

const MONTHS: readonly (readonly string[])[] = [
  ['jan', 'january', 'يناير'],
  ['feb', 'february', 'فبراير'],
  ['mar', 'march', 'مارس'],
  ['apr', 'april', 'ابريل', 'أبريل'],
  ['may', 'مايو'],
  ['jun', 'june', 'يونيو'],
  ['jul', 'july', 'يوليو'],
  ['aug', 'august', 'اغسطس', 'أغسطس'],
  ['sep', 'sept', 'september', 'سبتمبر'],
  ['oct', 'october', 'اكتوبر', 'أكتوبر'],
  ['nov', 'november', 'نوفمبر'],
  ['dec', 'december', 'ديسمبر'],
];
const monthOf = (word: string): number =>
  MONTHS.findIndex((names) => names.includes(word.toLowerCase())) + 1;

function iso(year: number, month: number, day: number): string | undefined {
  const full = year < 100 ? 2000 + year : year;
  const date = new Date(Date.UTC(full, month - 1, day));
  const isReal =
    full >= 1950 && full <= 2100 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return isReal ? date.toISOString().slice(0, 10) : undefined;
}

/** A real date, day first as written in the UAE; `isAmbiguous` when it also reads month first. */
function date(text: string): Value | undefined {
  const written = clean(text);
  const digits = latinDigits(written);
  let found: string | undefined;
  let isAmbiguous = false;
  const named = /^(\d{1,2})[\s.\-/]*([\p{L}]{3,9})[\s.\-/,]*(\d{2}|\d{4})$/u.exec(digits);
  const yearFirst = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(digits);
  const numbers = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{2}|\d{4})$/.exec(digits);
  if (named) {
    const [, day, month = '', year] = named;
    found = iso(Number(year), monthOf(month), Number(day));
  } else if (yearFirst) {
    const [, year, month, day] = yearFirst;
    found = iso(Number(year), Number(month), Number(day));
  } else if (numbers) {
    const [, first, , second, year] = numbers;
    const [a, b] = [Number(first), Number(second)];
    const dayFirst = iso(Number(year), b, a);
    const monthFirst = iso(Number(year), a, b);
    found = dayFirst ?? monthFirst;
    isAmbiguous = a !== b && dayFirst !== undefined && monthFirst !== undefined;
  }
  return found === undefined ? undefined : { value: written, isoDate: found, isAmbiguous };
}

const READERS: Readonly<Record<Field, (text: string) => Value | undefined>> = {
  number: (text) => {
    const value = latinDigits(clean(text));
    return value.length >= 3 &&
      value.length <= 60 &&
      NUMBER.test(value) &&
      date(value) === undefined &&
      !RATIO.test(value)
      ? { value }
      : undefined;
  },
  title: (text) => {
    const value = clean(text);
    return /\p{L}{2}/u.test(value) && value.length <= VALUE_MAX_LENGTH ? { value } : undefined;
  },
  revision: (text) => {
    const value = latinDigits(clean(text));
    return REVISION.test(value) ? { value } : undefined;
  },
  scale: (text) => {
    const value = latinDigits(clean(text));
    if (value.length > 60) return undefined;
    if (NO_SCALE.has(labelForm(value))) return { value };
    // Ratios with nothing but separators between them: a sheet with views at several scales.
    const rest = value.replace(new RegExp(RATIO, 'g'), '').replace(/[\s,;/&|@()A-Z0-4]+/g, '');
    return RATIO.test(value) && rest === '' ? { value } : undefined;
  },
  date,
};

export function valueOf(field: Field, text: string): Value | undefined {
  return text.length > VALUE_MAX_LENGTH ? undefined : READERS[field](text);
}
