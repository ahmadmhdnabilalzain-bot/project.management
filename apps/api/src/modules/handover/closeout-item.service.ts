/**
 * The handover package (`docs/design/handover-and-taking-over.md` section 2): the items, who
 * provides them and whether they apply. Submitting is `closeout-submission.service.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
  type ListCloseoutItemsQuery,
  type CloseoutApplicability,
  type CloseoutItemDetail,
  type CloseoutItemList,
  type CreateCloseoutItem,
  type GenerateCloseoutItemsResult,
  type UpdateCloseoutItem,
} from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import { actingMainContractor } from '../../platform/parties/acting-main-contractor.js';
import { itemContext } from './closeout-item.context.js';
import {
  assertCompanies,
  assertNotItsOwnJudge,
  assertStillCounts,
  mayCreateSomewhere,
  mayGenerate,
  isRepair,
  titlesAfter,
} from './closeout-item.guards.js';
import { describeDetail, describeItem, type DescribeContext } from './closeout-item.describe.js';
import { type ReviewEngine, withdrawPendingReview } from './review/closeout-review.js';
import { withdrawPendingDueRequest } from './review/closeout-due-request.js';
import { withdrawPendingWaiver } from './review/closeout-waiver.js';
import { CLOSEOUT_ITEM_CURSOR } from './closeout-item.cursor.js';
import * as repository from './closeout-item.repository.js';
import type { StoredItem } from './closeout-item.repository.js';
import { STANDARD_ITEMS } from './domain/checklist.js';
import { isEditable, mayWriteItem } from './domain/item-rules.js';
import type { HandoverAccess, HandoverCaller } from './handover.access.js';
import { noteHandover } from './handover.audit.js';
import {
  handoverForbidden,
  handoverNotFound,
  itemNotEditable,
  noContractor,
} from './handover.errors.js';
import { holdCertification } from './handover.gate-lock.js';
import { closeoutItem, CLOSEOUT_ITEM_RECORD_TYPE } from './persistence/schema.js';

export const CLOSEOUT_SERIES = 'CLO';

export interface CloseoutItemDependencies {
  readonly access: Pick<HandoverAccess, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly engine: ReviewEngine;
  readonly clock: Clock;
  readonly cursors: Pick<CursorSigner, 'encode' | 'decode'>;
}

export class CloseoutItemService {
  constructor(private readonly deps: CloseoutItemDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: HandoverCaller,
    { limit, cursor }: ListCloseoutItemsQuery,
  ): Promise<CloseoutItemList> {
    await this.deps.access.require(tx, caller, 'closeout:view');
    const context = await this.context(tx, caller);
    const bound = {
      tenantId: caller.principal.tenantId,
      filters: { projectId: caller.projectId },
    };
    const after =
      cursor === undefined
        ? undefined
        : this.deps.cursors.decode(CLOSEOUT_ITEM_CURSOR, bound, cursor).ref;
    // One more than the page holds, to know whether another follows.
    const items = await repository.listItems(tx, limit + 1, after);
    const last = items.length > limit ? items[limit - 1] : undefined;
    return {
      data: items.slice(0, limit).map((item) => describeItem(item, context)),
      page: {
        limit,
        nextCursor:
          last === undefined
            ? null
            : this.deps.cursors.encode(CLOSEOUT_ITEM_CURSOR, bound, { ref: last.ref }),
      },
      mayCreate: mayCreateSomewhere(this.deps.access, caller),
      worksTakenOver: context.viewer.worksTakenOver,
      mayGenerate: mayGenerate(
        this.deps.access,
        caller,
        context.viewer,
        await actingMainContractor(tx, caller.projectId, caller.principal.orgId),
      ),
    };
  }

  async get(
    tx: TenantTransaction,
    caller: HandoverCaller,
    itemId: string,
  ): Promise<CloseoutItemDetail> {
    await this.deps.access.require(tx, caller, 'closeout:view');
    const item = await repository.findItem(tx, itemId);
    if (item === undefined) throw handoverNotFound();
    return describeDetail(tx, item, await this.context(tx, caller), this.deps.engine);
  }

  async create(
    tx: TenantTransaction,
    caller: HandoverCaller,
    input: CreateCloseoutItem,
  ): Promise<CloseoutItemDetail> {
    await this.deps.access.require(tx, caller, 'closeout:create', {
      disciplineCode: input.disciplineCode,
    });
    // Before the context: a certification under way has finished, or waits for this write.
    await holdCertification(tx, caller);
    const context = await this.context(tx, caller);
    const providerOrgId = input.providerOrgId ?? (await this.defaultProvider(tx, caller));
    assertCompanies(context.companies, { ...input, providerOrgId });
    if (!mayWriteItem(context.viewer, providerOrgId)) throw handoverForbidden();
    const required = input.required ?? true;
    assertStillCounts(context.viewer, required);
    // Whether an item counts before the taking over is the employer side's to say.
    if (!required && !context.viewer.worksTakenOver) {
      await this.deps.access.require(tx, caller, 'closeout:approve', {
        ownerOrgId: providerOrgId,
        disciplineCode: input.disciplineCode ?? null,
      });
    }
    assertNotItsOwnJudge(
      context.viewer,
      { reviewerOrgId: input.reviewerOrgId ?? undefined, dueOn: input.dueOn ?? undefined },
      { reviewerOrgId: context.companies.defaultReviewer(), dueOn: null },
    );
    this.deps.moneyGuard.checkAll({
      titleEn: input.titleEn ?? undefined,
      titleAr: input.titleAr ?? undefined,
      systemLabel: input.systemLabel ?? undefined,
    });
    const id = await this.insert(tx, caller, {
      category: input.category,
      titleEn: input.titleEn ?? null,
      titleAr: input.titleAr ?? null,
      systemLabel: input.systemLabel ?? null,
      disciplineCode: input.disciplineCode ?? null,
      ownerOrgId: providerOrgId,
      namedOrgId: input.namedOrgId ?? null,
      reviewerOrgId: input.reviewerOrgId ?? context.companies.defaultReviewer(),
      dueOn: input.dueOn ?? null,
      required,
    });
    await this.note(tx, caller, 'closeout_item.created', id);
    return this.reread(tx, id, context);
  }

  /** The standard items the package does not have yet, provided by the main contractor. */
  async generate(
    tx: TenantTransaction,
    caller: HandoverCaller,
  ): Promise<GenerateCloseoutItemsResult> {
    await this.deps.access.require(tx, caller, 'closeout:create');
    await holdCertification(tx, caller);
    const context = await this.context(tx, caller);
    assertStillCounts(context.viewer, true);
    const providerOrgId = await this.defaultProvider(tx, caller);
    if (!mayWriteItem(context.viewer, providerOrgId)) throw handoverForbidden();
    await repository.lockChecklist(tx, caller.projectId);
    const existing = await repository.existingStandardKeys(tx);
    const missing = STANDARD_ITEMS.filter((item) => !existing.has(item.key));
    for (const standard of missing) {
      const id = await this.insert(tx, caller, {
        category: standard.key,
        standardKey: standard.key,
        titleEn: standard.titleEn,
        titleAr: standard.titleAr,
        ownerOrgId: providerOrgId,
        reviewerOrgId: context.companies.defaultReviewer(),
      });
      await this.note(tx, caller, 'closeout_item.generated', id);
    }
    return { created: missing.length, existing: STANDARD_ITEMS.length - missing.length };
  }

  async update(
    tx: TenantTransaction,
    caller: HandoverCaller,
    itemId: string,
    input: UpdateCloseoutItem,
    expectedRowVersion: number,
  ): Promise<CloseoutItemDetail> {
    if (input.required !== undefined) await holdCertification(tx, caller);
    const item = await this.lockSeen(tx, caller, itemId, expectedRowVersion);
    const context = await this.context(tx, caller);
    const { required, providerOrgId, ...fields } = input;
    const moves = providerOrgId !== undefined && providerOrgId !== item.ownerOrgId;
    // The host repairs an item a company can no longer serve, and changes nothing else with it.
    const repair = caller.principal.hostTenant === true && isRepair(context.companies, item, input);
    // Saying only whether an item counts is an approval, not an edit of it.
    const counts = required !== undefined && required !== item.required;
    const onlyCounts = Object.keys(input).every((key) => key === 'required') && counts;
    if (!onlyCounts) {
      await this.deps.access.require(tx, caller, repair ? 'closeout:admin' : 'closeout:edit', item);
    }
    // A limited person moves an item only into a discipline they hold.
    if (fields.disciplineCode !== undefined && fields.disciplineCode !== item.disciplineCode) {
      await this.deps.access.require(tx, caller, 'closeout:edit', {
        ownerOrgId: item.ownerOrgId,
        disciplineCode: fields.disciplineCode,
      });
    }
    if (!mayWriteItem(context.viewer, item.ownerOrgId)) throw handoverForbidden();
    // A reviewer that can no longer review leaves the item waiting for nobody: the host's change
    // of reviewer takes it back to its provider, who submits it again.
    const takenBack = repair && item.status === 'in_review' && fields.reviewerOrgId !== undefined;
    if (!isEditable(item.status) && !takenBack) throw itemNotEditable();
    assertNotItsOwnJudge(context.viewer, fields, item);
    // Whether an item counts towards handover is the employer side's to say.
    if (counts) {
      assertStillCounts(context.viewer, required);
      await this.deps.access.require(tx, caller, 'closeout:approve', item);
    }
    if (moves) {
      // Its rounds are that company's submissions, unless it is gone and cannot send more.
      if (item.currentRoundNo > 0 && !repair) throw itemNotEditable();
      if (!mayWriteItem(context.viewer, providerOrgId)) throw handoverForbidden();
    }
    assertCompanies(context.companies, { ...fields, providerOrgId });
    const { titleEn, titleAr } = titlesAfter(item, fields);
    this.deps.moneyGuard.checkAll({
      titleEn: titleEn ?? undefined,
      titleAr: titleAr ?? undefined,
      systemLabel: fields.systemLabel ?? undefined,
    });
    const at = this.deps.clock.now();
    if (takenBack) await withdrawPendingReview(tx, this.deps.engine, item.id, at);
    await this.write(tx, caller, item.id, {
      ...fields,
      ...(takenBack ? { status: 'draft' as const } : {}),
      ...(providerOrgId === undefined ? {} : { ownerOrgId: providerOrgId }),
      ...(required === undefined ? {} : { required }),
    });
    if (fields.dueOn !== undefined && fields.dueOn !== item.dueOn) {
      await repository.recordDueMove(tx, caller, item, fields.dueOn, at);
    }
    // A date that was moved, or a provider that was changed, answers what was asked.
    if (moves || (fields.dueOn !== undefined && fields.dueOn !== item.dueOn)) {
      await withdrawPendingDueRequest(tx, this.deps.engine, item.id, at);
    }
    await this.note(tx, caller, 'closeout_item.updated', item.id, {
      fields: Object.keys(input),
      ...(fields.disciplineCode === undefined || fields.disciplineCode === item.disciplineCode
        ? {}
        : { discipline: { from: item.disciplineCode, to: fields.disciplineCode } }),
      ...(moves ? { provider: { from: item.ownerOrgId, to: providerOrgId } } : {}),
      ...(takenBack ? { reviewWithdrawn: true } : {}),
    });
    return this.reread(tx, item.id, context);
  }

  async setApplicability(
    tx: TenantTransaction,
    caller: HandoverCaller,
    itemId: string,
    input: CloseoutApplicability,
    expectedRowVersion: number,
  ): Promise<CloseoutItemDetail> {
    await holdCertification(tx, caller);
    const item = await this.lockSeen(tx, caller, itemId, expectedRowVersion);
    await this.deps.access.require(tx, caller, 'closeout:approve', item);
    const allowed = input.applies ? item.status === 'not_applicable' : isEditable(item.status);
    if (!allowed) throw itemNotEditable();
    if (input.applies) {
      const { viewer } = await this.context(tx, caller);
      assertStillCounts(viewer, item.required);
    }
    if (!input.applies) {
      this.deps.moneyGuard.checkAll({ reason: input.reason });
      const now = this.deps.clock.now();
      await withdrawPendingWaiver(tx, this.deps.engine, item.id, now);
      await withdrawPendingDueRequest(tx, this.deps.engine, item.id, now);
    }
    await this.write(
      tx,
      caller,
      item.id,
      input.applies
        ? { status: 'draft', notApplicableReason: null }
        : { status: 'not_applicable', notApplicableReason: input.reason },
    );
    const action = input.applies ? 'closeout_item.restored' : 'closeout_item.not_applicable';
    await this.note(tx, caller, action, item.id, input.applies ? {} : { reason: input.reason });
    return this.reread(tx, item.id, await this.context(tx, caller));
  }

  private context(tx: TenantTransaction, caller: HandoverCaller): Promise<DescribeContext> {
    return itemContext(tx, caller, this.deps.access, this.deps.clock);
  }

  /** The caller's own company when it is a contractor, else the longest appointed main one. */
  private async defaultProvider(tx: TenantTransaction, caller: HandoverCaller): Promise<string> {
    const found = await actingMainContractor(tx, caller.projectId, caller.principal.orgId);
    if (found === null) throw noContractor();
    return found;
  }

  private async insert(
    tx: TenantTransaction,
    caller: HandoverCaller,
    values: Omit<
      typeof closeoutItem.$inferInsert,
      'id' | 'tenantId' | 'projectId' | 'ref' | 'createdBy' | 'updatedBy'
    >,
  ): Promise<string> {
    const id = randomUUID();
    const { formatted } = await this.deps.numbering.allocateNumber(tx, {
      projectId: caller.projectId,
      series: CLOSEOUT_SERIES,
    });
    await tx.insert(closeoutItem).values({
      ...values,
      id,
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      ref: formatted,
      createdBy: caller.principal.userId,
      updatedBy: caller.principal.userId,
    });
    return id;
  }

  private async write(
    tx: TenantTransaction,
    caller: HandoverCaller,
    itemId: string,
    values: Partial<typeof closeoutItem.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(closeoutItem)
      .set({ ...values, updatedBy: caller.principal.userId, updatedAt: this.deps.clock.now() })
      .where(eq(closeoutItem.id, itemId));
  }

  /** Locked first: of two writers, the second waits and then sees the first's version. */
  private async lockSeen(
    tx: TenantTransaction,
    caller: HandoverCaller,
    itemId: string,
    expectedRowVersion: number,
  ): Promise<StoredItem> {
    await this.deps.access.require(tx, caller, 'closeout:view');
    const item = await repository.findItem(tx, itemId, { lock: true });
    if (item === undefined) throw handoverNotFound();
    if (item.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, item.rowVersion);
    }
    return item;
  }

  private note(
    tx: TenantTransaction,
    caller: HandoverCaller,
    action: string,
    id: string,
    detail?: Readonly<Record<string, unknown>>,
  ): Promise<unknown> {
    const record = { type: CLOSEOUT_ITEM_RECORD_TYPE, id };
    return noteHandover(this.deps.audit, tx, caller, action, record, detail);
  }

  private async reread(
    tx: TenantTransaction,
    itemId: string,
    context: DescribeContext,
  ): Promise<CloseoutItemDetail> {
    const item = await repository.findItem(tx, itemId);
    if (item === undefined) throw new Error(`Item ${itemId} cannot be read back.`);
    return describeDetail(tx, item, context, this.deps.engine);
  }
}
