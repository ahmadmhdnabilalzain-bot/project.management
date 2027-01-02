import type { Language } from './resources';

/**
 * Digit system used for numbers and dates (Unicode `nu` extension).
 *
 * PRODUCT DEFAULT: Latin digits (0-9) in BOTH languages. UAE business documents,
 * drawings and contracts mix Arabic text with Latin digits, so Arabic-Indic
 * digits are opt-in. Revisit with the owner before changing the default.
 */
export type DigitSystem = 'latn' | 'arab';
export const DEFAULT_DIGIT_SYSTEM: DigitSystem = 'latn';

/** Site time. All user-facing dates are shown in UAE time, never the viewer's machine zone. */
export const DEFAULT_TIME_ZONE = 'Asia/Dubai';

/** BCP 47 tag with an explicit numbering system, e.g. `ar-AE-u-nu-latn`. */
export function localeTag(language: Language, digits: DigitSystem): string {
  return `${language}-AE-u-nu-${digits}`;
}

export interface Formatters {
  readonly locale: string;
  number(value: number, options?: Intl.NumberFormatOptions): string;
  date(value: Date | number): string;
  dateTime(value: Date | number): string;
  /** A date and its time to the minute, where seconds would only be noise. */
  dateMinute(value: Date | number): string;
  /** A country by its name, from the two-letter code that is stored. */
  country(code: string): string;
  /** Hours and minutes. */
  time(value: Date | number): string;
  /** Chosen parts of a date, such as the weekday or the month and year. */
  dateParts(value: Date | number, parts: Intl.DateTimeFormatOptions): string;
}

export interface FormatterOptions {
  readonly language: Language;
  readonly digits?: DigitSystem;
  readonly timeZone?: string;
}

/** A date never breaks inside a sentence; a date and its time may part at the comma. */
const whole = (text: string) => text.replace(/(?<![,،])[ \u202f]/g, '\u00a0');

/** Locale-aware formatting. All formatting goes through here, never `toLocaleString` ad hoc. */
export function createFormatters({
  language,
  digits = DEFAULT_DIGIT_SYSTEM,
  timeZone = DEFAULT_TIME_ZONE,
}: FormatterOptions): Formatters {
  const locale = localeTag(language, digits);
  // Arabic spells the month out: the medium style prints digits only, which is easy to misread.
  const dateStyle: Intl.DateTimeFormatOptions =
    language === 'ar'
      ? { day: 'numeric', month: 'long', year: 'numeric' }
      : { dateStyle: 'medium' };
  // A date style cannot be mixed with single time fields, so Arabic names each of them.
  const dateTimeStyle: Intl.DateTimeFormatOptions =
    language === 'ar'
      ? { ...dateStyle, hour: 'numeric', minute: '2-digit', second: '2-digit' }
      : { dateStyle: 'medium', timeStyle: 'medium' };
  const dateMinuteStyle: Intl.DateTimeFormatOptions =
    language === 'ar'
      ? { ...dateStyle, hour: 'numeric', minute: '2-digit' }
      : { dateStyle: 'medium', timeStyle: 'short' };
  return {
    locale,
    number: (value, options) => new Intl.NumberFormat(locale, options).format(value),
    date: (value) =>
      whole(new Intl.DateTimeFormat(locale, { ...dateStyle, timeZone }).format(value)),
    dateTime: (value) =>
      whole(new Intl.DateTimeFormat(locale, { ...dateTimeStyle, timeZone }).format(value)),
    dateMinute: (value) =>
      whole(new Intl.DateTimeFormat(locale, { ...dateMinuteStyle, timeZone }).format(value)),
    country: (code) => new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code,
    time: (value) =>
      whole(new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone }).format(value)),
    dateParts: (value, parts) =>
      whole(new Intl.DateTimeFormat(locale, { ...parts, timeZone }).format(value)),
  };
}
