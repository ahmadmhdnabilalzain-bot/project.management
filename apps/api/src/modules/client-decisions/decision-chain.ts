/** The product's approval chain for a decision (design §3.3), given to a tenant at its first submit. */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../platform/workflow/index.js';

export const DECISION_TEMPLATE_KEY = '02.client_decision';
export const DECIDE_STEP_KEY = 'decide';

/**
 * One step, taken by the company asked. It carries no deadline of the engine: the engine counts a
 * duration from the opening, and a decision is due on a date. "Overdue" is read from `due_on`.
 * Nothing is ever deemed decided (ADR-0014 D5).
 */
export const DEFAULT_DECISION_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: DECIDE_STEP_KEY,
        label: { en: 'Decision', ar: 'القرار' },
        permission: 'client_decision:approve',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: ['approved', 'revise_and_resubmit'],
        assigneeRule: { kind: 'role', role: 'developer_representative' },
      },
    },
  ],
} as const;

const templates = new TemplateRepository();

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction): Promise<boolean> {
  try {
    const latest = await templates.load(tx, DECISION_TEMPLATE_KEY);
    return (
      latest.publishedBy === null &&
      (latest.definition.revision ?? 0) < DEFAULT_DECISION_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

export async function ensureDecisionChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  if (!(await isDue(tx))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${DECISION_TEMPLATE_KEY}`}, 0))`,
  );
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: DECISION_TEMPLATE_KEY,
    definition: DEFAULT_DECISION_CHAIN,
    publishedBy: null,
  });
}
