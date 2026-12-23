/** Numbers, dates and clause references of a text, read by code so that no model compares them. */

export type Bound = 'min' | 'max';

export interface Quantity {
  readonly value: number;
  /** `null`: the text gives no unit with the number. */
  readonly unit: string | null;
  readonly bound: Bound | null;
}

export const latinDigits = (text: string): string =>
  text
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 0xf))
    .replace(/(?<=\d)٫(?=\d)/g, '.')
    .replace(/(?<=\d)٬(?=\d)/g, ',')
    .replaceAll('٪', '%');

/** Each unit: how it is written, its dimension and its size in the dimension's base unit. */
const UNITS: readonly (readonly [string, string, string, number])[] = [
  ['mm', 'mm\\b|millimetres?|مم', 'length', 0.001],
  ['cm', 'cm\\b|centimetres?|سم', 'length', 0.01],
  ['km/h', 'km/h', 'speed', 1],
  ['km', 'km\\b|kilometres?|كم', 'length', 1000],
  ['m/s', 'm/s', 'flow speed', 1],
  ['m²', 'm²|m2\\b|sqm\\b|square metres?|م²', 'area', 1],
  ['m³', 'm³|m3\\b|cubic metres?|م³', 'volume', 1],
  ['m', 'm\\b|metres?|meters?|متر|أمتار|م(?![\\p{L}])', 'length', 1],
  ['%', '%|per ?cent|بالمئة|في المائة', 'ratio', 1],
  ['working days', 'working days?|business days?|أيام عمل', 'working days', 1],
  ['days', 'days?\\b|يوما?|أيام', 'days', 1],
  ['weeks', 'weeks?\\b|أسابيع|أسبوع', 'days', 7],
  ['months', 'months?\\b|أشهر|شهرا?', 'months', 1],
  ['years', 'years?\\b|سنوات|سنة|عاما?|أعوام', 'months', 12],
  ['hours', 'hours?\\b|h\\b|ساعات|ساعة', 'duration', 60],
  ['minutes', 'minutes?\\b|min\\b|دقيقة|دقائق', 'duration', 1],
  ['seconds', 'seconds?\\b|s\\b', 'duration', 1 / 60],
  ['AED', 'AED\\b|Dhs?\\b|dirhams?|درهم', 'money', 1],
  ['tonnes', 'tonnes?\\b|طن', 'mass', 1000],
  ['kg', 'kg\\b|كجم', 'mass', 1],
  ['kV', 'kV\\b', 'voltage', 1],
  ['kWh', 'kWh\\b', 'energy', 1],
  ['kW', 'kW\\b', 'power', 1],
  ['MW', 'MW\\b', 'power', 1000],
  ['kN', 'kN\\b', 'force', 1],
  ['bar', 'bar\\b', 'pressure', 1],
  ['psi', 'psi\\b', 'pressure', 0.0689476],
  ['°C', '°C', 'temperature', 1],
  ['dB', 'dBA\\b|dB\\(A\\)|dB\\b', 'sound', 1],
  ['gpm', 'gpm\\b', 'flow', 1],
  ['litres', 'litres?\\b|L\\b', 'litres', 1],
  ['A', 'A\\b', 'current', 1],
  ['V', 'V\\b', 'voltage', 0.001],
  ['Ω', 'Ω', 'resistance', 1],
  ['px/m', 'px/m', 'pixel density', 1],
  ['mm²', 'mm²', 'area', 0.000001],
];
/** Longer spellings first, so that `m²` is not read as `m`. */
const ORDERED = [...UNITS].sort(([a], [b]) => b.length - a.length);
const UNIT = ORDERED.map(([, written]) => `(?:${written})`).join('|');
const unitNamed = (written: string): string | null =>
  ORDERED.find(([, pattern]) => new RegExp(`^(?:${pattern})$`, 'u').test(written))?.[0] ?? null;
const group = (match: RegExpMatchArray, at: number): string => match[at] ?? '';

const NUMBER = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
const QUANTITY = new RegExp(
  `(?<![\\p{L}\\d.,])(AED |Dhs? )?(${NUMBER})(?![\\d])(?:[\\s\\u00a0*]*(${UNIT}))?`,
  'gu',
);
const BETWEEN_RANGE = /^[\s*]*(?:–|—|-|to|or|\/|and|×|x|إلى|و)[\s*]*$/;
const MINIMUM =
  /(?:at least|≥|not less than|no less than|minimum(?: of)?|min\.?|لا يقل عن)[\s*]*$/i;
const MAXIMUM =
  /(?:up to|≤|at most|not more than|no more than|not exceed(?:ing)?|maximum(?: of)?|max\.?|لا يزيد (?:عن|على))[\s*]*$/i;

const MONTHS = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';
const DATE = new RegExp(
  `\\b(\\d{4})-(\\d{2})-(\\d{2})\\b|\\b(?:(\\d{1,2}) )?(${MONTHS})[a-z]* ((?:19|20)\\d{2})\\b`,
  'g',
);
const CLAUSE =
  /(?:\b(articles?|arts?|clauses?|sections?|tables?|chapters?|ch|laws?|resolutions?|decrees?|decisions?|circulars?|orders?)\b\.?|§)\s*(?:No\.?\s*)?\(?([A-Z]?\d[\d.-]*(?:\/\d+)?|[A-Z]\.\d+)\)?/gi;
const IDS = /(?<![\w-])[A-Z]{2,4}(?:-[A-Z0-9]+)*-\d+[a-z]?(?![\w-])/g;
/** "Law 4 of 1983": the year names a law, it measures nothing. */
const YEAR_OF = /\bof (?:19|20)\d{2}\b/g;

export function datesIn(text: string): string[] {
  return [...latinDigits(text).matchAll(DATE)].map((match) => {
    if (match[1]) return `${match[1]}-${group(match, 2)}-${group(match, 3)}`;
    const month = String(MONTHS.split('|').indexOf(group(match, 5)) + 1).padStart(2, '0');
    return `${group(match, 6)}-${month}${match[4] ? `-${match[4].padStart(2, '0')}` : ''}`;
  });
}

const CLAUSE_WORD: Readonly<Record<string, string>> = {
  article: 'art',
  arts: 'art',
  ch: 'chapter',
};

export function clausesIn(text: string): string[] {
  return [...latinDigits(text).matchAll(CLAUSE)].map((match) => {
    const word = (match[1] ?? '§').toLowerCase();
    const singular = CLAUSE_WORD[word] ?? word.replace(/s$/, '');
    return `${CLAUSE_WORD[singular] ?? singular} ${group(match, 2).toLowerCase().replace(/[.-]$/, '')}`;
  });
}

const blank = (text: string, pattern: RegExp): string =>
  text.replace(pattern, (found) => '¤'.repeat(found.length));

export function quantitiesIn(text: string): Quantity[] {
  const plain = [IDS, DATE, CLAUSE, YEAR_OF].reduce(blank, latinDigits(text));
  const found = [...plain.matchAll(QUANTITY)].map((match) => {
    const start = match.index;
    const before = plain.slice(Math.max(0, start - 25), start);
    const time = /^:(\d{2})/.exec(plain.slice(start + match[0].length));
    return {
      value: Number(group(match, 2).replaceAll(',', '')),
      unit: match[1] ? 'AED' : match[3] ? unitNamed(match[3]) : time ? 'h:m' : null,
      bound: MINIMUM.test(before)
        ? ('min' as const)
        : MAXIMUM.test(before)
          ? ('max' as const)
          : null,
      start,
      end: start + match[0].length,
    };
  });
  // The minutes of a time of day belong to the hour before them.
  const kept = found.filter(({ start }) => plain[start - 1] !== ':');
  // In "3.0 to 4.0 m" and "AED 50,000–2,000,000" the unit is written once for both ends.
  [...kept.entries()].reverse().forEach(([at, b]) => {
    const a = kept[at - 1];
    if (!a || !BETWEEN_RANGE.test(plain.slice(a.end, b.start))) return;
    if (a.unit === null && b.unit !== 'AED') a.unit = b.unit;
    if (b.unit === null && a.unit === 'AED') b.unit = 'AED';
  });
  return kept.map(({ value, unit, bound }) => ({ value, unit, bound }));
}

const baseOf = (value: number, unit: string | null) => {
  const known = UNITS.find(([name]) => name === unit);
  return known && { dimension: known[2], base: Math.round(value * known[3] * 1e9) / 1e9 };
};

/** Whether a measured value meets a limit of the reference. */
export function compareWithLimit(
  measured: { readonly value: number; readonly unit: string },
  limit: Quantity,
): 'meets' | 'does_not_meet' | 'cannot_compare' {
  const [a, b] = [baseOf(measured.value, measured.unit), baseOf(limit.value, limit.unit)];
  if (!limit.bound || !a || b?.dimension !== a.dimension) return 'cannot_compare';
  const within = limit.bound === 'min' ? a.base >= b.base : a.base <= b.base;
  return within ? 'meets' : 'does_not_meet';
}
