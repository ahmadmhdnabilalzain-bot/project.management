/** The spellings of the common units of a bill, and what a drawing can measure in them. */

export type UnitDimension = 'length' | 'area' | 'volume' | 'count';

const SPELLINGS: readonly (readonly [string, UnitDimension, readonly string[]])[] = [
  ['m', 'length', ['m', 'lm', 'rm', 'mtr', 'م', 'م.ط']],
  ['m²', 'area', ['m2', 'm²', 'sqm', 'sq.m', 'م2', 'م٢', 'م²']],
  ['m³', 'volume', ['m3', 'm³', 'cum', 'cu.m', 'م3', 'م٣', 'م³']],
  ['nr', 'count', ['nr', 'no', 'no.', 'nos', 'nos.', 'ea', 'each', 'pc', 'pcs', 'عدد']],
];

export function normaliseUnit(unit: string): string {
  const typed = unit.trim();
  const found = SPELLINGS.find(([, , spellings]) => spellings.includes(typed.toLowerCase()));
  return found === undefined ? typed : found[0];
}

export function unitDimension(unit: string): UnitDimension | undefined {
  const canonical = normaliseUnit(unit);
  return SPELLINGS.find(([name]) => name === canonical)?.[1];
}
