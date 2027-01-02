/**
 * The product's chain of review of a bill: the consultant reviews the quantities, then the employer
 * approves (`docs/design/bill-of-quantities.md` section 5). Nothing passes because time has passed.
 */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';

export const BOQ_CHAIN_TEMPLATE = '05.boq_approval';
export const CONSULTANT_STEP = 'consultantReview';
export const EMPLOYER_STEP = 'employerApproval';

const review = (outcome: string) => ({ outcome, permission: 'boq:review' }) as const;
const approve = (outcome: string) => ({ outcome, permission: 'boq:approve' }) as const;

export const DEFAULT_BOQ_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 2,
  stages: [
    {
      step: {
        key: CONSULTANT_STEP,
        label: { en: 'Consultant review', ar: 'مراجعة الاستشاري' },
        permission: 'boq:review',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          review('approved'),
          review('approved_with_comments'),
          review('revise_and_resubmit'),
          review('rejected'),
        ],
        assigneeRule: { kind: 'role', role: 'consultant_quantity_surveyor' },
      },
    },
    {
      step: {
        key: EMPLOYER_STEP,
        label: { en: 'Approval of the employer', ar: 'اعتماد صاحب العمل' },
        permission: 'boq:approve',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [approve('approved'), approve('revise_and_resubmit')],
        assigneeRule: { kind: 'role', role: 'project_director' },
      },
    },
  ],
} as const;

const templates = new TemplateRepository();

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction): Promise<boolean> {
  try {
    const latest = await templates.load(tx, BOQ_CHAIN_TEMPLATE);
    return (
      latest.publishedBy === null && (latest.definition.revision ?? 0) < DEFAULT_BOQ_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** Gives a tenant the product's chain at its first submit, so it never fails for lack of set-up. */
export async function ensureBoqChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  if (!(await isDue(tx))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${BOQ_CHAIN_TEMPLATE}`}, 0))`,
  );
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: BOQ_CHAIN_TEMPLATE,
    definition: DEFAULT_BOQ_CHAIN,
    publishedBy: null,
  });
}
