/** What the approval engine holds about an item's rounds: comments, and the caller's open step. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { StoredRound } from '../closeout-item.repository.js';
import type { ReviewEngine } from './closeout-review.js';

export interface ReviewReading {
  readonly commentOf: (round: StoredRound) => string | null;
  /** The step the caller may decide now, as the decision route wants it; null for everyone else. */
  readonly step: { readonly stepId: string; readonly rowVersion: number } | null;
}

export async function readReview(
  tx: TenantTransaction,
  engine: Pick<ReviewEngine, 'get'>,
  rounds: readonly StoredRound[],
  viewer: { readonly userId: string; readonly orgId: string },
): Promise<ReviewReading> {
  const states = new Map<string, Awaited<ReturnType<ReviewEngine['get']>>['state']>();
  for (const id of new Set(rounds.map((round) => round.reviewInstanceId))) {
    states.set(id, (await engine.get(tx, id)).state);
  }
  const latest = rounds.at(-1);
  const open = latest
    ? states
        .get(latest.reviewInstanceId)
        ?.steps.find(
          (step) =>
            step.status === 'open' &&
            step.candidates.some(
              (one) => one.userId === viewer.userId && one.organisationId === viewer.orgId,
            ),
        )
    : undefined;
  return {
    commentOf: (round) =>
      states
        .get(round.reviewInstanceId)
        ?.decisions.find((decision) => decision.cycle === round.reviewCycle)?.comment ?? null,
    step: open ? { stepId: open.id, rowVersion: open.rowVersion } : null,
  };
}
