/**
 * One submission of an item (design section 2.5). Its files cannot be removed or changed after:
 * uploaded attachments have no delete route, and the item takes no more while it is in review.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { CloseoutItemDetail, SubmitCloseoutItem } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AsBuiltDrawingSource } from '../../platform/as-built/as-built-drawings.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { findSharedRecordFiles } from '../attachments/record-files.js';
import { itemContext } from './closeout-item.context.js';
import { describeDetail } from './closeout-item.describe.js';
import { type ReviewEngine, startReview } from './review/closeout-review.js';
import { withdrawPendingDueRequest } from './review/closeout-due-request.js';
import { withdrawPendingWaiver } from './review/closeout-waiver.js';
import * as repository from './closeout-item.repository.js';
import type { StoredItem } from './closeout-item.repository.js';
import { isEditable } from './domain/item-rules.js';
import type { HandoverAccess, HandoverCaller } from './handover.access.js';
import { noteHandover } from './handover.audit.js';
import {
  asBuiltRequired,
  filesRequired,
  handoverForbidden,
  handoverNotFound,
  itemNotEditable,
  noReviewer,
  priceFreeRequired,
} from './handover.errors.js';
import {
  closeoutItem,
  CLOSEOUT_ITEM_RECORD_TYPE,
  closeoutItemRound,
  closeoutItemRoundFile,
} from './persistence/schema.js';

export interface CloseoutSubmissionDependencies {
  readonly access: Pick<HandoverAccess, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly engine: ReviewEngine;
  readonly asBuilt: Pick<AsBuiltDrawingSource, 'published'>;
  readonly clock: Clock;
}

interface Evidence {
  readonly attachmentId: string | null;
  readonly drawingRevisionId: string | null;
  readonly name: string;
  /** What goes into the manifest beside the id: the size, or nothing for a drawing. */
  readonly sizeBytes: number;
}

/** SHA-256 over the files in an order that does not depend on how they were sent. */
export function manifestOf(files: readonly Evidence[]): string {
  const lines = files
    .map((f) => `${f.attachmentId ?? f.drawingRevisionId ?? ''}:${String(f.sizeBytes)}`)
    .sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

export class CloseoutSubmissionService {
  constructor(private readonly deps: CloseoutSubmissionDependencies) {}

  async submit(
    tx: TenantTransaction,
    caller: HandoverCaller,
    itemId: string,
    input: SubmitCloseoutItem,
  ): Promise<CloseoutItemDetail> {
    await this.deps.access.require(tx, caller, 'closeout:view');
    const item = await repository.findItem(tx, itemId, { lock: true });
    if (item === undefined) throw handoverNotFound();
    await this.deps.access.require(tx, caller, 'closeout:submit', item);
    if (item.ownerOrgId !== caller.principal.orgId) throw handoverForbidden();
    if (!isEditable(item.status)) throw itemNotEditable();
    if (!input.priceFreeDeclared) throw priceFreeRequired();
    this.deps.moneyGuard.checkAll({ note: input.note });

    const context = await itemContext(tx, caller, this.deps.access, this.deps.clock);
    const reviewer = context.companies.reviewerFor(item.reviewerOrgId, item.disciplineCode);
    if (reviewer === null) throw noReviewer();
    const files = await this.evidence(tx, caller, item, reviewer, input);

    await withdrawPendingWaiver(tx, this.deps.engine, itemId, context.now);
    await withdrawPendingDueRequest(tx, this.deps.engine, itemId, context.now);

    const roundNo = item.currentRoundNo + 1;
    const roundId = randomUUID();
    const scope = { tenantId: caller.principal.tenantId, projectId: caller.projectId };
    await tx
      .update(closeoutItem)
      .set({
        status: 'in_review',
        currentRoundNo: roundNo,
        reviewerOrgId: reviewer,
        updatedBy: caller.principal.userId,
        updatedAt: context.now,
      })
      .where(eq(closeoutItem.id, itemId));
    const updated = await repository.findItem(tx, itemId);
    if (updated === undefined) throw new Error(`Item ${itemId} cannot be read back.`);
    const review = await startReview(tx, this.deps.engine, {
      actor: {
        userId: caller.principal.userId,
        organisationId: caller.principal.orgId,
        participantId: caller.participantId,
      },
      item: updated,
      previousInstanceId: await repository.lastReviewInstance(tx, itemId),
    });
    await tx.insert(closeoutItemRound).values({
      ...scope,
      id: roundId,
      itemId,
      roundNo,
      submittedBy: caller.principal.userId,
      submittedOrgId: caller.principal.orgId,
      submittedAt: context.now,
      priceFreeDeclared: input.priceFreeDeclared,
      note: input.note ?? null,
      manifestSha256: manifestOf(files),
      reviewInstanceId: review.instanceId,
      reviewCycle: review.cycle,
    });
    await tx.insert(closeoutItemRoundFile).values(
      files.map(({ attachmentId, drawingRevisionId, name }) => ({
        ...scope,
        id: randomUUID(),
        roundId,
        attachmentId,
        drawingRevisionId,
        name,
      })),
    );
    const record = { type: CLOSEOUT_ITEM_RECORD_TYPE, id: itemId };
    await noteHandover(this.deps.audit, tx, caller, 'closeout_item.submitted', record, {
      roundNo,
    });
    const after = await repository.findItem(tx, itemId);
    if (after === undefined) throw new Error(`Item ${itemId} cannot be read back.`);
    return describeDetail(tx, after, context, this.deps.engine);
  }

  /** The files named, each checked to be this item's and clean, and the as-built sheets linked. */
  private async evidence(
    tx: TenantTransaction,
    caller: HandoverCaller,
    item: StoredItem,
    reviewerOrgId: string,
    input: SubmitCloseoutItem,
  ): Promise<Evidence[]> {
    const attachmentIds = [...new Set(input.attachmentIds)];
    const revisionIds = [...new Set(input.drawingRevisionIds)];
    const own = await findSharedRecordFiles(tx, CLOSEOUT_ITEM_RECORD_TYPE, item.id);
    const uploaded = own.filter(
      (file) => file.status === 'clean' && attachmentIds.includes(file.id),
    );
    if (uploaded.length !== attachmentIds.length) throw filesRequired();

    const drawings = await this.deps.asBuilt.published(tx, caller.projectId, revisionIds, {
      originatorOrgId: item.ownerOrgId,
      readerOrgId: reviewerOrgId,
    });
    if (drawings.length !== revisionIds.length) throw asBuiltRequired();
    // Other disciplines' sheets may come along, but never stand in for the item's own.
    const ownDiscipline = drawings.some(
      (d) => item.disciplineCode === null || d.disciplineCode === item.disciplineCode,
    );
    if (item.category === 'as_built_drawing' && !ownDiscipline) throw asBuiltRequired();
    if (uploaded.length + drawings.length === 0) throw filesRequired();
    return [
      ...uploaded.map((file) => ({
        attachmentId: file.id,
        drawingRevisionId: null,
        name: file.name,
        sizeBytes: file.sizeBytes,
      })),
      ...drawings.map((drawing) => ({
        attachmentId: null,
        drawingRevisionId: drawing.revisionId,
        name: drawing.name,
        sizeBytes: 0,
      })),
    ];
  }
}
