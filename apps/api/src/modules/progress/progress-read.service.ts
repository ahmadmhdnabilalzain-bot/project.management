import {
  type ProgressNodePage,
  type ProgressNodesQuery,
  type ProgressOverview,
  PROBLEM_CODES,
} from '@pm/contracts';
import { decide, type Principal } from '@pm/policy';
import { overrideCurvePpm } from '@pm/progress';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { Clock } from '../../platform/events/clock.js';
import { decodeNodeCursor, encodeNodeCursor, isAfterCursor } from './progress-cursor.js';
import type { LeafValue, ProgressReadRepository } from './progress-read.repository.js';
import { siteDate } from './progress-rules.js';
import {
  NO_FIGURES,
  progressView,
  type ProgressView,
  type ViewNode,
  visibilityOf,
} from './progress-view.js';
import { leafResource } from './progress.resource.js';

export interface ProgressReadDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: ProgressReadRepository;
  readonly clock: Clock;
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
    const date = asOf ?? siteDate(this.deps.clock.now());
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
        ...(view?.figures(id) ?? NO_FIGURES),
      }));
      return { asOf: date, ...figures, weightSetVersion, baselineVersion, packages };
    });
  }

  async nodes(
    principal: Principal,
    projectId: string,
    query: ProgressNodesQuery,
  ): Promise<ProgressNodePage> {
    const date = siteDate(this.deps.clock.now());
    return this.inProject(principal, projectId, async (tx) => {
      const loaded = await this.load(tx, projectId, date, false);
      const visible = await this.visibleLeaves(tx, principal, projectId, loaded);
      return this.page(loaded, visible, query);
    });
  }

  private page(loaded: Loaded, visible: ReadonlySet<string>, query: ProgressNodesQuery) {
    const { view, nodes, values, weightBp } = loaded;
    if (view === null) {
      if (query.parentId !== undefined) throw notFound();
      return { items: [], nextCursor: null };
    }
    const { shown, whole } = visibilityOf(view.tree, visible);
    const parentId = query.parentId ?? view.tree.rootId;
    if (query.parentId !== undefined && !shown(parentId)) throw notFound();

    const after = query.cursor === undefined ? undefined : decodeNodeCursor(query.cursor);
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
      children.length > query.limit && last !== undefined ? encodeNodeCursor(last) : null;
    return { items, nextCursor };
  }

  private async visibleLeaves(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    loaded: Loaded,
  ): Promise<ReadonlySet<string>> {
    if (loaded.view === null) return new Set();
    const attributes = await this.deps.repository.leafAttributes(tx, projectId);
    const oversight = await this.deps.repository.recordOnlyOversight(
      tx,
      projectId,
      principal.orgId,
    );
    const { children } = loaded.view.tree;
    return new Set(
      [...children.keys()].filter((id) => {
        if ((children.get(id)?.length ?? 0) > 0) return false;
        const leaf = attributes.get(id);
        const resource = leafResource(principal, projectId, {
          id,
          responsibleOrgId: leaf?.responsibleOrgId ?? null,
          discipline: leaf?.discipline ?? null,
          locationPath: leaf?.locationPath ?? null,
          actsForRecordOnly: oversight.has(leaf?.responsibleOrgId ?? ''),
        });
        return decide({ principal, permission: 'progress:view', resource }).effect === 'allow';
      }),
    );
  }

  private async load(
    tx: TenantTransaction,
    projectId: string,
    date: string,
    historical: boolean,
  ): Promise<Loaded> {
    const { repository } = this.deps;
    const nodes = await repository.nodes(tx, projectId);
    const weights = await repository.activeWeights(tx, projectId);
    const baseline = await repository.lockedBaseline(tx, projectId);
    const values = historical
      ? await repository.valuesAt(tx, projectId, date)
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
    const plannedPpm = new Map<string, number>(
      [...(baseline?.curves ?? [])].map(([id, points]) => [id, overrideCurvePpm(points, date)]),
    );
    return {
      view:
        nodes.length === 0
          ? null
          : progressView({ nodes, nanoByLeaf, claimedPpm, certifiedPpm, plannedPpm }),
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

function notFound(): DomainError {
  return new DomainError(PROBLEM_CODES.notFound, 404, 'The WBS node was not found.');
}
