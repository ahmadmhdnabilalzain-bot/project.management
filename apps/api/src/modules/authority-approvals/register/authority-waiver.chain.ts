/** The approval of a waiver (`02.authority_waiver`, design §4): one step of the developer. */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';

export const WAIVER_TEMPLATE_KEY = '02.authority_waiver';

export const DEFAULT_WAIVER_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: 'approve',
        label: { en: 'Waiver approval', ar: 'اعتماد الإعفاء' },
        permission: 'noc:approve',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: 'noc:approve' },
          { outcome: 'rejected', permission: 'noc:approve' },
        ],
        assigneeRule: { kind: 'role', role: 'project_director' },
      },
    },
  ],
} as const;

const templates = new TemplateRepository();

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction): Promise<boolean> {
  try {
    const latest = await templates.load(tx, WAIVER_TEMPLATE_KEY);
    return (
      latest.publishedBy === null &&
      (latest.definition.revision ?? 0) < DEFAULT_WAIVER_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** Gives a tenant the product's chain at its first request. */
export async function ensureWaiverChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  if (!(await isDue(tx))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${WAIVER_TEMPLATE_KEY}`}, 0))`,
  );
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: WAIVER_TEMPLATE_KEY,
    definition: DEFAULT_WAIVER_CHAIN,
    publishedBy: null,
  });
}
