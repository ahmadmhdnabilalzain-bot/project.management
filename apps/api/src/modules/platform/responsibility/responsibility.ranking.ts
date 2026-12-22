import type { ResponsibilityRow } from './responsibility.model.js';

/** An active row with the paths of the places it names. */
export interface RankedRow extends ResponsibilityRow {
  /** The path of the work package the row names; `null` for a trade row. */
  readonly wbsPath: string | null;
  /** The path of the zone the row names; `null` for the whole project. */
  readonly lbsPath: string | null;
}

export interface AskedPlaces {
  readonly tradeId?: string | undefined;
  readonly wbsPath?: string | undefined;
  readonly lbsPath?: string | undefined;
}

/** `rows` are the best matches: one company when `resolved`, several when `ambiguous`. */
export interface Resolution {
  readonly outcome: 'resolved' | 'ambiguous' | 'none';
  readonly rows: readonly ResponsibilityRow[];
}

/** `outer` is `path` itself or one of its ancestors. */
const contains = (outer: string, path: string): boolean =>
  path === outer || path.startsWith(`${outer}/`);

const depthOf = (path: string | null): number => (path === null ? 0 : path.split('/').length - 1);

function matches(row: RankedRow, asked: AskedPlaces): boolean {
  const inScope =
    row.wbsPath === null
      ? row.tradeId !== null && row.tradeId === asked.tradeId
      : asked.wbsPath !== undefined && contains(row.wbsPath, asked.wbsPath);
  const inZone =
    row.lbsPath === null ||
    (asked.lbsPath !== undefined && contains(row.lbsPath, asked.lbsPath));
  return inScope && inZone;
}

/** A work package beats a trade, then the deeper package, then the deeper zone (R-RM-3). */
function rankOf(row: RankedRow): readonly number[] {
  return [row.wbsPath === null ? 0 : 1, depthOf(row.wbsPath), depthOf(row.lbsPath)];
}

const compare = (a: readonly number[], b: readonly number[]): number => {
  const at = a.findIndex((value, index) => value !== b[index]);
  return at === -1 ? 0 : (a[at] ?? 0) - (b[at] ?? 0);
};

/** Never picks between two companies of equal rank: the caller must choose. */
export function rank(rows: readonly RankedRow[], asked: AskedPlaces): Resolution {
  const found = rows.filter((row) => matches(row, asked));
  const [best] = found.map(rankOf).sort((a, b) => compare(b, a));
  if (best === undefined) return { outcome: 'none', rows: [] };
  const top = found
    .filter((row) => compare(rankOf(row), best) === 0)
    .map(({ wbsPath: _wbs, lbsPath: _lbs, ...row }) => row);
  const companies = new Set(top.map((row) => row.responsibleOrgId));
  return { outcome: companies.size === 1 ? 'resolved' : 'ambiguous', rows: top };
}
