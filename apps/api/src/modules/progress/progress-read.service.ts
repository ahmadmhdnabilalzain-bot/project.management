import {
  type ProgressNodePage,
  type ProgressNodesQuery,
  type ProgressOverview,
  PROBLEM_CODES,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import {
  addDays,
  type CurvePoint,
  overrideCurvePpm,
  plannedPpmByNode,
  type WorkCalendar,
} from '@pm/progress';
import { type CalendarRules, civilDate, WorkingCalendar } from '../../platform/calendar/index.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Clock } from '../../platform/events/clock.js';
import type { CursorScope, CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { isAfterCursor, NODE_CURSOR } from './progress-cursor.js';
import type { LeafValue, ProgressReadRepository } from './progress-read.repository.js';
import { siteDate } from './progress-rules.js';
import {
  NO_FIGURES,
  progressView,
  type ProgressView,
  type ViewNode,
  visibilityOf,
} from './progress-view.js';
import type { LeafVisibility } from './progress.resource.js';

export interface ProgressReadDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: ProgressReadRepository;
  readonly clock: Clock;
  readonly cursors: CursorSigner;
}

interface Loaded {
  readonly view: ProgressView | null;
  readonly nodes: ReadonlyMap<string, ViewNode>;
  readonly values: ReadonlyMap<string, LeafValue>;
  readonly weightBp: ReadonlyMap<string, number>;
  readonly weightSetVersion: number | null;
  readonly baselineVersion: number | null;
}

/** The two live reads of design §9: the overview and the tree page. */
export class ProgressReadService {
  constructor(private readonly deps: ProgressReadDependencies) {}

  async overview(
    principal: Principal,
    projectId: string,
    asOf: string | undefined,
  ): Promise<ProgressOverview> {
    const today = siteDate(this.deps.clock.now());
    const date = asOf ?? today;
    // Nothing is certified in the future; a planned value for a later date comes from the series.
    if (date > today) {
      throw new RequestValidationError([{ path: 'asOf', message: 'TOO_BIG' }]);
    }
    return this.inProject(principal, projectId, async (tx) => {
      const { view, nodes, weightSetVersion, baselineVersion } = await this.load(
        tx,
        projectId,
        date,
        asOf !== undefined,
      );
      const figures = view === null ? NO_FIGURES : view.figures(view.tree.rootId);
      const packages = (view?.tree.children.get(view.tree.rootId) ?? []).map((id) => ({
        wbsNodeId: id,
        code: nodes.get(id)?.code ?? '',
        name: nodes.get(id)?.name ?? '',
        nameAr: nodes.get(id)?.nameAr ?? null,
        ...(view?.figures(id) ?? NO_FIGURES),
      }));
      return { asOf: date, ...figures, weightSetVersion, baselineVersion, packages };
    });
  }

  async nodes(
    principal: Principal,
    projectId: string,
    query: ProgressNodesQuery,
    mayView: LeafVisibility,
  ): Promise<ProgressNodePage> {
    const date = siteDate(this.deps.clock.now());
    return this.inProject(principal, projectId, async (tx) => {
      const loaded = await this.load(tx, projectId, date, false);
      const scope = {
        tenantId: principal.tenantId,
        filters: { projectId, parentId: query.parentId },
      };
      return this.page(loaded, visibleLeaves(loaded, mayView), query, scope);
    });
  }

  private page(
    loaded: Loaded,
    visible: ReadonlySet<string>,
    query: ProgressNodesQuery,
    scope: CursorScope,
  ) {
    const { view, nodes, values, weightBp } = loaded;
    if (view === null) {
      if (query.parentId !== undefined) throw notFound();
      return { data: [], page: { limit: query.limit, nextCursor: null } };
    }
    const { shown, whole } = visibilityOf(view.tree, visible);
    const parentId = query.parentId ?? view.tree.rootId;
    if (query.parentId !== undefined && !shown(parentId)) throw notFound();

    const { cursors } = this.deps;
    const after =
      query.cursor === undefined ? undefined : cursors.decode(NODE_CURSOR, scope, query.cursor);
    const children = (view.tree.children.get(parentId) ?? [])
      .filter(shown)
      .flatMap((id) => nodes.get(id) ?? [])
      .filter((node) => after === undefined || isAfterCursor(node, after));
    const items = children.slice(0, query.limit).map((node) => {
      const value = values.get(node.id);
      return {
        wbsNodeId: node.id,
        code: node.code,
        name: node.name,
        nameAr: node.nameAr,
        hasChildren: (view.tree.children.get(node.id)?.length ?? 0) > 0,
        weightBp: weightBp.get(node.id) ?? null,
        // A roll-up over hidden leaves would disclose them, so it is withheld.
        ...(whole(node.id) ? view.figures(node.id) : NO_FIGURES),
        claimedEntryId: value?.claimedEntryId ?? null,
        rowVersion: value?.rowVersion ?? null,
      };
    });
    const last = children[query.limit - 1];
    const nextCursor =
      children.length > query.limit && last !== undefined
        ? cursors.encode(NODE_CURSOR, scope, { sortOrder: last.sortOrder, code: last.code })
        : null;
    return { data: items, page: { limit: query.limit, nextCursor } };
  }

  private async load(
    tx: TenantTransaction,
    projectId: string,
    date: string,
    historical: boolean,
  ): Promise<Loaded> {
    const { repository } = this.deps;
    const nodes = await repository.nodes(tx, projectId);
    const nodeIds = nodes.map((node) => node.id);
    const weights = await repository.activeWeights(tx, projectId);
    const baseline = await repository.lockedBaseline(tx, projectId, date, nodeIds);
    const values = historical
      ? await repository.valuesAt(tx, projectId, date, nodeIds)
      : await repository.currentValues(tx, projectId);

    const nanoByLeaf = new Map<string, bigint>();
    const weightBp = new Map<string, number>();
    for (const [id, weight] of weights?.byNode ?? []) {
      weightBp.set(id, weight.weightBp);
      if (weight.nano !== null) nanoByLeaf.set(id, weight.nano);
    }
    const claimedPpm = new Map<string, number>();
    const certifiedPpm = new Map<string, number>();
    for (const [id, value] of values) {
      claimedPpm.set(id, value.claimedPpm);
      if (value.certifiedPpm !== null) certifiedPpm.set(id, value.certifiedPpm);
    }
    const plannedPpm =
      baseline === null
        ? new Map<string, number>()
        : plannedPpmByNode(baseline.plans, workCalendar(baseline.calendar), date);
    return {
      view:
        nodes.length === 0
          ? null
          : progressView({
              nodes,
              nanoByLeaf,
              claimedPpm,
              certifiedPpm,
              plannedPpm,
              scopePlannedPpm: weeklyPlannedPpm(baseline?.weekly, date),
            }),
      nodes: new Map(nodes.map((node) => [node.id, node])),
      values,
      weightBp,
      weightSetVersion: weights?.versionNo ?? null,
      baselineVersion: baseline?.versionNo ?? null,
    };
  }

  private inProject<T>(
    principal: Principal,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.deps.database.withScope({ tenantId: principal.tenantId, projectId }, work);
  }
}

/** Each weekly curve on `date`, linear between week endings, from nothing a week before the first. */
function weeklyPlannedPpm(
  curves: ReadonlyMap<string, readonly CurvePoint[]> | undefined,
  date: string,
): Map<string, number> {
  return new Map(
    [...(curves ?? [])].map(([nodeId, points]) => {
      const [first] = points;
      const start = { date: addDays(first?.date ?? date, -7), ppm: 0 };
      return [nodeId, overrideCurvePpm([start, ...points], date)];
    }),
  );
}

/**
 * The calendar a locked baseline is planned with: the copy stored when it was locked, never the
 * tenant's calendar of today (RULINGS §29).
 */
function workCalendar(stored: CalendarRules | null): WorkCalendar {
  if (stored === null) {
    return {
      isWorkingDay: () => {
        throw new Error('A locked baseline with programme dates has no stored calendar.');
      },
    };
  }
  const calendar = new WorkingCalendar(stored);
  return { isWorkingDay: (day) => calendar.isWorkingDay(civilDate(day)) };
}

/** The leaves of the tree the caller may see. */
function visibleLeaves(loaded: Loaded, mayView: LeafVisibility): ReadonlySet<string> {
  const children = loaded.view?.tree.children;
  if (children === undefined) return new Set();
  return new Set(
    [...children.keys()].filter((id) => (children.get(id)?.length ?? 0) === 0 && mayView(id)),
  );
}

function notFound(): DomainError {
  return new DomainError(PROBLEM_CODES.notFound, 404, 'The WBS node was not found.');
}
