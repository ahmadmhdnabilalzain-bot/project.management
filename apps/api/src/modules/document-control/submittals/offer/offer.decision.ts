/** What a decision records of the offer it answers, in the decision's transaction. */
import { and, eq } from 'drizzle-orm';
import { submittalRevisions } from '../../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';
import type { DecisionTerms } from '../../../platform/workflow/ports.js';
import { isConsultantStep } from '../domain/review-chain.js';
import { SUBMITTAL_ERROR_REASONS, SubmittalError } from '../submittal.errors.js';
import { compare, COMPARISON_RULES_VERSION, resultOf } from './domain/comparison.js';
import { answerProblem, type AnswerProblem } from './domain/decision.js';
import { keepAcceptedEqual, keepSnapshot, offerOfRevision } from './offer.repository.js';
import { requirementsOf } from './offer.requirements.js';

const APPROVALS: ReadonlySet<string> = new Set(['approved', 'approved_with_comments']);

const notAsked = (path: string) =>
  new RequestValidationError([{ path, message: 'NOT_ASKED_FOR_THIS_STEP' }]);

const refusal = (problem: AnswerProblem) =>
  problem.kind === 'not_asked'
    ? notAsked(problem.path)
    : new SubmittalError(
        SUBMITTAL_ERROR_REASONS.comparisonReasonRequired,
        `Give a reason for each mandatory requirement that is not met: ${problem.clauses.join(', ')}.`,
      );

/** Only the consultant's answer on a round with an offer asks or takes anything. */
export async function recordOfferDecision(
  tx: TenantTransaction,
  terms: DecisionTerms,
): Promise<void> {
  const reasons = terms.answers?.clauseReasons ?? [];
  const acceptEqual = terms.answers?.acceptEqual === true;
  const answered = reasons.length > 0 || acceptEqual;
  const nothingToRecord = () => {
    if (answered) throw notAsked(reasons.length > 0 ? 'clauseReasons' : 'acceptEqual');
  };
  if (!isConsultantStep(terms.stepKey)) {
    nothingToRecord();
    return;
  }
  const [revision] = await tx
    .select()
    .from(submittalRevisions)
    .where(
      and(
        eq(submittalRevisions.workflowInstanceId, terms.instanceId),
        eq(submittalRevisions.workflowCycle, terms.cycle),
      ),
    );
  if (revision === undefined) throw new Error(`No revision runs on instance ${terms.instanceId}.`);
  const found = await offerOfRevision(tx, revision.id);
  if (found === null) {
    nothingToRecord();
    return;
  }
  const { tenantId, projectId, id: submittalRevisionId } = revision;
  const { systemId, requirementRevisionId } = found.stored;
  const requirements = await requirementsOf(tx, projectId, systemId, requirementRevisionId);
  if (requirementRevisionId === null || requirements === null) {
    throw new Error(`The offer of revision ${submittalRevisionId} has no pinned requirements.`);
  }
  const result = resultOf(compare(requirements.body, found.offer));
  const problem = answerProblem(
    { approves: APPROVALS.has(terms.outcome), clauses: requirements.body.clauses, result },
    { reasons, acceptEqual },
  );
  if (problem !== null) throw refusal(problem);
  const { userId, organisationId } = terms.actor;
  await keepSnapshot(tx, {
    tenantId,
    projectId,
    submittalRevisionId,
    stepId: terms.stepId,
    comparison: result,
    reasons: [...reasons],
    acceptedEqual: acceptEqual,
    rulesVersion: COMPARISON_RULES_VERSION,
    decidedBy: userId,
  });
  const { maker, model } = found.offer;
  if (acceptEqual && maker !== null) {
    await keepAcceptedEqual(tx, {
      tenantId,
      projectId,
      ownerOrgId: organisationId,
      systemId,
      maker,
      model,
      submittalRevisionId,
      acceptedBy: userId,
    });
  }
}
