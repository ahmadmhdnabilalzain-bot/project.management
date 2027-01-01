import type { SubmittalFileRole } from '@pm/contracts';

/** The files a review stamp goes on: the drawing, or else the data sheet of a material. */
export function reviewedDrawings<T extends { readonly role: string }>(
  files: readonly T[],
): readonly T[] {
  const of = (role: SubmittalFileRole) => files.filter((file) => file.role === role);
  const drawings = of('primary');
  return drawings.length > 0 ? drawings : of('datasheet');
}
