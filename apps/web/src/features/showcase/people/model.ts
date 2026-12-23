/**
 * What the showcase's people screens show, from the demo data. Days are whole days from today.
 * The rules of the product apply here too: a company reads the names of the people it holds, and
 * everyone else reads counts (`docs/design/named-people-privacy.md` sections 2 to 5).
 */

export interface Worker {
  readonly id: string;
  readonly companyId: string;
  readonly trade: string;
  /** Expiry day of each document this person holds. */
  readonly documents: Readonly<Record<string, number>>;
  /** One letter for each of the last days, today last: P, L, A, X (blocked) or "-". */
  readonly attendance: string;
}

export interface CompanyFacts {
  readonly id: string;
  readonly hasLogin: boolean;
  readonly isMainContractor: boolean;
}

export type DocumentState = 'expired' | 'expiring' | 'valid';
const EXPIRING_DAYS = 30;

export const documentState = (expiryDay: number): DocumentState =>
  expiryDay < 0 ? 'expired' : expiryDay <= EXPIRING_DAYS ? 'expiring' : 'valid';

/** The documents a person cannot work without. A passport alone never stops anyone at the gate. */
const GATE_DOCUMENTS = [
  'eid',
  'visa',
  'permit',
  'medical',
  'insurance',
  'induction_valid',
  'access',
] as const;

export const isBlockedAtGate = (documents: Readonly<Record<string, number>>): boolean =>
  GATE_DOCUMENTS.some((kind) => (documents[kind] ?? 0) < 0);

/** A record-only company has no login: the main contractor holds its people (RULINGS §14). */
export const holderOf = (
  companyId: string,
  companies: readonly CompanyFacts[],
  mainContractorId: string,
): string =>
  companies.find((company) => company.id === companyId)?.hasLogin === false
    ? mainContractorId
    : companyId;

/** The people whose names the viewing company may read: those it holds itself. */
export const namedWorkers = <T extends Worker>(
  workers: readonly T[],
  viewerId: string,
  companies: readonly CompanyFacts[],
  mainContractorId: string,
): T[] => workers.filter((w) => holderOf(w.companyId, companies, mainContractorId) === viewerId);

export interface TradeCount {
  /** `null`: the small trades together. */
  readonly trade: string | null;
  readonly total: number;
}

export interface CompanyCount {
  readonly companyId: string;
  readonly total: number;
  readonly trades: readonly TradeCount[];
}

export interface PublishedCounts {
  readonly companies: readonly CompanyCount[];
  /** The small companies together, or `null` when their number may not be shown. */
  readonly others: number | null;
  readonly total: number;
  /** Some people are left out; their number is never given. */
  readonly incomplete: boolean;
}

const SMALLEST_SHOWN = 5;

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

/** Trades below five go together, taking the next smallest until the pool holds five. */
function tradesOf(workers: readonly Worker[]): TradeCount[] {
  const sorted = [...groupBy(workers, (w) => w.trade)]
    .map(([trade, members]) => ({ trade, total: members.length }))
    .sort((a, b) => a.total - b.total || a.trade.localeCompare(b.trade));
  let pooled = 0;
  let taken = 0;
  while (
    taken < sorted.length &&
    ((sorted[taken]?.total ?? 0) < SMALLEST_SHOWN || (pooled > 0 && pooled < SMALLEST_SHOWN))
  ) {
    pooled += sorted[taken]?.total ?? 0;
    taken += 1;
  }
  const shown: TradeCount[] = sorted.slice(taken).reverse();
  return pooled > 0 ? [...shown, { trade: null, total: pooled }] : shown;
}

/**
 * A line is shown only when it holds at least five and either one holder put all of it there or at
 * least five remain without the largest holder's share: a holder could otherwise subtract its own.
 */
export function mayPublish(
  workers: readonly Worker[],
  companies: readonly CompanyFacts[],
  mainContractorId: string,
): boolean {
  if (workers.length < SMALLEST_SHOWN) return false;
  const shares = [
    ...groupBy(workers, (w) => holderOf(w.companyId, companies, mainContractorId)).values(),
  ].map((members) => members.length);
  return shares.length === 1 || workers.length - Math.max(...shares) >= SMALLEST_SHOWN;
}

export function publishedCounts(
  workers: readonly Worker[],
  companies: readonly CompanyFacts[],
  mainContractorId: string,
): PublishedCounts {
  const lines: CompanyCount[] = [];
  const small: Worker[] = [];
  for (const [companyId, members] of groupBy(workers, (w) => w.companyId)) {
    if (mayPublish(members, companies, mainContractorId)) {
      lines.push({ companyId, total: members.length, trades: tradesOf(members) });
    } else {
      small.push(...members);
    }
  }
  const others = mayPublish(small, companies, mainContractorId) ? small.length : null;
  return {
    companies: lines.sort((a, b) => b.total - a.total),
    others,
    total: lines.reduce((sum, line) => sum + line.total, 0) + (others ?? 0),
    incomplete: others === null && small.length > 0,
  };
}

export interface DayAttendance {
  /** Late people are present too. */
  readonly present: number;
  readonly late: number;
  readonly absent: number;
  readonly blocked: number;
}

/** `day` is 0 for today and negative for the days before. */
export function attendanceOn(workers: readonly Worker[], day: number): DayAttendance {
  const counts = { present: 0, late: 0, absent: 0, blocked: 0 };
  for (const worker of workers) {
    const letter = worker.attendance.at(day - 1);
    if (letter === 'P' || letter === 'L') counts.present += 1;
    if (letter === 'L') counts.late += 1;
    if (letter === 'A') counts.absent += 1;
    if (letter === 'X') counts.blocked += 1;
  }
  return counts;
}

export type ExpiryBand = 'expired' | 'in30' | 'in60' | 'in90';

export interface ExpiryItem {
  readonly workerId: string;
  readonly kind: string;
  readonly day: number;
}

const bandOf = (day: number): ExpiryBand | null =>
  day < 0 ? 'expired' : day <= 30 ? 'in30' : day <= 60 ? 'in60' : day <= 90 ? 'in90' : null;

export function expiryBoard(
  workers: readonly Worker[],
): { readonly band: ExpiryBand; readonly items: readonly ExpiryItem[] }[] {
  const items = workers.flatMap((worker) =>
    // The access card runs out with the visa it was issued on, so it is not a second thing to do.
    Object.entries(worker.documents)
      .filter(([kind]) => kind !== 'access')
      .map(([kind, day]) => ({ workerId: worker.id, kind, day })),
  );
  return (['expired', 'in30', 'in60', 'in90'] as const).map((band) => ({
    band,
    items: items.filter((item) => bandOf(item.day) === band).sort((a, b) => a.day - b.day),
  }));
}
