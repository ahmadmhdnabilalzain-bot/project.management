import { createHash } from 'node:crypto';
import {
  type Baseline,
  baselineProgrammeLockedV1,
  type BaselineItemPage,
  type BaselineListQuery,
  type BaselinePage,
  type LockBaseline,
} from '@pm/contracts';
import { z } from 'zod';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { lockBaseline } from '../baseline-lock.js';
import type { PlanReader } from '../plan-http.js';
import { lockPlan } from '../plan-tree.js';
import { ProgressCommandError } from '../progress.errors.js';
import type { ProgressRepository } from '../progress.repository.js';
import type { ProgressCaller } from '../progress.service.js';
import type { WeightSetRepository } from '../weight-set.repository.js';
import { workingDaysOf } from '../working-days.js';
import type { BaselineRepository, BaselineRow, DecisionRow } from './baseline.repository.js';

const BASELINE_CURSOR: CursorList<{ versionNo: number }> = {
  name: 'progress.baselines',
  sort: '-versionNo',
  position: z.strictObject({ versionNo: z.number().int() }),
};

const ITEM_CURSOR: CursorList<{ after: string }> = {
  name: 'progress.baseline-items',
  sort: 'wbsNodeId',
  position: z.strictObject({ after: z.uuid() }),
};

export interface BaselineDependencies {
  readonly baselines: BaselineRepository;
  readonly weights: WeightSetRepository;
  readonly participants: ProgressRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly cursors: CursorSigner;
}

type Step = 'submitted' | 'no_objection' | 'returned' | 'acknowledged';

/**
 * A baseline from draft to locked (design §3.2). Every method runs inside the caller's `withScope`
 * transaction; a write takes the project's plan lock first, then the database takes the
 * baseline's. Who may call it is the route's decision.
 */
export class BaselineService {
  constructor(private readonly deps: BaselineDependencies) {}

  async list(
    tx: TenantTransaction,
    reader: PlanReader,
    projectId: string,
    query: BaselineListQuery,
  ): Promise<BaselinePage> {
    const scope = { tenantId: reader.tenantId, filters: { projectId } };
    const before =
      query.cursor === undefined
        ? undefined
        : this.deps.cursors.decode(BASELINE_CURSOR, scope, query.cursor).versionNo;
    const rows = await this.deps.baselines.page(
      tx,
      projectId,
      before,
      query.limit + 1,
      reader.seesDrafts,
    );
    const shown = rows.slice(0, query.limit);
    const data: Baseline[] = [];
    // One after the other: the transaction has one connection.
    for (const row of shown) data.push(await this.view(tx, row));
    const last = shown.at(-1);
    return {
      data,
      page: {
        limit: query.limit,
        nextCursor:
          rows.length > query.limit && last !== undefined
            ? this.deps.cursors.encode(BASELINE_CURSOR, scope, { versionNo: last.versionNo })
            : null,
      },
    };
  }

  async get(
    tx: TenantTransaction,
    reader: PlanReader,
    projectId: string,
    id: string,
  ): Promise<Baseline> {
    return this.view(tx, await this.require(tx, projectId, id, reader.seesDrafts));
  }

  async items(
    tx: TenantTransaction,
    reader: PlanReader,
    projectId: string,
    id: string,
    query: BaselineListQuery,
  ): Promise<BaselineItemPage> {
    const baseline = await this.require(tx, projectId, id, reader.seesDrafts);
    const scope = { tenantId: reader.tenantId, filters: { projectId, baselineId: baseline.id } };
    const after =
      query.cursor === undefined
        ? undefined
        : this.deps.cursors.decode(ITEM_CURSOR, scope, query.cursor).after;
    const rows = await this.deps.baselines.items(tx, baseline.id, after, query.limit + 1);
    const data = rows.slice(0, query.limit);
    const last = data.at(-1);
    return {
      data,
      page: {
        limit: query.limit,
        nextCursor:
          rows.length > query.limit && last !== undefined
            ? this.deps.cursors.encode(ITEM_CURSOR, scope, { after: last.wbsNodeId })
            : null,
      },
    };
  }

  /** Pins the weights in force to the draft and records what exactly was sent. */
  async submit(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
  ): Promise<Baseline> {
    const baseline = await this.openNewest(tx, caller, projectId, id);
    const state = await this.state(tx, baseline.id);
    const weightSetId = await this.activeWeights(tx, projectId);
    const hash = await this.hashOf(tx, id, weightSetId);
    // Sent again only when what was sent has changed, or came back: new weights after a
    // no-objection would otherwise leave a draft that can neither be locked nor sent.
    const waiting = state?.decision === 'submitted' || state?.decision === 'no_objection';
    if (waiting && state.programmeSha256 === hash) {
      throw new ProgressCommandError('baselineAlreadySubmitted', `Baseline ${id} is submitted.`);
    }
    await this.deps.baselines.change(tx, id, { weightSetId });
    await this.decide(tx, caller, projectId, id, 'submitted', hash);
    return this.view(tx, await this.require(tx, projectId, id));
  }

  /** The consultant's answer to what was submitted: no-objection, or back with a reason. */
  async answer(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    answer: {
      readonly decision: 'no_objection' | 'returned';
      /** What the reader was shown. */
      readonly programmeSha256: string;
      readonly comment?: string;
    },
  ): Promise<Baseline> {
    await this.assertMayWrite(tx, caller, projectId);
    await lockPlan(tx, projectId);
    const baseline = await this.require(tx, projectId, id, false);
    if (baseline.lockedAt !== null) throw locked(id);
    if (baseline.versionNo !== (await this.deps.baselines.newestVersion(tx, projectId))) {
      throw new ProgressCommandError('baselineChanged', 'A newer draft replaced this one.');
    }
    const { approverPartyType } = await this.deps.baselines.settings(tx, projectId);
    if (!(await this.deps.baselines.hasPartyType(tx, projectId, caller.orgId, approverPartyType))) {
      throw new ProgressCommandError(
        'notApprover',
        `On this project the ${approverPartyType} answers a submitted programme.`,
      );
    }
    const state = await this.state(tx, id);
    if (state?.decision !== 'submitted') {
      throw new ProgressCommandError('baselineNotSubmitted', `Baseline ${id} is not submitted.`);
    }
    if (state.decidedByOrgId === caller.orgId || state.decidedBy === caller.userId) {
      throw new ProgressCommandError(
        'ownEntry',
        'Your organisation submitted this programme, so another one answers.',
      );
    }
    const hash = await this.hashOf(tx, id, baseline.weightSetId);
    // Sent again since it was read, or different from what was sent.
    if (hash !== state.programmeSha256 || hash !== answer.programmeSha256) throw changed(id);
    await this.decide(tx, caller, projectId, id, answer.decision, hash, answer.comment);
    return this.view(tx, await this.require(tx, projectId, id));
  }

  /**
   * Locks the newest baseline with the calendar of today. From here the plan never moves
   * (RULINGS §29).
   */
  async lock(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
    input: LockBaseline,
  ): Promise<Baseline> {
    const baseline = await this.openNewest(tx, caller, projectId, id);
    const { approvalMode } = await this.deps.baselines.settings(tx, projectId);
    const weightSetId = await this.activeWeights(tx, projectId);
    if (approvalMode === 'approve') {
      const state = await this.state(tx, id);
      if (state?.decision !== 'no_objection') {
        throw new ProgressCommandError('baselineNotApproved', `Baseline ${id} has no answer yet.`);
      }
      // Other weights in force, or other dates, are not what the consultant saw.
      if (
        weightSetId !== baseline.weightSetId ||
        (await this.hashOf(tx, id, weightSetId)) !== state.programmeSha256
      ) {
        throw changed(id);
      }
    }
    const kind = (await this.deps.baselines.hasLocked(tx, projectId)) ? 'revised' : 'original';
    if (kind === 'revised' && input.reason === undefined) {
      throw new ProgressCommandError(
        'baselineReasonRequired',
        'A revised baseline needs a reason.',
      );
    }
    const spans = await this.deps.baselines.itemSpans(tx, id);
    const count = await workingDaysOf(tx, spans);
    await this.deps.baselines.storeWorkingDays(
      tx,
      id,
      spans.map((span) => ({
        id: span.wbsNodeId,
        days: count(span.plannedStart, span.plannedFinish),
      })),
    );
    await this.deps.baselines.change(tx, id, {
      kind,
      weightSetId,
      programmeSha256: await this.hashOf(tx, id, weightSetId),
      reason: input.reason ?? null,
    });
    await lockBaseline(tx, {
      tenantId: caller.tenantId,
      baselineId: id,
      lockedBy: caller.userId,
    });
    await this.record(tx, caller, projectId, id, 'baseline.lock', { kind });
    await this.deps.outbox.emit(tx, baselineProgrammeLockedV1, {
      aggregateId: id,
      aggregateVersion: baseline.versionNo,
      projectId,
      actor: { type: 'user', id: caller.userId },
      payload: { baseline_id: id, version_no: baseline.versionNo, kind },
    });
    return this.view(tx, await this.require(tx, projectId, id));
  }

  /** Receipt, which is not approval (design §11.2). Once per company. */
  async acknowledge(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
  ): Promise<Baseline> {
    await this.assertMayWrite(tx, caller, projectId);
    await lockPlan(tx, projectId);
    const baseline = await this.require(tx, projectId, id, false);
    if (baseline.lockedAt === null) {
      throw new ProgressCommandError('baselineNotLocked', `Baseline ${id} is not locked.`);
    }
    const decisions = await this.deps.baselines.decisions(tx, id);
    if (
      decisions.some(
        (row) => row.decision === 'acknowledged' && row.decidedByOrgId === caller.orgId,
      )
    ) {
      throw new ProgressCommandError('baselineAlreadyAcknowledged', 'Receipt is recorded.');
    }
    await this.decide(tx, caller, projectId, id, 'acknowledged', baseline.programmeSha256 ?? '');
    return this.view(tx, baseline);
  }

  /** The writer's start: may write, holds the plan lock, and `id` is the newest, unlocked. */
  private async openNewest(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    id: string,
  ): Promise<BaselineRow> {
    await this.assertMayWrite(tx, caller, projectId);
    await lockPlan(tx, projectId);
    const baseline = await this.require(tx, projectId, id);
    if (baseline.lockedAt !== null) throw locked(id);
    if (baseline.versionNo !== (await this.deps.baselines.newestVersion(tx, projectId))) {
      throw new ProgressCommandError('baselineChanged', 'A newer draft replaced this one.');
    }
    return baseline;
  }

  /** The last step other than a receipt. */
  private async state(tx: TenantTransaction, id: string): Promise<DecisionRow | undefined> {
    const rows = await this.deps.baselines.decisions(tx, id);
    return rows.filter((row) => row.decision !== 'acknowledged').at(-1);
  }

  private async activeWeights(tx: TenantTransaction, projectId: string): Promise<string> {
    const set = await this.deps.weights.active(tx, projectId);
    if (set === null) {
      throw new ProgressCommandError('baselineNoActiveWeights', 'No weight set is active.');
    }
    return set.id;
  }

  private async hashOf(tx: TenantTransaction, id: string, weightSetId: string): Promise<string> {
    const lines = await this.deps.baselines.content(tx, id);
    return createHash('sha256')
      .update([`weights|${weightSetId}`, ...lines].join('\n'))
      .digest('hex');
  }

  private async decide(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    baselineId: string,
    decision: Step,
    programmeSha256: string,
    comment?: string,
  ): Promise<void> {
    await this.deps.baselines.addDecision(tx, {
      tenantId: caller.tenantId,
      projectId,
      baselineId,
      decision,
      decidedBy: caller.userId,
      decidedByOrgId: caller.orgId,
      comment: comment ?? null,
      programmeSha256,
    });
    await this.record(tx, caller, projectId, baselineId, `baseline.${decision}`, {
      programmeSha256,
    });
  }

  private async record(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    baselineId: string,
    action: string,
    facts: Readonly<Record<string, string>>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'baseline_programme',
      recordId: baselineId,
      after: { projectId, ...facts },
    });
  }

  /** RULINGS §15: a suspended party reads and does not write. */
  private async assertMayWrite(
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
  }

  private async require(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    seesDrafts = true,
  ): Promise<BaselineRow> {
    const row = await this.deps.baselines.find(tx, projectId, id, seesDrafts);
    if (row === null) throw new ProgressCommandError('notFound', 'The baseline was not found.');
    return row;
  }

  private async view(tx: TenantTransaction, row: BaselineRow): Promise<Baseline> {
    const decisions = await this.deps.baselines.decisions(tx, row.id);
    const { approvalMode } = await this.deps.baselines.settings(tx, row.projectId);
    const state = decisions.filter((item) => item.decision !== 'acknowledged').at(-1);
    return {
      id: row.id,
      kind: row.kind as Baseline['kind'],
      versionNo: row.versionNo,
      status:
        row.lockedAt !== null
          ? 'locked'
          : ((state?.decision as Baseline['status'] | undefined) ?? 'draft'),
      lockedAt: row.lockedAt?.toISOString() ?? null,
      reason: row.reason,
      programmeSha256: state?.programmeSha256 ?? null,
      calendarStored: row.hasCalendar,
      approvalMode,
      decisions: decisions.map((item) => ({
        decision: item.decision as Baseline['decisions'][number]['decision'],
        organisationId: item.decidedByOrgId,
        comment: item.comment,
        at: item.decidedAt.toISOString(),
      })),
    };
  }
}

const locked = (id: string): ProgressCommandError =>
  new ProgressCommandError('baselineLocked', `Baseline ${id} is locked.`);

const changed = (id: string): ProgressCommandError =>
  new ProgressCommandError('baselineChanged', `Baseline ${id} changed since it was submitted.`);
