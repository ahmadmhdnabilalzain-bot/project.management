/**
 * What the delay rules and the milestone forecasts are worked out from: the live plan and the
 * effective claims of every leaf of one project on one day. One loader, so an alert and the screen
 * never work from different figures.
 */
import {
  growingWorkingDayIndex,
  type IsoDate,
  lagMilliWorkingDays,
  type LeafFacts,
  plannedPpmByNode,
  plannedSpanOf,
  type WorkingDayIndex,
} from '@pm/progress';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { weeklyPlannedPpm, workCalendar } from '../plan-values.js';
import type { ProgressReadRepository } from '../progress-read.repository.js';
import { progressView } from '../progress-view.js';

export interface LeafState extends LeafFacts {
  readonly code: string;
  readonly name: string;
  readonly responsibleOrgId: string | null;
  /** When the leaf would finish if today's lag stayed; null without programme dates. */
  readonly forecastFinish: IsoDate | null;
}

export interface ProjectFacts {
  readonly leaves: ReadonlyMap<string, LeafState>;
  /**
   * The working days of the locked baseline's calendar, counted once for every reader of these
   * facts; null while nothing is locked.
   */
  readonly workingDays: WorkingDayIndex | null;
  /** Certified minus planned of the whole project, in bp; null without a full plan. */
  readonly varianceBp: number | null;
}

interface LeafDates {
  readonly plannedStart: IsoDate;
  readonly plannedFinish: IsoDate;
}

/** The finish moved later by the whole working days of today's lag (design §4.1). */
function forecastFinish(
  workingDays: WorkingDayIndex,
  dates: LeafDates,
  plannedPpm: number,
  actualPpm: number,
): IsoDate {
  const days = workingDays.count(dates.plannedStart, dates.plannedFinish);
  const lag = lagMilliWorkingDays(plannedPpm, actualPpm, days);
  return workingDays.after(dates.plannedFinish, Math.ceil(lag / 1000));
}

export async function loadProjectFacts(
  tx: TenantTransaction,
  reads: ProgressReadRepository,
  projectId: string,
  today: IsoDate,
  // A frozen report asks for a past day: only the work claimed by then counts (design §3.6).
  claims: 'current' | 'asOfDay' = 'current',
): Promise<ProjectFacts> {
  const nodes = await reads.nodes(tx, projectId);
  if (nodes.length === 0) return { leaves: new Map(), workingDays: null, varianceBp: null };
  const ids = nodes.map((node) => node.id);
  const weights = await reads.activeWeights(tx, projectId);
  const baseline = await reads.baselinePlan(tx, projectId, ids);
  const programme = await reads.programmeItems(tx, projectId);
  const attributes = await reads.leafAttributes(tx, projectId);
  const values =
    claims === 'current'
      ? await reads.currentValues(tx, projectId)
      : await reads.valuesAt(tx, projectId, today, ids);
  const calendar = baseline === null ? null : workCalendar(baseline.calendar);
  const plannedPpm =
    baseline === null || calendar === null
      ? new Map<string, number>()
      : plannedPpmByNode(baseline.plans, calendar, today);

  const nanoByLeaf = new Map(
    [...(weights?.byNode ?? [])].flatMap(([id, { nano }]) =>
      nano === null ? [] : [[id, nano] as const],
    ),
  );
  const view = progressView({
    nodes,
    nanoByLeaf,
    claimedPpm: new Map([...values].map(([id, value]) => [id, value.claimedPpm])),
    certifiedPpm: new Map(
      [...values].flatMap(([id, { certifiedPpm }]) =>
        certifiedPpm === null ? [] : [[id, certifiedPpm] as const],
      ),
    ),
    plannedPpm,
    scopePlannedPpm: weeklyPlannedPpm(baseline?.weekly, today),
  });
  const root = view.figures(view.tree.rootId);

  const dated = nodes
    .filter((node) => node.id !== view.tree.rootId && view.tree.children.get(node.id)?.length === 0)
    .map((node) => {
      const plan = baseline?.plans.get(node.id);
      const item = programme.get(node.id);
      // The programme's own dates; where it holds only a curve, the dates the curve shows.
      const span = plan === undefined ? undefined : plannedSpanOf(plan);
      const plannedStart = item?.plannedStart ?? span?.start ?? null;
      const plannedFinish = item?.plannedFinish ?? span?.finish ?? null;
      return { node, item, plannedStart, plannedFinish };
    });
  const first = dated
    .flatMap(({ plannedStart, plannedFinish }) => [plannedStart ?? [], plannedFinish ?? []])
    .flat()
    .reduce((earliest, date) => (date < earliest ? date : earliest), today);
  const workingDays = calendar === null ? null : growingWorkingDayIndex(calendar, first);

  const leaves = dated.map(({ node, item, plannedStart, plannedFinish }): [string, LeafState] => {
    const planned = plannedPpm.get(node.id) ?? 0;
    const actual = values.get(node.id)?.claimedPpm ?? 0;
    return [
      node.id,
      {
        id: node.id,
        code: node.code,
        name: node.name,
        responsibleOrgId: attributes.get(node.id)?.responsibleOrgId ?? null,
        plannedStart,
        plannedFinish,
        totalFloatDays: item?.totalFloatDays ?? null,
        plannedPpm: planned,
        actualPpm: actual,
        forecastFinish:
          plannedStart === null || plannedFinish === null || workingDays === null
            ? null
            : forecastFinish(workingDays, { plannedStart, plannedFinish }, planned, actual),
      },
    ];
  });

  return {
    leaves: new Map(leaves),
    workingDays,
    varianceBp: root.svPoints,
  };
}
