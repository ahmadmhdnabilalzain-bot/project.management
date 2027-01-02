/** Which statement of a term holds on a day: the latest one effective by then. */
export interface Dated {
  readonly key: string;
  readonly effectiveFrom: string;
  readonly createdAt: Date;
}

const later = (a: Dated, b: Dated): boolean =>
  a.effectiveFrom === b.effectiveFrom
    ? a.createdAt > b.createdAt
    : a.effectiveFrom > b.effectiveFrom;

/** The row in force on `on` for each key; a correction of the same date wins by being newer. */
export function termsInForce<T extends Dated>(
  rows: readonly T[],
  on: string,
): ReadonlyMap<string, T> {
  const inForce = new Map<string, T>();
  for (const row of rows) {
    if (row.effectiveFrom > on) continue;
    const held = inForce.get(row.key);
    if (held === undefined || later(row, held)) inForce.set(row.key, row);
  }
  return inForce;
}
