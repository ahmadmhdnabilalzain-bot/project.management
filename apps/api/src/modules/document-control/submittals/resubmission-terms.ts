/** The date a sent-back submittal has to come again: proposed before a decision, kept after it. */
import { and, desc, eq } from 'drizzle-orm';
import { submittalRevisions } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { DecisionTerms } from '../../platform/workflow/ports.js';
import {
  assertSameDate,
  dateStillAhead,
  proposedResubmission,
  resubmissionDue,
  sendsBack,
} from './domain/resubmission-due.js';
import { answersTheContractor } from './domain/review-chain.js';
import type { SubmittalDays } from './submittal-days.js';

/**
 * The date a decision that names none will fix. Taken once, before the decision, so that the
 * documents the hooks ask for and the record hold one date, whatever the clock does between.
 */
export async function proposedTerms(
  tx: TenantTransaction,
  days: SubmittalDays,
  {
    instanceId,
    stepKey,
    outcome,
  }: { readonly instanceId: string; readonly stepKey: string; readonly outcome: string },
): Promise<string | undefined> {
  if (!answersTheContractor(stepKey) || !sendsBack(outcome)) return undefined;
  const [latest] = await tx
    .select({ kept: submittalRevisions.resubmissionDueOn })
    .from(submittalRevisions)
    .where(eq(submittalRevisions.workflowInstanceId, instanceId))
    .orderBy(desc(submittalRevisions.revisionNo))
    .limit(1);
  const kept = dateStillAhead(latest?.kept ?? null, days.now());
  if (kept !== undefined) return kept;
  return proposedResubmission(await days.calendar(tx), days.now());
}

/** On the revision that was answered, in the decision's transaction. */
export async function keepTerms(
  tx: TenantTransaction,
  days: SubmittalDays,
  terms: DecisionTerms,
): Promise<void> {
  const onThisRound = and(
    eq(submittalRevisions.workflowInstanceId, terms.instanceId),
    eq(submittalRevisions.workflowCycle, terms.cycle),
  );
  const [revision] = await tx
    .select({ kept: submittalRevisions.resubmissionDueOn })
    .from(submittalRevisions)
    .where(onThisRound);
  const kept = dateStillAhead(revision?.kept ?? null, days.now());
  if (kept !== undefined && answersTheContractor(terms.stepKey) && sendsBack(terms.outcome)) {
    assertSameDate(kept, terms.resubmissionDueOn);
    return;
  }
  const due = resubmissionDue(terms, terms.resubmissionDueOn, {
    calendar: await days.calendar(tx),
    now: days.now(),
  });
  if (due === null) return;
  const updated = await tx
    .update(submittalRevisions)
    .set({ resubmissionDueOn: due })
    .where(onThisRound)
    .returning({ id: submittalRevisions.id });
  if (updated.length !== 1) throw new Error(`No revision runs on instance ${terms.instanceId}.`);
}
