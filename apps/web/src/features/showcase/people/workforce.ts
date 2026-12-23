/** The sums the workforce page shows, from the counts file alone. */
import type { CompanyFlag } from './views';
import { documentState } from './model';
import { CATEGORIES, type Category, type GroupSummary, type Summary } from './summary';

export type Standing = 'act' | 'watch' | 'ok';

/** The expiry days of the papers that have one. */
export const datedDays = (flags: readonly CompanyFlag[]): number[] =>
  flags.flatMap((flag) => flag.day ?? []);

export const flagsOf = (flags: readonly CompanyFlag[], companyId: string | null) =>
  flags.filter((flag) => flag.companyId === companyId);

/** `act`: something has expired or someone is stopped. `watch`: something expires within 30 days. */
export function standingOf(
  group: GroupSummary | undefined,
  flags: readonly CompanyFlag[],
): Standing {
  const counts = group ? Object.values(group.categories) : [];
  const states = datedDays(flags).map(documentState);
  const stopped = (group?.blockedAtGate ?? 0) > 0;
  if (stopped || states.includes('expired') || counts.some((c) => c.expired > 0)) return 'act';
  if (states.includes('expiring') || counts.some((c) => c.expiring > 0)) return 'watch';
  return 'ok';
}

export function categoryTotals(summary: Summary) {
  return (Object.keys(CATEGORIES) as Category[]).map((category) => {
    const sum = (state: 'valid' | 'expiring' | 'expired') =>
      summary.groups.reduce((total, group) => total + group.categories[category][state], 0);
    return { category, valid: sum('valid'), expiring: sum('expiring'), expired: sum('expired') };
  });
}

export function tradeTotals(summary: Summary) {
  const trades = new Map<string | null, { total: number; companies: number }>();
  for (const group of summary.groups) {
    for (const line of group.trades) {
      const known = trades.get(line.trade) ?? { total: 0, companies: 0 };
      trades.set(line.trade, { total: known.total + line.total, companies: known.companies + 1 });
    }
  }
  return [...trades]
    .map(([trade, sums]) => ({ trade, ...sums }))
    .sort((a, b) => Number(a.trade === null) - Number(b.trade === null) || b.total - a.total);
}
