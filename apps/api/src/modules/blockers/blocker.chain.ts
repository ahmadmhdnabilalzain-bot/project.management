/** The engine template of a blocker (design `blocker-register.md` section 7): clear, then confirm. */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../platform/workflow/index.js';

export const BLOCKER_RECORD_TYPE = 'blocker';
export const BLOCKER_TEMPLATE_KEY = '01.blocker';
export const CLEAR_STEP = 'clear';
export const CONFIRM_STEP = 'confirm';

const SIDE_ROLE = 'project_manager';

export const DEFAULT_BLOCKER_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 2,
  stages: [
    {
      step: {
        key: CLEAR_STEP,
        label: { en: 'Clearing', ar: 'الإزالة' },
        // What the route of a clear asks for, so that every company that holds one can clear it.
        permission: 'blocker:acknowledge',
        outcomes: ['approved', 'rejected'],
        // Who exactly is the resolver's answer; the engine's role is only its label.
        assigneeRule: { kind: 'role', role: SIDE_ROLE },
        // A company that raises a blocker on itself clears and confirms with the same people.
        distinctActors: false,
        sla: { due: { unit: 'working_days', amount: 2 } },
      },
    },
    {
      step: {
        key: CONFIRM_STEP,
        label: { en: 'Confirmation', ar: 'التأكيد' },
        permission: 'blocker:close',
        outcomes: ['approved', 'rejected'],
        assigneeRule: { kind: 'role', role: SIDE_ROLE },
        distinctActors: false,
        sla: { due: { unit: 'working_days', amount: 5 } },
      },
    },
  ],
} as const;

const templates = new TemplateRepository();

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction): Promise<boolean> {
  try {
    const latest = await templates.load(tx, BLOCKER_TEMPLATE_KEY);
    return (
      latest.publishedBy === null &&
      (latest.definition.revision ?? 0) < DEFAULT_BLOCKER_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** Gives a tenant the product's chain at its first raise, so it never fails for lack of set-up. */
export async function ensureBlockerChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  if (!(await isDue(tx))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${BLOCKER_TEMPLATE_KEY}`}, 0))`,
  );
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: BLOCKER_TEMPLATE_KEY,
    definition: DEFAULT_BLOCKER_CHAIN,
    publishedBy: null,
  });
}
