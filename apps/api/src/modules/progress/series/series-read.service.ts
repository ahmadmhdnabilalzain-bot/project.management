import { PROBLEM_CODES, type ProgressSeries } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import {
  buildTree,
  type LeafPlan,
  type CurvePoint,
  plannedSeriesByNode,
  rollSeries,
  seriesDates,
  type SeriesLeaf,
  type WbsTree,
} from '@pm/progress';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import { fromNothing, workCalendar } from '../plan-values.js';
import type { LockedBaseline, ProgressReadRepository } from '../progress-read.repository.js';
import { siteDate } from '../progress-rules.js';
import { visibilityOf } from '../progress-view.js';
import { type LeafVisibility, PROJECT_SCOPE } from '../progress.resource.js';
import { changesOf, sealedChangesOf } from './series-build.js';
import type { SeriesRepository, StoredLeafSeries } from './series.repository.js';

export interface SeriesReadDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly reads: ProgressReadRepository;
  readonly series: SeriesRepository;
  readonly clock: Clock;
}

/** `GET .../progress/s-curve` (design §3.4): the weekly curve of the project or of one package. */
export class SeriesReadService {
  constructor(private readonly deps: SeriesReadDependencies) {}

  async series(
    principal: Principal,
    projectId: string,
    scope: string = PROJECT_SCOPE,
    mayView: LeafVisibility,
  ): Promise<ProgressSeries> {
    const dataDate = siteDate(this.deps.clock.now());
    const where = { tenantId: principal.tenantId, projectId };
    return this.deps.database.withScope(where, async (tx) => {
      const nodes = await this.deps.reads.nodes(tx, projectId);
      const empty = { scope, dataDate, weightSetVersion: null, baselineVersion: null };
      if (nodes.length === 0) {
        if (scope !== PROJECT_SCOPE) throw notFound();
        return { ...empty, computedAt: null, weeks: [] };
      }
      const tree = buildTree(nodes);
      const scopeId = scope === PROJECT_SCOPE ? tree.rootId : packageNamed(tree, scope, mayView);
      const curves = await this.curves(tx, projectId, tree, [scopeId], dataDate);
      const curve = curves.get(scopeId);
      if (curve === undefined) throw new Error('A scope that was asked for has no curve.');
      return { ...empty, ...curve };
    });
  }

  /** The weekly curve of each of `scopeIds`, from one load of the ledger and the plan. */
  async curves(
    tx: TenantTransaction,
    projectId: string,
    tree: WbsTree,
    scopeIds: readonly string[],
    dataDate: string,
  ): Promise<ReadonlyMap<string, ScopeCurve>> {
    return this.rolled(tx, projectId, tree, scopeIds, dataDate, (ids) =>
      this.seriesOf(tx, projectId, ids),
    );
  }

  /**
   * The curves a frozen report seals (design §5.2), by the rule of its tree. They are computed from
   * the ledger: a stored row follows it a moment later, and a seal can never be corrected.
   */
  async sealedCurves(
    tx: TenantTransaction,
    projectId: string,
    tree: WbsTree,
    scopeIds: readonly string[],
    dataDate: string,
    decidedBy: string,
  ): Promise<SealedCurves> {
    const certifiedAfterDataDate: string[] = [];
    const curves = await this.rolled(tx, projectId, tree, scopeIds, dataDate, async (ids) => {
      const ledgers = await this.deps.series.ledgers(tx, projectId, ids);
      const computedAt = this.deps.clock.now();
      return new Map(
        [...ledgers].map(([id, ledger]) => {
          const { certifiedLater, ...changes } = sealedChangesOf(ledger, dataDate, decidedBy);
          if (certifiedLater) certifiedAfterDataDate.push(id);
          return [id, { ...changes, computedAt }];
        }),
      );
    });
    return { curves, certifiedAfterDataDate: certifiedAfterDataDate.sort() };
  }

  private async rolled(
    tx: TenantTransaction,
    projectId: string,
    tree: WbsTree,
    scopeIds: readonly string[],
    dataDate: string,
    seriesFor: (ids: readonly string[]) => Promise<ReadonlyMap<string, StoredLeafSeries>>,
  ): Promise<ReadonlyMap<string, ScopeCurve>> {
    const weights = await this.deps.reads.activeWeights(tx, projectId);
    const leavesOf = new Map(
      scopeIds.map((scopeId) => [
        scopeId,
        leavesUnder(tree, scopeId).flatMap((id) => {
          const nano = Number(weights?.byNode.get(id)?.nano ?? 0n);
          return nano === 0 ? [] : [{ id, nano }];
        }),
      ]),
    );
    const all = [...new Set([...leavesOf.values()].flat().map((leaf) => leaf.id))];
    const baseline = await this.deps.reads.baselinePlan(tx, projectId, all);
    const stored = await seriesFor(all);
    const loaded = { baseline, stored, weightSetVersion: weights?.versionNo ?? null };
    return new Map(
      [...leavesOf].map(([scopeId, leaves]) => [
        scopeId,
        curveOf(loaded, scopeId, leaves, dataDate),
      ]),
    );
  }

  /**
   * The series of each leaf. One that has no row yet (after an upgrade, until the reconcile has
   * run) is computed from its ledger: a missing row never reads as no progress. Nothing is written.
   */
  private async seriesOf(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, StoredLeafSeries>> {
    const stored = await this.deps.series.leaves(tx, projectId);
    const unbuilt = ids.filter((id) => !stored.has(id));
    const ledgers = await this.deps.series.ledgers(tx, projectId, unbuilt);
    const computedAt = this.deps.clock.now();
    for (const [id, ledger] of ledgers) stored.set(id, { ...changesOf(ledger), computedAt });
    return stored;
  }
}

export interface ScopeCurve {
  readonly weightSetVersion: number | null;
  readonly baselineVersion: number | null;
  readonly computedAt: string | null;
  readonly weeks: ProgressSeries['weeks'];
}

export interface SealedCurves {
  readonly curves: ReadonlyMap<string, ScopeCurve>;
  /** The activities whose certified figure was decided after the data date. */
  readonly certifiedAfterDataDate: string[];
}

interface CurveData {
  readonly baseline: LockedBaseline | null;
  readonly stored: ReadonlyMap<string, StoredLeafSeries>;
  readonly weightSetVersion: number | null;
}

function curveOf(
  { baseline, stored, weightSetVersion }: CurveData,
  scopeId: string,
  leaves: readonly { readonly id: string; readonly nano: number }[],
  dataDate: string,
): ScopeCurve {
  const ids = leaves.map((leaf) => leaf.id);
  const weekly = fromNothing(baseline?.weekly.get(scopeId) ?? []);
  const span = spanOf(
    baseline,
    ids,
    stored,
    weekly.map((point) => point.date),
    dataDate,
  );
  const dates = leaves.length === 0 ? [] : seriesDates({ ...span, dataDate });
  const points = rollSeries(weightedLeaves(leaves, stored, plannedByLeaf(baseline, ids, dates)), {
    dates,
    dataDate,
    scopePlanned:
      baseline === null || weekly.length === 0 ? undefined : scopeCurve(weekly, baseline, dates),
  });
  const computed = ids.flatMap((id) => stored.get(id)?.computedAt.getTime() ?? []);
  return {
    weightSetVersion,
    baselineVersion: baseline?.versionNo ?? null,
    computedAt: computed.length === 0 ? null : new Date(Math.max(...computed)).toISOString(),
    weeks: points.map(({ date, ...figures }) => ({ weekEnding: date, ...figures })),
  };
}

/** A work package by its code, only when every leaf under it may be seen. */
function packageNamed(tree: WbsTree, code: string, mayView: LeafVisibility): string {
  const id = (tree.children.get(tree.rootId) ?? []).find(
    (child) => tree.nodes.get(child)?.code === code,
  );
  const seen = new Set(
    [...tree.preorder].filter((node) => tree.children.get(node)?.length === 0 && mayView(node)),
  );
  if (id === undefined || !visibilityOf(tree, seen).whole(id)) throw notFound();
  return id;
}

function leavesUnder(tree: WbsTree, nodeId: string): string[] {
  const children = tree.children.get(nodeId) ?? [];
  return children.length === 0 ? [nodeId] : children.flatMap((child) => leavesUnder(tree, child));
}

/** The first and last date anything is planned or claimed for. */
function spanOf(
  baseline: LockedBaseline | null,
  ids: readonly string[],
  stored: ReadonlyMap<string, StoredLeafSeries>,
  weekly: readonly string[],
  dataDate: string,
): { start: string; end: string } {
  const planned = ids.flatMap((id) => datesOf(baseline?.plans.get(id)));
  const claimed = ids.flatMap((id) => stored.get(id)?.claimed[0]?.weekEnding ?? []);
  const dates = [...planned, ...weekly, ...claimed, dataDate].sort();
  return { start: dates[0] ?? dataDate, end: [...planned, ...weekly].sort().at(-1) ?? dataDate };
}

function datesOf(plan: LeafPlan | undefined): string[] {
  if (plan === undefined) return [];
  if (plan.kind === 'linear') return [plan.plannedStart, plan.plannedFinish];
  const first = plan.points[0];
  const last = plan.points.at(-1);
  return first === undefined || last === undefined ? [] : [first.date, last.date];
}

/** Each leaf's planned values on the series' dates; a leaf the baseline does not plan is absent. */
function plannedByLeaf(
  baseline: LockedBaseline | null,
  ids: readonly string[],
  dates: readonly string[],
): ReadonlyMap<string, readonly number[]> {
  if (baseline === null) return new Map();
  const plans = new Map(
    ids.flatMap((id) => {
      const plan = baseline.plans.get(id);
      return plan === undefined ? [] : [[id, plan] as const];
    }),
  );
  return plannedSeriesByNode(plans, workCalendar(baseline.calendar), dates);
}

function weightedLeaves(
  leaves: readonly { readonly id: string; readonly nano: number }[],
  stored: ReadonlyMap<string, StoredLeafSeries>,
  planned: ReadonlyMap<string, readonly number[]>,
): SeriesLeaf[] {
  return leaves.map(({ id, nano }) => ({
    nano,
    claimed: stored.get(id)?.claimed ?? [],
    certified: stored.get(id)?.certified ?? [],
    planned: planned.get(id) ?? null,
  }));
}

/** The scope's own weekly curve on the series' dates. */
function scopeCurve(
  points: readonly CurvePoint[],
  baseline: LockedBaseline,
  dates: readonly string[],
): readonly number[] | undefined {
  return plannedSeriesByNode(
    new Map([['scope', { kind: 'override', points }]]),
    workCalendar(baseline.calendar),
    dates,
  ).get('scope');
}

function notFound(): DomainError {
  return new DomainError(PROBLEM_CODES.notFound, 404, 'The work package was not found.');
}
