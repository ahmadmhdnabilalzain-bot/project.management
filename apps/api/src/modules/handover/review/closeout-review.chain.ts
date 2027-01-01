import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';

export const CLOSEOUT_REVIEW_TEMPLATE_KEY = '04.closeout_review';
export const CLOSEOUT_REVIEW_STEP_KEY = 'consultantReview';

/** One review by the consultant (design 4.3). Who exactly is decided when the step opens. */
export const DEFAULT_CLOSEOUT_REVIEW_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: CLOSEOUT_REVIEW_STEP_KEY,
        label: { en: 'Consultant review', ar: 'مراجعة الاستشاري' },
        permission: 'closeout:review',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'closeout:review' },
          { outcome: 'revise_and_resubmit', permission: 'closeout:review' },
        ],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
  ],
} as const;

const templates = new TemplateRepository();

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction): Promise<boolean> {
  try {
    const latest = await templates.load(tx, CLOSEOUT_REVIEW_TEMPLATE_KEY);
    return (
      latest.publishedBy === null &&
      (latest.definition.revision ?? 0) < DEFAULT_CLOSEOUT_REVIEW_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** Gives a tenant the product's chain at its first submit, so it never fails for lack of set-up. */
export async function ensureCloseoutReviewChain(
  tx: TenantTransaction,
  tenantId: string,
): Promise<void> {
  if (!(await isDue(tx))) return;
  const lock = `workflow.template:${CLOSEOUT_REVIEW_TEMPLATE_KEY}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: CLOSEOUT_REVIEW_TEMPLATE_KEY,
    definition: DEFAULT_CLOSEOUT_REVIEW_CHAIN,
    publishedBy: null,
  });
}
