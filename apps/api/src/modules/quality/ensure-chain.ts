/** Gives a tenant the product's approval chain at first use, so a submit never fails for set-up. */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../platform/workflow/index.js';

const templates = new TemplateRepository();

export interface ProductChain {
  readonly templateKey: string;
  /** Carries `revision`: raise it with every change, or no tenant that holds the chain gets it. */
  readonly definition: { readonly revision: number };
}

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction, chain: ProductChain): Promise<boolean> {
  try {
    const latest = await templates.load(tx, chain.templateKey);
    return (
      latest.publishedBy === null && (latest.definition.revision ?? 0) < chain.definition.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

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
  await templates.publish(tx, {
    tenantId,
    templateKey: chain.templateKey,
    definition: chain.definition,
    publishedBy: null,
  });
}
