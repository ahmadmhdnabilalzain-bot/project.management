/** What the approval engine holds about an item's rounds: comments, and the caller's open step. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { StoredRound } from '../closeout-item.repository.js';
import { NO_REVIEW_INSTANCE } from '../persistence/schema.js';
import type { StoredDueRequest } from './closeout-due-request.repository.js';
import type { ReviewEngine } from './closeout-review.js';
import type { StoredWaiver } from './closeout-waiver.repository.js';

/** A step as the decision route wants it. */
export interface DecisionStep {
  readonly stepId: string;
  readonly rowVersion: number;
}

export interface ReviewReading {
  readonly commentOf: (round: StoredRound) => string | null;
  readonly waiverCommentOf: (waiver: StoredWaiver) => string | null;
  /** The steps the caller may decide now; null for everyone else. */
  readonly dueRequestCommentOf: (request: StoredDueRequest) => string | null;
  readonly review: DecisionStep | null;
  readonly dueDate: DecisionStep | null;
  readonly waiver: DecisionStep | null;
}

export async function readReview(
  tx: TenantTransaction,
  engine: Pick<ReviewEngine, 'get'>,
  records: {
    readonly rounds: readonly StoredRound[];
    readonly waivers: readonly StoredWaiver[];
    readonly dueRequests: readonly StoredDueRequest[];
  },
  viewer: { readonly userId: string; readonly orgId: string },
): Promise<ReviewReading> {
  const { rounds, waivers, dueRequests } = records;
  const states = new Map<string, Awaited<ReturnType<ReviewEngine['get']>>['state']>();
  for (const id of new Set(
    [...rounds, ...waivers, ...dueRequests].flatMap((record) => record.reviewInstanceId ?? []),
  )) {
    if (id === NO_REVIEW_INSTANCE) continue;
    states.set(id, (await engine.get(tx, id)).state);
  }
  const openStep = (instanceId: string | undefined): DecisionStep | null => {
    const step = states
      .get(instanceId ?? '')
      ?.steps.find(
        (one) =>
          one.status === 'open' &&
          one.candidates.some(
            (who) => who.userId === viewer.userId && who.organisationId === viewer.orgId,
          ),
      );
    return step ? { stepId: step.id, rowVersion: step.rowVersion } : null;
  };
  const pending = (records: readonly (StoredWaiver | StoredDueRequest)[]) =>
    openStep(records.find((one) => one.outcome === 'pending')?.reviewInstanceId ?? undefined);
  const lastComment = (instanceId: string | null) =>
    states.get(instanceId ?? '')?.decisions.at(-1)?.comment ?? null;
  return {
    commentOf: (round) =>
      states
        .get(round.reviewInstanceId)
        ?.decisions.find((decision) => decision.cycle === round.reviewCycle)?.comment ?? null,
    waiverCommentOf: (waiver) => lastComment(waiver.reviewInstanceId),
    dueRequestCommentOf: (request) => lastComment(request.reviewInstanceId),
    review: openStep(rounds.at(-1)?.reviewInstanceId),
    waiver: pending(waivers),
    dueDate: pending(dueRequests),
  };
}
