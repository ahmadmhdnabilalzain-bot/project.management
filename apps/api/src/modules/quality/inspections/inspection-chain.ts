import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';

export const WIR_TEMPLATE_KEY = '04.wir_inspection';

/** One inspection by the consultant (design 04 §4.1). Who exactly is decided when the step opens. */
export const DEFAULT_WIR_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: 'inspect',
        label: { en: 'Inspection', ar: 'المعاينة' },
        permission: 'wir:inspect',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'wir:approve' },
          { outcome: 'approved_with_comments', permission: 'wir:approve' },
          { outcome: 'revise_and_resubmit', permission: 'wir:inspect' },
          { outcome: 'rejected', permission: 'wir:reject' },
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
    const latest = await templates.load(tx, WIR_TEMPLATE_KEY);
    return (
      latest.publishedBy === null && (latest.definition.revision ?? 0) < DEFAULT_WIR_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** Gives a tenant the product's chain at its first submit, so it never fails for lack of set-up. */
export async function ensureInspectionChain(
  tx: TenantTransaction,
  tenantId: string,
): Promise<void> {
  if (!(await isDue(tx))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${WIR_TEMPLATE_KEY}`}, 0))`,
  );
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: WIR_TEMPLATE_KEY,
    definition: DEFAULT_WIR_CHAIN,
    publishedBy: null,
  });
}
