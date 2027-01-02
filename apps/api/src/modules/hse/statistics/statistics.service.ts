/**
 * The safety figures of a period (design `04-hse-incidents.md` §6), computed on each read: no
 * stored figure can go stale or be edited.
 */
import type { PeriodQuery, SafetyStatistics } from '@pm/contracts';
import { STATISTICS_MAX_MONTHS } from '@pm/contracts';
import {
  addDays,
  civilDate,
  daysBetween,
  dubaiDateOf,
} from '../../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import { mayAnywhere } from '../hse.access.js';
import type { Caller } from '../hse.commands.js';
import { hseForbidden, referenceInvalid } from '../hse.errors.js';
import {
  DEFINITION_VERSION,
  figuresOf,
  LTI_MIN_DAYS_AWAY,
  monthsBetween,
  NORMALISER,
} from './domain/figures.js';
import { hoursOf, oversees, requiredFor, totalHidesOthers } from './statistics.access.js';
import type { StatisticsRepository } from './statistics.repository.js';

export interface StatisticsDependencies {
  readonly repository: StatisticsRepository;
  readonly clock: Clock;
}

/** The year that ends with `to`. */
const yearBefore = (to: string): string =>
  `${String(Number(to.slice(0, 4)) - (to.slice(5) === '12' ? 0 : 1))}-${String(
    (Number(to.slice(5)) % 12) + 1,
  ).padStart(2, '0')}`;

export class StatisticsService {
  constructor(private readonly deps: StatisticsDependencies) {}

  async read(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    period: PeriodQuery,
  ): Promise<SafetyStatistics> {
    if (!mayAnywhere(principal, projectId, 'hsekpi:view')) {
      throw hseForbidden();
    }
    const today = dubaiDateOf(this.deps.clock.now());
    const to = period.to ?? today.slice(0, 7);
    const from = period.from ?? yearBefore(to);
    const months = monthsBetween(from, to);
    if (months.length === 0 || months.length > STATISTICS_MAX_MONTHS) {
      throw referenceInvalid('from');
    }
    const afterLast = monthsBetween(to, '9999-12')[1] ?? to;
    const days = {
      first: `${from}-01`,
      last: addDays(civilDate(`${afterLast}-01`), -1),
    };
    const { repository } = this.deps;
    const companies = await repository.companies(tx, projectId);
    const hours = (await repository.entries(tx, projectId, { days })).map((row) => ({
      organisationId: row.organisationId,
      month: row.periodStart.slice(0, 7),
      hoursWorked: row.hoursWorked,
      status: row.status,
    }));
    const cases = await repository.cases(tx, projectId, days);
    const nearMisses = await repository.nearMisses(tx, projectId, days);

    const all = oversees(companies, principal.orgId);
    const shown = all
      ? new Set(companies.map((company) => company.organisationId))
      : await hoursOf(tx, repository, companies, principal.orgId);
    const showsTotal =
      all || totalHidesOthers(months, { hours, incidents: [...cases, ...nearMisses] }, shown);
    const counted = new Set([...hours, ...cases, ...nearMisses].map((one) => one.organisationId));
    const of = <Row extends { organisationId: string }>(rows: readonly Row[], id: string) =>
      rows.filter((row) => row.organisationId === id);
    const lastOn = await repository.lastLostTime(tx, projectId, today);
    return {
      from,
      to,
      definitionVersion: DEFINITION_VERSION,
      normaliser: NORMALISER,
      ltiMinDaysAway: LTI_MIN_DAYS_AWAY,
      project: showsTotal
        ? figuresOf({
            months,
            hours,
            cases,
            nearMisses,
            required: requiredFor(companies, cases, nearMisses),
          })
        : null,
      organisations: [...counted]
        .filter((id) => shown.has(id))
        .sort()
        .map((id) => ({
          organisationId: id,
          ...figuresOf({
            months,
            hours: of(hours, id),
            cases: of(cases, id),
            nearMisses: of(nearMisses, id),
          }),
        })),
      lastLostTime: {
        on: lastOn,
        daysSince: lastOn === null ? null : daysBetween(civilDate(lastOn), civilDate(today)),
      },
    };
  }
}
