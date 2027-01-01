/**
 * What a party without names reads about the people on site: counts only, by company and trade.
 * Built from the registers by a test, which writes `data/summary.json`: the screens of a developer
 * or a consultant load that file and never a register.
 */
import {
  attendanceOn,
  type CompanyFacts,
  type DayAttendance,
  documentState,
  isBlockedAtGate,
  mayPublish,
  publishedCounts,
  type TradeCount,
  type Worker,
} from './model';

/** The categories another party may learn, never the document (staff documents design 3.2). */
export const CATEGORIES = {
  rightToWork: ['eid', 'visa', 'permit', 'medical'],
  insurance: ['insurance'],
  induction: ['induction_valid'],
  competency: ['certificate', 'height'],
} as const;
export type Category = keyof typeof CATEGORIES;

export type StateCounts = Readonly<Record<'valid' | 'expiring' | 'expired', number>>;

export interface GroupSummary {
  /** `null`: the small companies together. */
  readonly companyId: string | null;
  readonly deployed: number;
  readonly trades: readonly TradeCount[];
  readonly today: DayAttendance;
  readonly blockedAtGate: number;
  /** Four weeks ago and now; `null` where a number of that week may not be shown. */
  readonly fourWeeksAgo: number | null;
  readonly categories: Readonly<Record<Category, StateCounts>>;
}

export interface Summary {
  readonly groups: readonly GroupSummary[];
  /** Some people are left out; their number is never given. */
  readonly incomplete: boolean;
  readonly deployed: number;
  /** The last 30 days, today last, over the people counted above. */
  readonly days: readonly DayAttendance[];
  /** People on the project at the end of each of the last five weeks, this week last. */
  readonly deployedByWeek: readonly number[];
}

const DAYS = 30;
const WEEKS = 5;

/** A person's category is as bad as the worst document in it; no document of it, no count. */
function categoryCounts(workers: readonly Worker[], kinds: readonly string[]): StateCounts {
  const counts = { valid: 0, expiring: 0, expired: 0 };
  for (const worker of workers) {
    const days = kinds.flatMap((kind) => worker.documents[kind] ?? []);
    if (days.length > 0) counts[documentState(Math.min(...days))] += 1;
  }
  return counts;
}

const startedBy = <T extends { readonly startDay: number }>(workers: readonly T[], day: number) =>
  workers.filter((worker) => worker.startDay <= day);

const summarise = (
  companyId: string | null,
  workers: readonly Worker[],
  trades: readonly TradeCount[],
  fourWeeksAgo: number | null,
): GroupSummary => ({
  companyId,
  fourWeeksAgo,
  deployed: workers.length,
  trades,
  today: attendanceOn(workers, 0),
  blockedAtGate: workers.filter((worker) => isBlockedAtGate(worker.documents)).length,
  categories: {
    rightToWork: categoryCounts(workers, CATEGORIES.rightToWork),
    insurance: categoryCounts(workers, CATEGORIES.insurance),
    induction: categoryCounts(workers, CATEGORIES.induction),
    competency: categoryCounts(workers, CATEGORIES.competency),
  },
});

export function buildSummary(
  workers: readonly (Worker & { readonly startDay: number })[],
  companies: readonly CompanyFacts[],
  mainContractorId: string,
): Summary {
  const published = publishedCounts(workers, companies, mainContractorId);
  const shown = new Set(published.companies.map((line) => line.companyId));
  // An earlier week's number is a number like any other: the same rule decides whether it shows.
  const before = (members: typeof workers) => {
    const then = startedBy(members, -28);
    return mayPublish(then, companies, mainContractorId) ? then.length : null;
  };
  const groups = published.companies.map((line) => {
    const members = workers.filter((worker) => worker.companyId === line.companyId);
    return summarise(line.companyId, members, line.trades, before(members));
  });
  const small = workers.filter((worker) => !shown.has(worker.companyId));
  if (published.others !== null) groups.push(summarise(null, small, [], before(small)));
  // Every figure below counts the people of the lines, so none of them gives the rest away.
  const counted = workers.filter(
    (worker) => shown.has(worker.companyId) || published.others !== null,
  );
  return {
    groups,
    incomplete: published.incomplete,
    deployed: published.total,
    days: Array.from({ length: DAYS }, (_, index) => attendanceOn(counted, index - (DAYS - 1))),
    deployedByWeek: Array.from(
      { length: WEEKS },
      (_, week) => startedBy(counted, (week - (WEEKS - 1)) * 7).length,
    ),
  };
}
