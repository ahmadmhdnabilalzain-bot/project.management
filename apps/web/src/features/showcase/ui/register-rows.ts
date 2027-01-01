/** The rows of a register after its search, filters and sort, with the count of each option. */
import type { SortState } from '../../../components/ui/data-table';

export interface RegisterFilter<Row> {
  /** The key in the address. */
  readonly key: string;
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly valueOf: (row: Row) => string;
}

export interface RegisterQuery {
  readonly text: string;
  readonly chosen: Readonly<Record<string, string | undefined>>;
  readonly sort: SortState | undefined;
}

export type SortValue<Row> = (row: Row) => string | number;

function matches<Row>(
  row: Row,
  query: RegisterQuery,
  filters: readonly RegisterFilter<Row>[],
  searchText: (row: Row) => string,
  except?: string,
): boolean {
  const text = query.text.trim().toLocaleLowerCase();
  if (text && !searchText(row).toLocaleLowerCase().includes(text)) return false;
  return filters.every((filter) => {
    const wanted = query.chosen[filter.key];
    return filter.key === except || !wanted || filter.valueOf(row) === wanted;
  });
}

export function registerRows<Row>(
  rows: readonly Row[],
  query: RegisterQuery,
  filters: readonly RegisterFilter<Row>[],
  searchText: (row: Row) => string,
  sortValues: Readonly<Record<string, SortValue<Row>>>,
): readonly Row[] {
  const found = rows.filter((row) => matches(row, query, filters, searchText));
  const value = query.sort && sortValues[query.sort.key];
  if (!value) return found;
  const turn = query.sort.direction === 'descending' ? -1 : 1;
  return [...found].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    return typeof left === 'number' && typeof right === 'number'
      ? (left - right) * turn
      : String(left).localeCompare(String(right), undefined, { numeric: true }) * turn;
  });
}

/** How many rows each option would show, with the search and the other filters as they are. */
export function optionCounts<Row>(
  rows: readonly Row[],
  query: RegisterQuery,
  filters: readonly RegisterFilter<Row>[],
  searchText: (row: Row) => string,
  filter: RegisterFilter<Row>,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows.filter((r) => matches(r, query, filters, searchText, filter.key))) {
    const value = filter.valueOf(row);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}
