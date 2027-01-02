/** The largest import writes 5,000 rows; one statement for all of them can pass its time limit. */
export const SET_SIZE = 500;

/** The items in order, at most `SET_SIZE` together: one statement for each set. */
export function inSets<T>(items: readonly T[]): T[][] {
  const count = Math.ceil(items.length / SET_SIZE);
  return Array.from({ length: count }, (_, at) => items.slice(at * SET_SIZE, (at + 1) * SET_SIZE));
}
