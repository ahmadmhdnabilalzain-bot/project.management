import { PROBLEM_CODES } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { TreeService } from '../../project-structure/tree.service.js';
import { requirePlanTree } from '../plan-tree.js';
import { ProgressCommandError } from '../progress.errors.js';
import type { ProgressCaller } from '../progress.service.js';
import type { WeightSetService } from '../weight-set.service.js';
import { workingDaysOf } from '../working-days.js';
import type { BaselineImportRepository, TreeNodeRow } from './import.repository.js';
import { type PlannedNode, type ProgrammePlan, weightsFor } from './programme.js';
import type { WeeklyPlan } from './weekly.js';

export interface WrittenDraft {
  readonly baselineId: string;
  readonly weightSetId?: string;
}

/**
 * Writes a checked file: the WBS nodes through the project structure module, the progress
 * configuration of each leaf, a draft weight set and a draft baseline. The caller holds the plan
 * lock and the transaction.
 */
export class ProgrammeWriter {
  constructor(
    private readonly imports: BaselineImportRepository,
    private readonly wbs: TreeService,
    private readonly weightSets: WeightSetService,
  ) {}

  async programme(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    importId: string,
    plan: ProgrammePlan,
  ): Promise<WrittenDraft> {
    const ids = await this.writeNodes(tx, caller, projectId, plan.nodes);
    const idOf = (node: PlannedNode): string => ids.get(node.key) ?? node.key;
    const key = { tenantId: caller.tenantId, projectId };
    const leaves = plan.nodes.flatMap((node) =>
      node.leaf === null ? [] : [{ node, id: idOf(node), leaf: node.leaf }],
    );
    for (const { id, leaf } of leaves) {
      await this.imports.saveConfig(tx, { ...key, wbsNodeId: id, createdBy: caller.userId }, leaf);
    }
    const set = await this.draftWeights(tx, caller, projectId, importId, plan.nodes, idOf);
    const baselineId = await this.imports.insertBaseline(tx, {
      ...key,
      kind: (await this.imports.hasLockedBaseline(tx, projectId)) ? 'revised' : 'original',
      weightSetId: set,
    });
    const count = await workingDaysOf(
      tx,
      leaves.map((item) => item.leaf),
    );
    await this.imports.insertItems(
      tx,
      leaves.map(({ node, id, leaf }) => ({
        ...key,
        baselineId,
        wbsNodeId: id,
        plannedStart: leaf.plannedStart,
        plannedFinish: leaf.plannedFinish,
        plannedWorkingDays: count(leaf.plannedStart, leaf.plannedFinish),
        effortMilliHours: node.effortMilli === null ? null : BigInt(node.effortMilli),
        totalFloatDays: leaf.totalFloatDays,
        responsibleOrgId: leaf.responsibleOrgId,
      })),
    );
    return { baselineId, weightSetId: set };
  }

  async weekly(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    plan: WeeklyPlan,
  ): Promise<WrittenDraft> {
    const newest = await this.imports.newestBaseline(tx, projectId);
    if (newest === null) {
      throw new ProgressCommandError('noDraftBaseline', 'The project has no draft baseline.');
    }
    if (newest.locked) {
      throw new ProgressCommandError('baselineLocked', `Baseline ${newest.id} is locked.`);
    }
    if (newest.awaiting) {
      throw new ProgressCommandError(
        'baselineAlreadySubmitted',
        `Baseline ${newest.id} is with the consultant.`,
      );
    }
    const baselineId = newest.id;
    await this.imports.replaceWeekPoints(
      tx,
      { tenantId: caller.tenantId, projectId, baselineId },
      plan.points,
    );
    return { baselineId };
  }

  /** Creates or renames each node, parents first. Returns the id of every key of the plan. */
  private async writeNodes(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    nodes: readonly PlannedNode[],
  ): Promise<Map<string, string>> {
    const ctx = { tenantId: caller.tenantId, actorUserId: caller.userId };
    const existing = new Map(
      (await this.imports.nodes(tx, projectId)).map((node) => [node.id, node]),
    );
    const root =
      [...existing.values()].find((node) => node.parentId === null)?.id ??
      (await this.createRoot(tx, ctx, projectId));
    const ids = new Map<string, string>();
    for (const [index, node] of nodes.entries()) {
      if (node.existingId !== null) {
        ids.set(node.key, node.existingId);
        await this.rename(tx, ctx, projectId, node, existing.get(node.existingId));
        continue;
      }
      const parentId = node.parentKey === null ? root : (ids.get(node.parentKey) ?? node.parentKey);
      const created = await this.wbs.createNodeIn(tx, ctx, projectId, {
        parentId,
        nodeType: node.nodeType,
        code: node.code,
        nameEn: node.nameEn,
        nameAr: node.nameAr,
        sortOrder: index,
      });
      ids.set(node.key, created.id);
    }
    return ids;
  }

  private async createRoot(
    tx: TenantTransaction,
    ctx: { tenantId: string; actorUserId: string },
    projectId: string,
  ): Promise<string> {
    const project = await this.imports.project(tx, projectId);
    const root = await this.wbs.createNodeIn(tx, ctx, projectId, {
      parentId: null,
      nodeType: 'project',
      code: project.code ?? 'PROJECT',
      nameEn: project.name.slice(0, 200),
    });
    return root.id;
  }

  /** A name the file changes is changed; an empty Arabic name keeps the one there is. */
  private async rename(
    tx: TenantTransaction,
    ctx: { tenantId: string; actorUserId: string },
    projectId: string,
    node: PlannedNode,
    current: TreeNodeRow | undefined,
  ): Promise<void> {
    if (current === undefined) {
      throw new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'A WBS node is gone.');
    }
    const nameAr = node.nameAr ?? current.nameAr;
    if (current.nameEn === node.nameEn && current.nameAr === nameAr) return;
    await this.wbs.renameNodeIn(
      tx,
      ctx,
      current.id,
      { nameEn: node.nameEn, ...(nameAr === null ? {} : { nameAr }) },
      { projectId, expectedRowVersion: current.rowVersion },
    );
  }

  private async draftWeights(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    importId: string,
    nodes: readonly PlannedNode[],
    idOf: (node: PlannedNode) => string,
  ): Promise<string> {
    const { tree } = await requirePlanTree(tx, projectId);
    const declared = new Map<string, number>();
    const effort = new Map<string, number>();
    for (const node of nodes) {
      if (node.weightBp !== null) declared.set(idOf(node), node.weightBp);
      if (node.leaf !== null && node.effortMilli !== null) effort.set(idOf(node), node.effortMilli);
    }
    const places = tree.preorder.map((id) => ({
      key: id,
      parentKey: tree.nodes.get(id)?.parentId ?? null,
    }));
    const { weights, basis } = weightsFor(places, declared, effort);
    const rows = [...weights].map(([wbsNodeId, weightBp]) => ({
      wbsNodeId,
      weightBp,
      parentNodeId: tree.nodes.get(wbsNodeId)?.parentId ?? null,
    }));
    const set = await this.weightSets.draft(tx, caller, projectId, basis, rows, importId);
    return set.id;
  }
}
