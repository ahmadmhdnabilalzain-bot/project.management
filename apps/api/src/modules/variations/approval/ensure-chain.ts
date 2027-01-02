/** Publishes the product's chain for a tenant at the first use of a revision. */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';

const templates = new TemplateRepository();

export interface ProductChain {
  readonly templateKey: string;
  readonly definition: { readonly revision?: number };
}

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction, { templateKey, definition }: ProductChain) {
  try {
    const latest = await templates.load(tx, templateKey);
    return (
      latest.publishedBy === null && (latest.definition.revision ?? 0) < (definition.revision ?? 0)
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** A submit never fails for lack of set-up. Two first submits publish once. */
export async function ensureChain(
  tx: TenantTransaction,
  tenantId: string,
  chain: ProductChain,
): Promise<void> {
  if (!(await isDue(tx, chain))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${chain.templateKey}`}, 0))`,
  );
  if (!(await isDue(tx, chain))) return;
  await templates.publish(tx, { tenantId, ...chain, publishedBy: null });
}
