import type { ResponsibilityDirectory, ResponsibilityRowResponse } from '@pm/contracts';

interface Named {
  readonly nameEn: string;
  readonly nameAr: string | null;
}

export const nameOf = (item: Named, isArabic: boolean): string =>
  isArabic && item.nameAr ? item.nameAr : item.nameEn;

/** A place with what it stands in, such as "Tower A / Level 3": levels of two towers share names. */
export function placeOf(
  locations: ResponsibilityDirectory['locations'],
  isArabic: boolean,
): (id: string) => string | undefined {
  const byId = new Map(locations.map((one) => [one.id, one]));
  return (id) => {
    const chain: string[] = [];
    for (let node = byId.get(id); node; node = byId.get(node.parentId ?? '')) {
      chain.unshift(nameOf(node, isArabic));
    }
    return chain.length > 0 ? chain.join(' / ') : undefined;
  };
}

/** Turns the ids of a row into names. An id the directory does not hold reads as a dash. */
export function namesFrom(directory: ResponsibilityDirectory, isArabic: boolean) {
  const byId = <T extends Named>(items: readonly T[], key: (item: T) => string) =>
    new Map(items.map((item) => [key(item), nameOf(item, isArabic)]));
  const trades = byId(directory.trades, (item) => item.id);
  const packages = byId(directory.packages, (item) => item.id);
  const place = placeOf(directory.locations, isArabic);
  const companies = byId(directory.companies, (item) => item.participantId);
  const named = (names: ReadonlyMap<string, string>, id: string | null) =>
    (id === null ? undefined : names.get(id)) ?? '—';
  return {
    /** The trade or the work package the row is about. */
    work: (row: ResponsibilityRowResponse) =>
      row.tradeId === null ? named(packages, row.wbsNodeId) : named(trades, row.tradeId),
    /** `undefined`: the entry is for every zone. */
    zone: (row: ResponsibilityRowResponse) =>
      row.lbsNodeId === null ? undefined : (place(row.lbsNodeId) ?? '—'),
    company: (row: ResponsibilityRowResponse) => named(companies, row.responsibleParticipantId),
  };
}
export type Names = ReturnType<typeof namesFrom>;
