/**
 * What of a model is fetched, and how its storeys are listed. No drawing code here, so it is
 * tested without a graphics card.
 */
import type { ModelManifest } from '@pm/contracts';

/** What a site tablet turns smoothly. Parts past it are left out, and the page says so. */
export const TRIANGLE_LIMIT = 2_000_000;

export interface Storey {
  /** `null` for what the file places on no storey. */
  readonly name: string | null;
  readonly level: number;
  /** Places of its parts in the manifest. */
  readonly parts: readonly number[];
}

/** One row for each storey: a large storey comes in several parts. Lowest first, as built. */
export function storeysOf(manifest: ModelManifest): readonly Storey[] {
  const rows = new Map<string, Storey & { parts: number[] }>();
  manifest.parts.forEach((part, index) => {
    const key = JSON.stringify([part.storey, part.level]);
    const row = rows.get(key) ?? { name: part.storey, level: part.level, parts: [] };
    row.parts.push(index);
    rows.set(key, row);
  });
  return [...rows.values()];
}

/** The parts to fetch, in the manifest's order. The first is always fetched. */
export function partsWithin(manifest: ModelManifest, limit = TRIANGLE_LIMIT): readonly number[] {
  const taken: number[] = [];
  let triangles = 0;
  for (const [index, part] of manifest.parts.entries()) {
    triangles += part.triangles;
    if (taken.length > 0 && triangles > limit) break;
    taken.push(index);
  }
  return taken;
}

export interface PickedElement {
  readonly globalId: string;
  readonly ifcClass: string;
  readonly name: string | null;
  readonly tag: string | null;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Reads one row of a part's element list, which comes from a file and is not trusted. */
export function elementAt(elements: unknown, index: number): PickedElement | undefined {
  const row: unknown = Array.isArray(elements) ? elements[index] : undefined;
  if (!Array.isArray(row)) return undefined;
  const [globalId, ifcClass, name, tag] = row as unknown[];
  const id = text(globalId);
  const type = text(ifcClass);
  return id === null || type === null
    ? undefined
    : { globalId: id, ifcClass: type, name: text(name), tag: text(tag) };
}

/** How far the camera stands so that a ball of this radius fits a picture of this shape. */
export function fitDistance(radius: number, verticalDegrees: number, aspect: number): number {
  const vertical = (verticalDegrees * Math.PI) / 360;
  const horizontal = Math.atan(Math.tan(vertical) * aspect);
  // An upright phone is narrower than it is tall: the narrower side decides.
  return radius / Math.sin(Math.min(vertical, horizontal));
}

/** How many matches are listed at once; more are asked for. */
export const MATCHES_LISTED = 50;

/** The elements whose class, name or tag holds what was typed, up to the limit. */
export function matching(
  elements: readonly PickedElement[],
  typed: string,
  limit = MATCHES_LISTED,
): { readonly listed: readonly PickedElement[]; readonly total: number } {
  const wanted = typed.trim().toLocaleLowerCase();
  const found = elements.filter((element) =>
    [element.name, element.tag, element.ifcClass].some((value) =>
      value?.toLocaleLowerCase().includes(wanted),
    ),
  );
  return { listed: found.slice(0, limit), total: found.length };
}
