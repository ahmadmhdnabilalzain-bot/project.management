import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';

export const CLOSEOUT_REVIEW_TEMPLATE_KEY = '04.closeout_review';
export const CLOSEOUT_WAIVER_TEMPLATE_KEY = '04.closeout_waiver';
export const CLOSEOUT_DUE_DATE_TEMPLATE_KEY = '04.closeout_due_date';

/** One review by the consultant (design 4.3). Who exactly is decided when the step opens. */
export const DEFAULT_CLOSEOUT_REVIEW_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: 'consultantReview',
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

/** The employer's approval of a waiver (design 4.3). */
export const DEFAULT_CLOSEOUT_WAIVER_CHAIN = {
  revision: 1,
  stages: [
    {
      step: {
        key: 'employerApproval',
        label: { en: 'Employer approval', ar: 'اعتماد صاحب العمل' },
        permission: 'closeout:approve',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'closeout:approve' },
          { outcome: 'rejected', permission: 'closeout:approve' },
        ],
        assigneeRule: { kind: 'role', role: 'project_director' },
      },
    },
  ],
} as const;

/** The reviewer of the item answers a request for a new due date. */
export const DEFAULT_CLOSEOUT_DUE_DATE_CHAIN = {
  revision: 1,
  stages: [
    {
      step: {
        key: 'dueDateDecision',
        label: { en: 'New due date', ar: 'تاريخ استحقاق جديد' },
        permission: 'closeout:review',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'closeout:review' },
          { outcome: 'rejected', permission: 'closeout:review' },
        ],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
  ],
} as const;

const CHAINS = {
  [CLOSEOUT_DUE_DATE_TEMPLATE_KEY]: DEFAULT_CLOSEOUT_DUE_DATE_CHAIN,
  [CLOSEOUT_REVIEW_TEMPLATE_KEY]: DEFAULT_CLOSEOUT_REVIEW_CHAIN,
  [CLOSEOUT_WAIVER_TEMPLATE_KEY]: DEFAULT_CLOSEOUT_WAIVER_CHAIN,
};

const templates = new TemplateRepository();

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction, key: keyof typeof CHAINS): Promise<boolean> {
  try {
    const latest = await templates.load(tx, key);
    return latest.publishedBy === null && (latest.definition.revision ?? 0) < CHAINS[key].revision;
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** Gives a tenant the product's chain at its first use, so it never fails for lack of set-up. */
export async function ensureCloseoutChain(
  tx: TenantTransaction,
  tenantId: string,
  key: keyof typeof CHAINS,
): Promise<void> {
  if (!(await isDue(tx, key))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${key}`}, 0))`,
  );
  if (!(await isDue(tx, key))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: key,
    definition: CHAINS[key],
    publishedBy: null,
  });
}
