// The types of read-ifc.mjs, for its test. The parser is typed by what the test replaces.
export class TooLarge extends Error {}

export function readElements(
  api: object,
  model: number,
  limits: { readonly maxElements: number; readonly maxTriangles: number },
): { elements: unknown[]; triangles: number; offset: number[] };
