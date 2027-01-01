/** What the approval engine holds about an item's rounds: comments, and the caller's open step. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { StoredRound } from '../closeout-item.repository.js';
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
  readonly review: DecisionStep | null;
  readonly waiver: DecisionStep | null;
}

export async function readReview(
  tx: TenantTransaction,
  engine: Pick<ReviewEngine, 'get'>,
  records: { readonly rounds: readonly StoredRound[]; readonly waivers: readonly StoredWaiver[] },
  viewer: { readonly userId: string; readonly orgId: string },
): Promise<ReviewReading> {
  const { rounds, waivers } = records;
  const states = new Map<string, Awaited<ReturnType<ReviewEngine['get']>>['state']>();
  for (const id of new Set(
    [...rounds, ...waivers].flatMap((record) => record.reviewInstanceId ?? []),
  )) {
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
  return {
    commentOf: (round) =>
      states
        .get(round.reviewInstanceId)
        ?.decisions.find((decision) => decision.cycle === round.reviewCycle)?.comment ?? null,
    waiverCommentOf: (waiver) =>
      states.get(waiver.reviewInstanceId ?? '')?.decisions.at(-1)?.comment ?? null,
    review: openStep(rounds.at(-1)?.reviewInstanceId),
    waiver: openStep(
      waivers.find((waiver) => waiver.outcome === 'pending')?.reviewInstanceId ?? undefined,
    ),
  };
}
