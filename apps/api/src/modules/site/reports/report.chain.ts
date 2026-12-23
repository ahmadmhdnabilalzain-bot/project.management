import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';

export const DSR_RECORD_TYPE = 'daily_site_report';
export const DSR_TEMPLATE_KEY = '03.dsr_countersign';

/**
 * The product's chain (design 03 section 4.2): the reporting company's project manager looks first
 * unless the sender could have, then the consultant counter-signs or sends it back. No decision is
 * ever taken because a date passed. The design's signature on the counter-signature waits for a
 * signable registration of the report.
 */
export const DEFAULT_DSR_CHAIN = {
  revision: 1,
  stages: [
    {
      step: {
        key: 'contractorReview',
        label: { en: 'Contractor review', ar: 'مراجعة المقاول' },
        permission: 'dsr:review',
        constraints: { actorNot: ['instance.submitter'] },
        when: { eq: ['facts.submitterCanReview', false] },
        outcomes: ['approved', 'revise_and_resubmit'],
        assigneeRule: { kind: 'role', role: 'project_manager' },
        sla: { due: { unit: 'working_days', amount: 1 } },
      },
    },
    {
      step: {
        key: 'countersign',
        label: { en: 'Consultant counter-signature', ar: 'توقيع الاستشاري' },
        permission: 'dsr:approve',
        outcomes: [
          { outcome: 'approved', permission: 'dsr:approve' },
          { outcome: 'revise_and_resubmit', permission: 'dsr:review' },
        ],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
        sla: { due: { unit: 'working_days', amount: 2 } },
      },
    },
  ],
};

const templates = new TemplateRepository();

/** The product default is given while the tenant has none, or an older one of the product's own. */
async function isDue(tx: TenantTransaction): Promise<boolean> {
  try {
    const latest = await templates.load(tx, DSR_TEMPLATE_KEY);
    return (
      latest.publishedBy === null && (latest.definition.revision ?? 0) < DEFAULT_DSR_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** A tenant gets the chain at its first report sent, so that sending never fails for lack of set-up. */
export async function ensureDsrChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  if (!(await isDue(tx))) return;
  // The same lock `publish` takes: two sends must not publish two versions.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${DSR_TEMPLATE_KEY}`}, 0))`,
  );
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: DSR_TEMPLATE_KEY,
    definition: DEFAULT_DSR_CHAIN,
    publishedBy: null,
  });
}
