import type { DocumentDigits, DocumentLocale } from './types.js';

const LOCALE_TAGS: Record<DocumentLocale, string> = { en: 'en-AE', ar: 'ar-AE' };

/** The digit set is always explicit: "Arabic" alone does not decide it (ADR-0017 D2). */
const tag = (locale: DocumentLocale, digits: DocumentDigits): string =>
  `${LOCALE_TAGS[locale]}-u-ca-gregory-nu-${digits}`;

export interface Formatters {
  integer(value: number): string;
  /** A `YYYY-MM-DD` calendar date. No time zone shift: the date is the date. */
  date(isoDate: string): string;
  /** The month in full, for a date the reader has to act by. */
  longDate(isoDate: string): string;
  /** Money from integer minor units. Exact: the value never passes through a float. */
  money(minorUnits: bigint, currency: string): string;
}

export function createFormatters(locale: DocumentLocale, digits: DocumentDigits): Formatters {
  const localeTag = tag(locale, digits);
  const integers = new Intl.NumberFormat(localeTag, { maximumFractionDigits: 0 });
  const dates = new Intl.DateTimeFormat(localeTag, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const longDates = new Intl.DateTimeFormat(localeTag, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return {
    integer: (value) => integers.format(value),
    date: (isoDate) => dates.format(new Date(`${isoDate}T00:00:00Z`)),
    longDate: (isoDate) => longDates.format(new Date(`${isoDate}T00:00:00Z`)),
    money: (minorUnits, currency) => {
      const format = new Intl.NumberFormat(localeTag, { style: 'currency', currency });
      const exponent = format.resolvedOptions().maximumFractionDigits ?? 2;
      const sign = minorUnits < 0n ? '-' : '';
      const absolute = (minorUnits < 0n ? -minorUnits : minorUnits)
        .toString()
        .padStart(exponent + 1, '0');
      const whole = absolute.slice(0, absolute.length - exponent);
      const fraction = absolute.slice(absolute.length - exponent);
      const decimal = `${sign}${whole}${exponent > 0 ? `.${fraction}` : ''}`;
      // Intl formats a decimal string exactly; a number would round above 2^53.
      return format.format(decimal as Intl.StringNumericLiteral);
    },
  };
}
