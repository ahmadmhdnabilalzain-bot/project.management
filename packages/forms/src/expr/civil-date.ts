/**
 * Civil dates (design §2.4.2, §3.3): `YYYY-MM-DD` with no time zone and no clock. The
 * arithmetic is the proleptic Gregorian days-from-civil algorithm, so no `Date` object is
 * used and the result cannot depend on the host's time zone.
 */
const CIVIL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** 0001-01-01 and 9999-12-31, as days since 1970-01-01. */
export const MIN_EPOCH_DAY = -719_162;
export const MAX_EPOCH_DAY = 2_932_896;

/** Days since 1970-01-01 for a valid civil date, or `undefined` for anything else. */
export function parseCivilDate(text: string): number | undefined {
  const match = CIVIL_DATE.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1) return undefined;
  const epochDay = daysFromCivil(year, month, day);
  // A round trip rejects month 13, day 31 in a 30-day month and 29 February in a common year.
  return formatCivilDate(epochDay) === text ? epochDay : undefined;
}

export function isCivilDate(text: string): boolean {
  return parseCivilDate(text) !== undefined;
}

/** `epochDay` must be within `MIN_EPOCH_DAY` and `MAX_EPOCH_DAY`. */
export function formatCivilDate(epochDay: number): string {
  const shifted = epochDay + 719_468;
  const era = Math.floor(shifted / 146_097);
  const dayOfEra = shifted - era * 146_097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1_460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365,
  );
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthIndex = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthIndex + 2) / 5) + 1;
  const month = monthIndex < 10 ? monthIndex + 3 : monthIndex - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146_097 + dayOfEra - 719_468;
}
