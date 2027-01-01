/** The date a sent-back submittal has to come again: proposed before a decision, kept after it. */
import { and, eq } from 'drizzle-orm';
import { submittalRevisions } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { DecisionTerms } from '../../platform/workflow/ports.js';
import { proposedResubmission, resubmissionDue, sendsBack } from './domain/resubmission-due.js';
import type { SubmittalDays } from './submittal-days.js';

/**
 * The date a decision that names none will fix. Taken once, before the decision, so that the
 * documents the hooks ask for and the record hold one date, whatever the clock does between.
 */
export async function proposedTerms(
  tx: TenantTransaction,
  days: SubmittalDays,
  { stepKey, outcome }: { readonly stepKey: string; readonly outcome: string },
): Promise<string | undefined> {
  if (stepKey !== 'consultantReview' || !sendsBack(outcome)) return undefined;
  return proposedResubmission(await days.calendar(tx), days.now());
}

/** On the revision that was answered, in the decision's transaction. */
export async function keepTerms(
  tx: TenantTransaction,
  days: SubmittalDays,
  terms: DecisionTerms,
): Promise<void> {
  const due = resubmissionDue(terms, terms.resubmissionDueOn, {
    calendar: await days.calendar(tx),
    now: days.now(),
  });
  if (due === null) return;
  const updated = await tx
    .update(submittalRevisions)
    .set({ resubmissionDueOn: due })
    .where(
      and(
        eq(submittalRevisions.workflowInstanceId, terms.instanceId),
        eq(submittalRevisions.workflowCycle, terms.cycle),
      ),
    )
    .returning({ id: submittalRevisions.id });
  if (updated.length !== 1) throw new Error(`No revision runs on instance ${terms.instanceId}.`);
}
