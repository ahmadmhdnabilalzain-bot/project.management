import type { BoqItem, BoqSection } from '@pm/contracts';

export interface BillGroup {
  readonly section: BoqSection | undefined;
  readonly items: readonly BoqItem[];
}

/**
 * The items under their sections: those outside any section first, then the sections in the
 * order of the bill. A section without items of its own still shows, as it may hold others.
 */
export function billGroups(
  sections: readonly BoqSection[],
  items: readonly BoqItem[],
): readonly BillGroup[] {
  const bySection = new Map<string | null, BoqItem[]>();
  for (const item of items) {
    const list = bySection.get(item.sectionId) ?? [];
    list.push(item);
    bySection.set(item.sectionId, list);
  }
  const loose = bySection.get(null) ?? [];
  return [
    ...(loose.length > 0 ? [{ section: undefined, items: loose }] : []),
    ...sections.map((section) => ({ section, items: bySection.get(section.id) ?? [] })),
  ];
}
