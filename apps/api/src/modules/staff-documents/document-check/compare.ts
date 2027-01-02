/**
 * What the text of a document's file says against what was entered (design section 3.6). Code
 * compares, on this server: nothing of a personal document is sent anywhere. A field is looked
 * for, not extracted, so a layout never seen before cannot make up a value.
 */
export interface EnteredFields {
  /** The whole number, where it is kept in the clear. */
  readonly number?: string | null | undefined;
  /** The last characters of a sealed number, as its mask keeps them. */
  readonly numberEnding?: string | null | undefined;
  /** `yyyy-mm-dd`. */
  readonly issueDate?: string | null | undefined;
  readonly expiryDate?: string | null | undefined;
}

export type CheckedField = 'number' | 'issue_date' | 'expiry_date';

export type Comparison =
  /** Too little was read to say anything: never a pass. */
  { readonly read: false } | { readonly read: true; readonly differs: readonly CheckedField[] };

/** Fewer letters and digits than this is a blank or broken page. */
const LEAST_CHARACTERS = 12;

const MONTHS = [
  ['jan', 'يناير'],
  ['feb', 'فبراير'],
  ['mar', 'مارس'],
  ['apr', 'أبريل', 'ابريل'],
  ['may', 'مايو'],
  ['jun', 'يونيو'],
  ['jul', 'يوليو'],
  ['aug', 'أغسطس', 'اغسطس'],
  ['sep', 'سبتمبر'],
  ['oct', 'أكتوبر', 'اكتوبر'],
  ['nov', 'نوفمبر'],
  ['dec', 'ديسمبر'],
];

/** Arabic-Indic and Persian digits as ASCII; presentation forms as letters. */
const folded = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16))
    // Marks of direction, which a PDF puts between the parts of a date.
    .replace(/\p{Cf}/gu, '');

const isoDate = (year: string, month: number, day: string): string =>
  `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;

function monthNumber(name: string): number | undefined {
  const lower = name.toLowerCase();
  const index = MONTHS.findIndex(([english = '', ...arabic]) =>
    arabic.includes(lower) ? true : lower.startsWith(english),
  );
  return index === -1 ? undefined : index + 1;
}

/** Every date written in the text. Numbers are read day first, as in the UAE. */
function datesIn(text: string): ReadonlySet<string> {
  const found = new Set<string>();
  const add = (year = '', month: number | undefined, day = '') => {
    if (month !== undefined) found.add(isoDate(year, month, day));
  };
  for (const [, day, month, year] of text.matchAll(
    /(?<!\d)(\d{1,2}) ?[-/.] ?(\d{1,2}) ?[-/.] ?(\d{4})(?!\d)/g,
  )) {
    add(year, Number(month), day);
  }
  for (const [, year, month, day] of text.matchAll(
    /(?<!\d)(\d{4}) ?[-/.] ?(\d{1,2}) ?[-/.] ?(\d{1,2})(?!\d)/g,
  )) {
    add(year, Number(month), day);
  }
  for (const [, day, name = '', year] of text.matchAll(
    /(?<!\d)(\d{1,2})[ -]?(\p{L}{3,9})[ ,-]{0,2}(\d{4})(?!\d)/gu,
  )) {
    add(year, monthNumber(name), day);
  }
  return found;
}

/** Fewer characters than this would be found by chance. */
const LEAST_ENDING = 4;

const significant = (value: string): string[] =>
  Array.from(folded(value).toUpperCase()).filter((c) => /[\p{L}\p{N}]/u.test(c));

/**
 * Whether the text shows these characters, however they are spaced or punctuated: as a whole
 * number, or as the end of one.
 */
function shows(text: string, characters: readonly string[], whole: boolean): boolean {
  if (characters.length === 0) return true;
  // Letters and digits only, so nothing here needs escaping.
  const spaced = characters.join('[ \\-/.]{0,3}');
  const start = whole ? '(?<![\\p{L}\\p{N}])' : '';
  return new RegExp(`${start}${spaced}(?![\\p{L}\\p{N}])`, 'u').test(text.toUpperCase());
}

export function compareDocument(entered: EnteredFields, fileText: string): Comparison {
  const text = folded(fileText);
  if ((text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < LEAST_CHARACTERS) return { read: false };
  const dates = datesIn(text);
  const differs: CheckedField[] = [];
  const ending = significant(entered.numberEnding ?? '');
  // A number that was not entered has no characters, and is not looked for.
  const wholeMissing = !shows(text, significant(entered.number ?? ''), true);
  const endingMissing = ending.length >= LEAST_ENDING && !shows(text, ending, false);
  const numberMissing = wholeMissing || endingMissing;
  if (numberMissing) differs.push('number');
  if (entered.issueDate && !dates.has(entered.issueDate)) differs.push('issue_date');
  if (entered.expiryDate && !dates.has(entered.expiryDate)) differs.push('expiry_date');
  return { read: true, differs };
}
