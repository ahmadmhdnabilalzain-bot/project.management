/** ISO 216 sizes in millimetres, longer side first. */
const ISO = [
  ['A0', 1189, 841],
  ['A1', 841, 594],
  ['A2', 594, 420],
  ['A3', 420, 297],
  ['A4', 297, 210],
] as const;
/** What rounding from points and a producer's own rounding may add up to. */
const TOLERANCE_MM = 3;

export interface Paper {
  readonly name: (typeof ISO)[number][0];
  readonly landscape: boolean;
}

/** The ISO paper of a `841x594` sheet, if it is one. */
export function paperOf(sheetMm: string | null): Paper | undefined {
  const [width = 0, height = 0] = (sheetMm ?? '').split('x').map(Number);
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const found = ISO.find(
    ([, a, b]) => Math.abs(long - a) <= TOLERANCE_MM && Math.abs(short - b) <= TOLERANCE_MM,
  );
  return found === undefined ? undefined : { name: found[0], landscape: width > height };
}
