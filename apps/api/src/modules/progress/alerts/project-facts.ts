/**
 * What the delay rules and the milestone forecasts are worked out from: the live plan and the
 * effective claims of every leaf of one project on one day. One loader, so an alert and the screen
 * never work from different figures.
 */
import {
  carryForwardFinish,
  countWorkingDays,
  type IsoDate,
  lagMilliWorkingDays,
  type LeafFacts,
  plannedPpmByNode,
  type WorkCalendar,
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
  /** The calendar of the locked baseline; null while nothing is locked. */
  readonly calendar: WorkCalendar | null;
  /** Certified minus planned of the whole project, in bp; null without a full plan. */
  readonly varianceBp: number | null;
}

interface LeafDates {
  readonly plannedStart: IsoDate;
  readonly plannedFinish: IsoDate;
}

function forecastFinish(
  calendar: WorkCalendar,
  dates: LeafDates,
  plannedPpm: number,
  actualPpm: number,
): IsoDate {
  const days = countWorkingDays(calendar, dates.plannedStart, dates.plannedFinish);
  const lag = lagMilliWorkingDays(plannedPpm, actualPpm, days);
  return carryForwardFinish(calendar, dates.plannedFinish, lag);
}

export async function loadProjectFacts(
  tx: TenantTransaction,
  reads: ProgressReadRepository,
  projectId: string,
  today: IsoDate,
): Promise<ProjectFacts> {
  const nodes = await reads.nodes(tx, projectId);
  if (nodes.length === 0) return { leaves: new Map(), calendar: null, varianceBp: null };
  const ids = nodes.map((node) => node.id);
  const weights = await reads.activeWeights(tx, projectId);
  const baseline = await reads.lockedBaseline(tx, projectId, today, ids);
  const programme = await reads.programmeItems(tx, projectId);
  const attributes = await reads.leafAttributes(tx, projectId);
  const values = await reads.currentValues(tx, projectId);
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

  const leaves = nodes
    .filter((node) => node.id !== view.tree.rootId && view.tree.children.get(node.id)?.length === 0)
    .map((node): [string, LeafState] => {
      const dates = programme.get(node.id);
      const planned = plannedPpm.get(node.id) ?? 0;
      const actual = values.get(node.id)?.claimedPpm ?? 0;
      return [
        node.id,
        {
          id: node.id,
          code: node.code,
          name: node.name,
          responsibleOrgId: attributes.get(node.id)?.responsibleOrgId ?? null,
          plannedStart: dates?.plannedStart ?? null,
          plannedFinish: dates?.plannedFinish ?? null,
          totalFloatDays: dates?.totalFloatDays ?? null,
          plannedPpm: planned,
          actualPpm: actual,
          forecastFinish:
            dates === undefined || calendar === null
              ? null
              : forecastFinish(calendar, dates, planned, actual),
        },
      ];
    });

  return {
    leaves: new Map(leaves),
    calendar,
    varianceBp: root.svPoints,
  };
}
