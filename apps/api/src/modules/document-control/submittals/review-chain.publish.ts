import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';
import { DEFAULT_SUBMITTAL_CHAIN, SUBMITTAL_TEMPLATE_KEY } from './domain/review-chain.js';

const templates = new TemplateRepository();

async function published(tx: TenantTransaction): Promise<boolean> {
  return templates.load(tx, SUBMITTAL_TEMPLATE_KEY).then(
    () => true,
    (error: unknown) => {
      if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) {
        return false;
      }
      throw error;
    },
  );
}

/**
 * A tenant with no review chain gets the default one, so a first submit never fails for lack of
 * set-up. A chain that is there, the default or the tenant's own, is left alone. Project set-up
 * should call this once it exists.
 */
export async function ensureReviewChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  if (await published(tx)) return;
  // The same lock `publish` takes: two first submits must not publish two versions.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${SUBMITTAL_TEMPLATE_KEY}`}, 0))`,
  );
  if (await published(tx)) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: SUBMITTAL_TEMPLATE_KEY,
    definition: DEFAULT_SUBMITTAL_CHAIN,
    publishedBy: null,
  });
}
