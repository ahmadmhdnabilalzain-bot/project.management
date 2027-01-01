import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';

export const PTW_TEMPLATE_KEY = '04.ptw';

/** Issue, then authorise for the types that need a second person (design 04-hse-core §5). */
export const DEFAULT_PTW_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: 'issue',
        label: { en: 'Issue', ar: 'إصدار التصريح' },
        permission: 'ptw:issue',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: ['approved', 'revise_and_resubmit'],
        assigneeRule: { kind: 'role', role: 'permit_issuer' },
      },
    },
    {
      step: {
        key: 'authorise',
        label: { en: 'Authorisation', ar: 'اعتماد التصريح' },
        permission: 'ptw:authorise',
        when: { eq: ['facts.twoRole', true] },
        constraints: { actorNot: ['instance.submitter', 'step:issue.actor'] },
        outcomes: ['approved', 'revise_and_resubmit'],
        assigneeRule: { kind: 'role', role: 'permit_authoriser' },
      },
    },
  ],
} as const;

const templates = new TemplateRepository();

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction): Promise<boolean> {
  try {
    const latest = await templates.load(tx, PTW_TEMPLATE_KEY);
    return (
      latest.publishedBy === null && (latest.definition.revision ?? 0) < DEFAULT_PTW_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** Gives a tenant the product's chain at its first submit, so it never fails for lack of set-up. */
export async function ensurePermitChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  if (!(await isDue(tx))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${PTW_TEMPLATE_KEY}`}, 0))`,
  );
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: PTW_TEMPLATE_KEY,
    definition: DEFAULT_PTW_CHAIN,
    publishedBy: null,
  });
}
