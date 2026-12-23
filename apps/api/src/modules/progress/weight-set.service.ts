import { createHash } from 'node:crypto';
import type {
  CreateWeightSet,
  ProgressListQuery,
  ReplaceWeights,
  WeightNodePage,
  WeightSet,
  WeightSetDetail,
  WeightSetPage,
} from '@pm/contracts';
import { progressWeightSetActivatedV1 } from '@pm/contracts';
import {
  computeEffectiveWeights,
  distributeLargestRemainder,
  equalWeightSet,
  validateWeights,
  type WbsTree,
  type WeightIssue,
} from '@pm/progress';
import { z } from 'zod';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Outbox } from '../../platform/events/outbox.js';
import type { CursorList, CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import type { PlanReader } from './plan-http.js';
import { findPlanTree, lockPlan, type PlanTree, requirePlanTree } from './plan-tree.js';
import { ProgressCommandError } from './progress.errors.js';
import type { ProgressRepository } from './progress.repository.js';
import type { ProgressCaller } from './progress.service.js';
import type { WeightRow, WeightSetRepository, WeightSetRow } from './weight-set.repository.js';

const MAX_ISSUES = 100;

const SET_CURSOR: CursorList<{ versionNo: number }> = {
  name: 'progress.weight-sets',
  sort: '-versionNo',
  position: z.strictObject({ versionNo: z.number().int() }),
};

const NODE_CURSOR: CursorList<{ after: string }> = {
  name: 'progress.weight-nodes',
  sort: 'tree',
  position: z.strictObject({ after: z.uuid() }),
};

export interface WeightSetDependencies {
  readonly repository: WeightSetRepository;
  readonly participants: ProgressRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: Clock;
  readonly cursors: CursorSigner;
}

/**
 * The weight sets of a project: a draft is filled, edited and rescaled, then checked and made the
 * weights in force (design §2.2). Every method runs inside the caller's `withScope` transaction.
 * Who may call it is the route's decision.
 */
export class WeightSetService {
  constructor(private readonly deps: WeightSetDependencies) {}

  async list(
    tx: TenantTransaction,
    reader: PlanReader,
    projectId: string,
    query: ProgressListQuery,
  ): Promise<WeightSetPage> {
    const scope = { tenantId: reader.tenantId, filters: { projectId } };
    const before =
      query.cursor === undefined
        ? undefined
        : this.deps.cursors.decode(SET_CURSOR, scope, query.cursor).versionNo;
    const rows = await this.deps.repository.page(
      tx,
      projectId,
      before,
      query.limit + 1,
      reader.seesDrafts,
    );
    const shown = rows.slice(0, query.limit);
    const last = shown.at(-1);
    return {
      data: shown.map(toWeightSet),
      page: {
        limit: query.limit,
        nextCursor:
          rows.length > query.limit && last !== undefined
            ? this.deps.cursors.encode(SET_CURSOR, scope, { versionNo: last.versionNo })
            : null,
      },
    };
  }

  async get(
    tx: TenantTransaction,
    reader: PlanReader,
    projectId: string,
    id: string,
  ): Promise<WeightSetDetail> {
    const set = await this.readable(tx, reader, projectId, id);
    return { ...toWeightSet(set), issues: await this.issuesOf(tx, projectId, set) };
  }

  async nodes(
    tx: TenantTransaction,
    reader: PlanReader,
    projectId: string,
    id: string,
    query: ProgressListQuery,
  ): Promise<WeightNodePage> {
    const set = await this.readable(tx, reader, projectId, id);
    const plan = await findPlanTree(tx, projectId);
    const scope = { tenantId: reader.tenantId, filters: { projectId, weightSetId: set.id } };
    const order = plan?.tree.preorder.slice(1) ?? [];
    let from = 0;
    if (query.cursor !== undefined) {
      const { after } = this.deps.cursors.decode(NODE_CURSOR, scope, query.cursor);
      from = order.indexOf(after) + 1;
      // The node left the tree since the page was read: the list starts again.
      if (from === 0) {
        throw new RequestValidationError([{ path: 'cursor', message: 'CURSOR_INVALID' }]);
      }
    }
    const weights = new Map(
      (await this.deps.repository.weights(tx, set.id)).map((row) => [row.wbsNodeId, row]),
    );
    const data = order.slice(from, from + query.limit).flatMap((nodeId) => {
      const node = plan?.nodes.get(nodeId);
      if (node === undefined) return [];
      return [
        {
          wbsNodeId: node.id,
          parentNodeId: node.parentId,
          code: node.code,
          name: node.name,
          weightBp: weights.get(node.id)?.weightBp ?? null,
        },
      ];
    });
    const last = data.at(-1);
    return {
      data,
      page: {
        limit: query.limit,
        nextCursor:
          from + query.limit < order.length && last !== undefined
            ? this.deps.cursors.encode(NODE_CURSOR, scope, { after: last.wbsNodeId })
            : null,
      },
    };
  }

  async create(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    input: CreateWeightSet,
  ): Promise<WeightSet> {
    await this.openForWriting(tx, caller, projectId);
    const { tree } = await requirePlanTree(tx, projectId);
    const set = await this.draft(
      tx,
      caller,
      projectId,
      input.basis,
      await this.startOf(tx, projectId, tree, input),
    );
    await this.record(tx, caller, projectId, set, 'progress.weight_set_create');
    return toWeightSet(set);
  }

  /** A new draft with these weights. The caller holds the project's plan lock. */
  async draft(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    basis: string,
    rows: readonly WeightRow[],
    sourceImportId?: string,
  ): Promise<WeightSetRow> {
    const set = await this.deps.repository.insert(tx, {
      tenantId: caller.tenantId,
      projectId,
      versionNo: await this.deps.repository.nextVersion(tx, projectId),
      basis,
      createdBy: caller.userId,
      ...(sourceImportId === undefined ? {} : { sourceImportId }),
    });
    await this.deps.repository.replaceWeights(
      tx,
      { tenantId: caller.tenantId, projectId, weightSetId: set.id },
      rows,
    );
    return set;
  }

  async replace(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    input: ReplaceWeights,
    expectedRowVersion: number,
  ): Promise<WeightSet> {
    await this.openForWriting(tx, caller, projectId);
    const set = await this.requireDraft(tx, projectId, id, expectedRowVersion);
    const { tree, nodes } = await requirePlanTree(tx, projectId);
    const given = new Set(input.weights.map((weight) => weight.wbsNodeId));
    if (given.size !== input.weights.length) {
      throw new RequestValidationError([{ path: 'weights', message: 'A node is listed twice.' }]);
    }
    if ([...given].some((nodeId) => nodeId === tree.rootId || !nodes.has(nodeId))) {
      throw new ProgressCommandError('referenceInvalid', 'A WBS node was not found.');
    }
    await this.deps.repository.replaceWeights(
      tx,
      { tenantId: caller.tenantId, projectId, weightSetId: set.id },
      input.weights.map((weight) => ({
        ...weight,
        parentNodeId: nodes.get(weight.wbsNodeId)?.parentId ?? null,
      })),
    );
    const changed = await this.deps.repository.change(tx, set, {});
    await this.record(tx, caller, projectId, changed, 'progress.weight_set_replace');
    return toWeightSet(changed);
  }

  async normalise(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    expectedRowVersion: number,
  ): Promise<WeightSet> {
    await this.openForWriting(tx, caller, projectId);
    const set = await this.requireDraft(tx, projectId, id, expectedRowVersion);
    const { tree } = await requirePlanTree(tx, projectId);
    const rows = await this.currentRows(tx, set.id, tree);
    const byNode = new Map(rows.map((row) => [row.wbsNodeId, row]));
    for (const kids of tree.children.values()) {
      const group = kids.map((kid) => byNode.get(kid));
      // A group with a node that has no weight yet cannot be rescaled: it stays an issue.
      if (kids.length === 0 || group.some((row) => row === undefined)) continue;
      const shares = distributeLargestRemainder(group.map((row) => row?.weightBp ?? 0));
      if (shares.includes(0)) {
        throw new ProgressCommandError(
          'weightNotPositive',
          'Rescaling would leave a node without any weight.',
        );
      }
      kids.forEach((kid, index) => {
        const row = byNode.get(kid);
        if (row !== undefined) byNode.set(kid, { ...row, weightBp: shares[index] ?? 0 });
      });
    }
    await this.deps.repository.replaceWeights(
      tx,
      { tenantId: caller.tenantId, projectId, weightSetId: set.id },
      [...byNode.values()],
    );
    const changed = await this.deps.repository.change(tx, set, {});
    await this.record(tx, caller, projectId, changed, 'progress.weight_set_normalise');
    return toWeightSet(changed);
  }

  async activate(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    expectedRowVersion: number,
  ): Promise<WeightSet> {
    await this.openForWriting(tx, caller, projectId);
    const set = await this.requireDraft(tx, projectId, id, expectedRowVersion);
    const { tree } = await requirePlanTree(tx, projectId);
    const rows = await this.currentRows(tx, set.id, tree);
    const weights = new Map(rows.map((row) => [row.wbsNodeId, row.weightBp]));
    const [issue] = validateWeights(tree, weights);
    if (issue !== undefined) throw issueError(issue);

    // Rows of nodes archived or moved since the draft was filled are written out of the set.
    await this.deps.repository.replaceWeights(
      tx,
      { tenantId: caller.tenantId, projectId, weightSetId: set.id },
      rows,
    );
    const { nanoByLeaf } = computeEffectiveWeights(tree, weights);
    await this.deps.repository.storeNano(tx, set.id, nanoByLeaf);
    const previous = await this.deps.repository.active(tx, projectId);
    if (previous !== null) await this.deps.repository.supersede(tx, previous.id);
    const active = await this.deps.repository.change(tx, set, {
      status: 'active',
      treeSha256: treeHash(tree, weights),
      activatedAt: this.deps.clock.now(),
      activatedBy: caller.userId,
    });
    await this.record(tx, caller, projectId, active, 'progress.weight_set_activate');
    await this.deps.outbox.emit(tx, progressWeightSetActivatedV1, {
      aggregateId: active.id,
      aggregateVersion: active.rowVersion,
      projectId,
      actor: { type: 'user', id: caller.userId },
      payload: { weight_set_id: active.id, version_no: active.versionNo },
    });
    return toWeightSet(active);
  }

  /** `manual` and `manual_declared` start from the weights in force, so only changes are typed. */
  private async startOf(
    tx: TenantTransaction,
    projectId: string,
    tree: WbsTree,
    input: CreateWeightSet,
  ): Promise<WeightRow[]> {
    const weights = equalWeightSet(tree);
    const active =
      input.basis === 'equal' ? null : await this.deps.repository.active(tx, projectId);
    if (active !== null) {
      const inForce = new Map(
        (await this.deps.repository.weights(tx, active.id)).map((row) => [
          row.wbsNodeId,
          row.weightBp,
        ]),
      );
      for (const kids of tree.children.values()) {
        // A group that changed since keeps the equal split.
        const total = kids.reduce((sum, kid) => sum + (inForce.get(kid) ?? Number.NaN), 0);
        if (total !== 10_000) continue;
        for (const kid of kids) weights.set(kid, inForce.get(kid) ?? 0);
      }
    }
    return [...weights].map(([wbsNodeId, weightBp]) => ({
      wbsNodeId,
      weightBp,
      parentNodeId: tree.nodes.get(wbsNodeId)?.parentId ?? null,
    }));
  }

  /** The stored rows of the nodes the tree still has, under their present parents. */
  private async currentRows(
    tx: TenantTransaction,
    weightSetId: string,
    tree: WbsTree,
  ): Promise<WeightRow[]> {
    return (await this.deps.repository.weights(tx, weightSetId)).flatMap((row) => {
      const node = tree.nodes.get(row.wbsNodeId);
      return node === undefined || node.parentId === null
        ? []
        : [{ ...row, parentNodeId: node.parentId }];
    });
  }

  private async issuesOf(
    tx: TenantTransaction,
    projectId: string,
    set: WeightSetRow,
  ): Promise<WeightSetDetail['issues']> {
    if (set.status !== 'draft') return [];
    const plan: PlanTree | null = await findPlanTree(tx, projectId);
    if (plan === null) return [];
    const rows = await this.currentRows(tx, set.id, plan.tree);
    return validateWeights(plan.tree, new Map(rows.map((row) => [row.wbsNodeId, row.weightBp])))
      .slice(0, MAX_ISSUES)
      .map(({ code, parentCode, actualSum }) => ({ code, parentCode, actualSum }));
  }

  /** RULINGS §15: a suspended party reads and does not write. Then the plan lock is taken. */
  private async openForWriting(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
  ): Promise<void> {
    const access = await this.deps.participants.participation(tx, projectId, caller.orgId);
    if (access !== 'write') {
      throw new ProgressCommandError(
        'readOnlyParty',
        'Your organisation may not change anything on this project.',
      );
    }
    await lockPlan(tx, projectId);
  }

  /** A draft a reader may not see answers like a set that does not exist. */
  private async readable(
    tx: TenantTransaction,
    reader: PlanReader,
    projectId: string,
    id: string,
  ): Promise<WeightSetRow> {
    const set = await this.require(tx, projectId, id);
    if (set.status === 'draft' && !reader.seesDrafts) throw setNotFound();
    return set;
  }

  private async require(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<WeightSetRow> {
    const set = await this.deps.repository.find(tx, projectId, id);
    if (set === null) throw setNotFound();
    return set;
  }

  private async requireDraft(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    expectedRowVersion: number,
  ): Promise<WeightSetRow> {
    const set = await this.require(tx, projectId, id);
    assertRowVersionMatches(expectedRowVersion, set.rowVersion);
    if (set.status !== 'draft') {
      throw new ProgressCommandError('weightSetNotDraft', `Weight set ${set.id} is ${set.status}.`);
    }
    return set;
  }

  private async record(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    set: WeightSetRow,
    action: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'progress_weight_set',
      recordId: set.id,
      after: { projectId, versionNo: set.versionNo, basis: set.basis, status: set.status },
    });
  }
}

const setNotFound = (): ProgressCommandError =>
  new ProgressCommandError('notFound', 'The weight set was not found.');

const ISSUE_REFUSALS = {
  PROGRESS_WEIGHT_INCOMPLETE: 'weightIncomplete',
  PROGRESS_WEIGHT_NOT_POSITIVE: 'weightNotPositive',
  PROGRESS_WEIGHT_SUM_INVALID: 'weightSumInvalid',
} as const satisfies Record<WeightIssue['code'], string>;

function issueError(issue: WeightIssue): ProgressCommandError {
  return new ProgressCommandError(
    ISSUE_REFUSALS[issue.code],
    `The weights under ${issue.parentCode} cannot be activated.`,
  );
}

/** The same weights on the same tree give the same hash (design §2.2, check 4). */
function treeHash(tree: WbsTree, weights: ReadonlyMap<string, number>): string {
  const lines = tree.preorder.map((id) => [
    id,
    tree.nodes.get(id)?.parentId ?? null,
    weights.get(id) ?? null,
  ]);
  return createHash('sha256').update(JSON.stringify(lines)).digest('hex');
}

export function toWeightSet(set: WeightSetRow): WeightSet {
  return {
    id: set.id,
    versionNo: set.versionNo,
    status: set.status as WeightSet['status'],
    basis: set.basis as WeightSet['basis'],
    activatedAt: set.activatedAt?.toISOString() ?? null,
    rowVersion: set.rowVersion,
  };
}
