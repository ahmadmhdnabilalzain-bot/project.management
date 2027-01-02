/** How an item and its rounds are told to a caller. */
import type { CloseoutItem, CloseoutItemDetail, CloseoutRound } from '@pm/contracts';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { actionsFor, type ItemViewer } from './domain/item-rules.js';
import type { ProjectCompanies } from './handover.parties.js';
import type { ReviewEngine } from './review/closeout-review.js';
import { readReview } from './review/closeout-review.reader.js';
import { dueRequestsOf } from './review/closeout-due-request.repository.js';
import { waiversOf } from './review/closeout-waiver.repository.js';
import * as repository from './closeout-item.repository.js';
import type { StoredItem } from './closeout-item.repository.js';

export interface DescribeContext {
  readonly companies: ProjectCompanies;
  readonly viewer: ItemViewer;
  readonly now: Date;
}

const DONE: readonly string[] = ['accepted', 'waived', 'not_applicable'];

export function describeItem(item: StoredItem, context: DescribeContext): CloseoutItem {
  const { companies, viewer, now } = context;
  const optional = (id: string | null) => (id === null ? null : companies.named(id));
  // A reviewer that left the project is no longer appointed; the item keeps its id for the record.
  const reviewer =
    item.reviewerOrgId !== null && companies.hasLeft(item.reviewerOrgId)
      ? null
      : item.reviewerOrgId;
  return {
    id: item.id,
    ref: item.ref,
    category: item.category,
    titleEn: item.titleEn,
    titleAr: item.titleAr,
    systemLabel: item.systemLabel,
    disciplineCode: item.disciplineCode,
    provider: companies.named(item.ownerOrgId),
    namedCompany: optional(item.namedOrgId),
    reviewer: optional(reviewer),
    required: item.required,
    status: item.status,
    dueOn: item.dueOn,
    // Today in the UAE: a due date is a civil date there.
    overdue: item.dueOn !== null && !DONE.includes(item.status) && item.dueOn < dubaiDateOf(now),
    currentRoundNo: item.currentRoundNo,
    notApplicableReason: item.notApplicableReason,
    rowVersion: item.rowVersion,
    actions: actionsFor(viewer, item),
  };
}

export async function describeDetail(
  tx: TenantTransaction,
  item: StoredItem,
  context: DescribeContext,
  engine: Pick<ReviewEngine, 'get'>,
): Promise<CloseoutItemDetail> {
  const rounds = await repository.roundsOf(tx, item.id);
  const waivers = await waiversOf(tx, item.id);
  const dueRequests = await dueRequestsOf(tx, item.id);
  const records = { rounds, waivers, dueRequests };
  const review = await readReview(tx, engine, records, context.viewer);
  // What a decider wrote is for the chain: the provider, the reviewer and the sides above them.
  const { orgId } = context.viewer;
  const ofChain = orgId === item.ownerOrgId || context.companies.isClientOrConsultant(orgId);
  const toChain = (comment: string | null) => (ofChain ? comment : null);
  const files = await repository.filesOfRounds(
    tx,
    rounds.map((round) => round.id),
  );
  const told: CloseoutRound[] = rounds.map((round) => ({
    roundNo: round.roundNo,
    submittedBy: context.companies.named(round.submittedOrgId),
    submittedAt: round.submittedAt.toISOString(),
    note: round.note,
    outcome: round.outcome,
    decidedAt: round.decidedAt?.toISOString() ?? null,
    comment: toChain(review.commentOf(round)),
    manifestSha256: round.manifestSha256,
    files: files
      .filter((file) => file.roundId === round.id)
      .map(({ attachmentId, drawingRevisionId, name }) => ({
        attachmentId,
        drawingRevisionId,
        name,
      })),
  }));
  const moves = await repository.dueChangesOf(tx, item.id);
  const dueChanges = moves.map((move) => ({
    from: move.fromOn,
    to: move.toOn,
    changedBy: context.companies.named(move.changedOrgId),
    changedAt: move.changedAt.toISOString(),
  }));
  const reopenings = await repository.reopeningsOf(tx, item.id);
  return {
    ...describeItem(item, context),
    rounds: told,
    dueChanges,
    review: review.review,
    waiverDecision: review.waiver,
    waivers: waivers.map((waiver) => ({
      reason: waiver.reason,
      requestedBy: context.companies.named(waiver.requestedOrgId),
      requestedAt: waiver.requestedAt.toISOString(),
      outcome: waiver.outcome,
      decidedAt: waiver.decidedAt?.toISOString() ?? null,
      comment: toChain(review.waiverCommentOf(waiver)),
    })),
    dueDateDecision: review.dueDate,
    dueRequests: dueRequests.map((request) => ({
      dueOn: request.dueOn,
      reason: request.reason,
      requestedBy: context.companies.named(request.requestedOrgId),
      requestedAt: request.requestedAt.toISOString(),
      outcome: request.outcome,
      decidedAt: request.decidedAt?.toISOString() ?? null,
      comment: toChain(review.dueRequestCommentOf(request)),
    })),
    reopenings: reopenings.map((one) => ({
      roundNo: one.roundNo,
      reason: one.reason,
      reopenedBy: context.companies.named(one.reopenedOrgId),
      reopenedAt: one.reopenedAt.toISOString(),
    })),
  };
}
