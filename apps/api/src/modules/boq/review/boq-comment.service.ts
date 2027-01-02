/**
 * The resubmission gate's comments (U-46): a reviewer raises them on the revision under review,
 * the company that owns the bill answers each, and whoever raised it accepts the answer or sends it
 * back. Neither a comment nor an answer is put in a log or in the audit.
 */
import { randomUUID } from 'node:crypto';
import {
  boqAnswerWithoutAmountsSchema,
  type BoqComment,
  type BoqCommentAction,
  type BoqCommentList,
  type RaiseBoqComment,
} from '@pm/contracts';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { BoqAccess, BoqCaller } from '../boq.access.js';
import { type BoqAudit, noteBill } from '../boq.audit.js';
import {
  boqAnswerHasAmount,
  boqCommentNotFound,
  boqCommentTurn,
  boqForbidden,
  boqItemNotFound,
  boqRevisionNotSubmitted,
} from '../boq.errors.js';
import * as bills from '../boq.repository.js';
import type { BoqService } from '../boq.service.js';
import * as repository from './boq-comment.repository.js';

export interface BoqCommentDependencies {
  readonly bills: BoqService;
  readonly access: Pick<BoqAccess, 'may' | 'require'>;
  readonly audit: BoqAudit;
  readonly clock: Clock;
}

type Found = bills.BillWithRevision;

export class BoqCommentService {
  constructor(private readonly deps: BoqCommentDependencies) {}

  async list(tx: TenantTransaction, caller: BoqCaller, billId: string): Promise<BoqCommentList> {
    const found = await this.deps.bills.read(tx, caller, billId, 'boq:view');
    const comments = await repository.commentsOf(tx, billId, this.readsPrices(caller));
    return { comments: await this.views(tx, caller, found, comments) };
  }

  async raise(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    input: RaiseBoqComment,
  ): Promise<BoqComment> {
    const found = await this.deps.bills.read(tx, caller, billId, 'boq:view', { lock: true });
    const { bill, revision } = found;
    if (bill.ownerOrgId === caller.principal.orgId || !this.reviews(caller)) throw boqForbidden();
    // The consultant sees no price, so it says nothing about one.
    if (input.onPrice && !this.readsPrices(caller)) throw boqForbidden();
    if (revision.status !== 'submitted') throw boqRevisionNotSubmitted();
    let lineageId: string | null = null;
    if (input.itemId !== null) {
      const item = await bills.findItem(tx, revision.id, input.itemId);
      if (item === undefined) throw boqItemNotFound();
      lineageId = item.lineageId;
    }
    const id = randomUUID();
    const { tenantId, userId, orgId } = caller.principal;
    await repository.insertComment(tx, input.onPrice, {
      id,
      tenantId,
      projectId: caller.projectId,
      billId,
      revisionId: revision.id,
      contractId: bill.contractId,
      lineageId,
      body: input.body,
      raisedByOrgId: orgId,
      raisedBy: userId,
      raisedAt: this.deps.clock.now(),
    });
    await noteBill(this.deps.audit, tx, caller, 'boq.comment_raised', billId, { commentId: id });
    return this.view(tx, caller, found, id);
  }

  async answer(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    commentId: string,
    answer: string,
    expectedRowVersion: number,
  ): Promise<BoqComment> {
    const { found, comment } = await this.locked(tx, caller, billId, commentId);
    if (found.bill.ownerOrgId !== caller.principal.orgId) throw boqForbidden();
    await this.deps.access.require(tx, caller, 'boq:edit');
    this.assertTurn(comment, 'open', expectedRowVersion);
    // The consultant reads the answer to its comment, so that answer holds no amount.
    if (!comment.onPrice && !boqAnswerWithoutAmountsSchema.safeParse({ answer }).success) {
      throw boqAnswerHasAmount();
    }
    await repository.updateComment(tx, comment, {
      status: 'answered',
      answer,
      answeredBy: caller.principal.userId,
      answeredAt: this.deps.clock.now(),
    });
    await noteBill(this.deps.audit, tx, caller, 'boq.comment_answered', billId, { commentId });
    return this.view(tx, caller, found, commentId);
  }

  async decide(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    commentId: string,
    accepted: boolean,
    expectedRowVersion: number,
  ): Promise<BoqComment> {
    const { found, comment } = await this.locked(tx, caller, billId, commentId);
    if (comment.raisedByOrgId !== caller.principal.orgId || !this.reviews(caller)) {
      throw boqForbidden();
    }
    this.assertTurn(comment, 'answered', expectedRowVersion);
    await repository.updateComment(tx, comment, { status: accepted ? 'closed' : 'open' });
    const action = accepted ? 'boq.comment_closed' : 'boq.comment_reopened';
    await noteBill(this.deps.audit, tx, caller, action, billId, { commentId });
    return this.view(tx, caller, found, commentId);
  }

  private readsPrices(caller: BoqCaller): boolean {
    return this.deps.access.may(caller, 'boq:view_price');
  }

  private reviews(caller: BoqCaller): boolean {
    const { access } = this.deps;
    return access.may(caller, 'boq:review') || access.may(caller, 'boq:approve');
  }

  /** The bill is locked, so that two changes of one comment wait for each other. */
  private async locked(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    commentId: string,
  ) {
    const found = await this.deps.bills.read(tx, caller, billId, 'boq:view', { lock: true });
    const comment = await repository.findComment(tx, billId, commentId, this.readsPrices(caller));
    if (comment === undefined) throw boqCommentNotFound();
    return { found, comment };
  }

  private assertTurn(
    comment: repository.StoredComment,
    status: 'open' | 'answered',
    expectedRowVersion: number,
  ): void {
    if (comment.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, comment.rowVersion);
    }
    if (comment.status !== status) throw boqCommentTurn();
  }

  private async view(
    tx: TenantTransaction,
    caller: BoqCaller,
    found: Found,
    commentId: string,
  ): Promise<BoqComment> {
    const comment = await repository.findComment(
      tx,
      found.bill.id,
      commentId,
      this.readsPrices(caller),
    );
    const [view] = comment === undefined ? [] : await this.views(tx, caller, found, [comment]);
    if (view === undefined) throw new Error(`Comment ${commentId} cannot be read back.`);
    return view;
  }

  private async views(
    tx: TenantTransaction,
    caller: BoqCaller,
    { bill, revision }: Found,
    comments: readonly repository.StoredComment[],
  ): Promise<BoqComment[]> {
    const numbers = await repository.revisionNumbers(tx, bill.id);
    const lineages = comments.flatMap((one) => (one.lineageId === null ? [] : [one.lineageId]));
    const items = new Map(
      (await repository.itemsOfLineages(tx, revision.id, lineages)).map((item) => [
        item.lineageId,
        item,
      ]),
    );
    const isOwner = bill.ownerOrgId === caller.principal.orgId;
    const mayAnswer = isOwner && this.deps.access.may(caller, 'boq:edit');
    const reviews = this.reviews(caller);
    return comments.map((comment) => {
      const item = comment.lineageId === null ? undefined : items.get(comment.lineageId);
      const actions: BoqCommentAction[] = [];
      if (mayAnswer && comment.status === 'open') actions.push('answer');
      const isRaiser = comment.raisedByOrgId === caller.principal.orgId;
      if (isRaiser && reviews && comment.status === 'answered') actions.push('decide');
      return {
        id: comment.id,
        onPrice: comment.onPrice,
        revisionNo: numbers.get(comment.revisionId) ?? revision.revisionNo,
        itemId: item?.id ?? null,
        itemNo: item?.itemNo ?? null,
        body: comment.body,
        status: comment.status as BoqComment['status'],
        answer: comment.answer,
        actions,
        rowVersion: comment.rowVersion,
      };
    });
  }
}
