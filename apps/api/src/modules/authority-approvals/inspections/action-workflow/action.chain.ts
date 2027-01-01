/**
 * The chain of one comment of an authority (`04.authority_action`, design §4): whoever fixes it,
 * then the resident engineer's side. The engine takes no due date per record, so the chain
 * carries no clock: the action's own `dueOn` says what is late.
 */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../../platform/workflow/index.js';

export const ACTION_TEMPLATE_KEY = '04.authority_action';
export const ACTION_STEPS = { fix: 'fix', confirm: 'confirm' } as const;

export const DEFAULT_ACTION_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: ACTION_STEPS.fix,
        label: { en: 'Put the comment right', ar: 'معالجة ملاحظة الجهة' },
        permission: 'authority_inspection:action_done',
        outcomes: [{ outcome: 'approved', permission: 'authority_inspection:action_done' }],
        assigneeRule: { kind: 'role', role: 'site_engineer' },
      },
    },
    {
      step: {
        key: ACTION_STEPS.confirm,
        label: { en: 'Confirm the work', ar: 'تأكيد إنجاز العمل' },
        permission: 'authority_inspection:close_action',
        constraints: { actorNot: ['step:fix.actor'] },
        outcomes: [
          { outcome: 'approved', permission: 'authority_inspection:close_action' },
          { outcome: 'rejected', permission: 'authority_inspection:close_action' },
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
    const latest = await templates.load(tx, ACTION_TEMPLATE_KEY);
    return (
      latest.publishedBy === null &&
      (latest.definition.revision ?? 0) < DEFAULT_ACTION_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** Gives a tenant the product's chain at its first action. */
export async function ensureActionChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  if (!(await isDue(tx))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${ACTION_TEMPLATE_KEY}`}, 0))`,
  );
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: ACTION_TEMPLATE_KEY,
    definition: DEFAULT_ACTION_CHAIN,
    publishedBy: null,
  });
}
