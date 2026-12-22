/** Why a record type has no such dimension. */
export interface NoDimension {
  readonly none: string;
}

export interface RecordDimensions {
  readonly discipline?: NoDimension;
  readonly location?: NoDimension;
}

/**
 * Record types that have no discipline or no location by nature, so a role's A3 or A4 limit cannot
 * apply to them. Every other type, and a record that names no type, is refused when the value is
 * missing. A module names the type in its server code, never from a request or a stored row.
 */
export const RECORD_DIMENSIONS = {
  weather_observation: {
    discipline: { none: 'Weather is observed for the site, not for a trade.' },
    location: { none: 'Weather is observed for the whole site.' },
  },
} as const satisfies Readonly<Record<string, RecordDimensions>>;

export type RecordType = keyof typeof RECORD_DIMENSIONS;

/**
 * True when the limit cannot apply: the type declares no such dimension and the record carries no
 * value. A value that is present, even an empty one, is still checked against the limit.
 */
export function hasNoDimension(
  recordType: RecordType | undefined,
  dimension: keyof RecordDimensions,
  value: string | undefined,
): boolean {
  if (value !== undefined || recordType === undefined) return false;
  if (!Object.hasOwn(RECORD_DIMENSIONS, recordType)) return false;
  const declared: RecordDimensions = RECORD_DIMENSIONS[recordType];
  return declared[dimension] !== undefined;
}
