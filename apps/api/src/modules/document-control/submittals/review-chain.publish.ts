import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  definitionHash,
  TemplateRepository,
  validateDefinition,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';
import {
  DEFAULT_SUBMITTAL_CHAIN,
  type ReviewChain,
  SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
  SUBMITTAL_TEMPLATE_KEY,
} from './domain/review-chain.js';

const templates = new TemplateRepository();

/**
 * Whether this tenant has to be given the product default: it has no chain, or the latest one the
 * product published has a lower revision than the code's. Never a higher or an equal one, so that a
 * release that is rolled back cannot put an older chain back. A chain the tenant published itself
 * has its publisher's id, and is left alone.
 */
async function isDue(tx: TenantTransaction, chain: ReviewChain): Promise<boolean> {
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

/**
 * A tenant gets the default review chain at its first submit, so that it never fails for lack of
 * set-up, and a new version when the product default changes. A published version is never edited,
 * and a review that is open stays on the version it started with. Project set-up should call this
 * once it exists.
 */
export async function ensureReviewChain(
  tx: TenantTransaction,
  tenantId: string,
  chain: ReviewChain,
): Promise<void> {
  if (!(await isDue(tx, chain))) return;
  // The same lock `publish` takes: two submits must not publish two versions.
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

const hashOf = (definition: unknown): string => definitionHash(validateDefinition(definition, {}));

/** The latest published version, or undefined for a tenant that has none yet. */
async function latestVersion(tx: TenantTransaction) {
  try {
    return await templates.load(tx, SUBMITTAL_TEMPLATE_KEY);
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) {
      return undefined;
    }
    throw error;
  }
}

/**
 * For the demo seed alone: publishes the chain without a signature in the name of the person
 * seeding, which makes it a chain the product leaves alone until `endReviewHistory`. A chain
 * somebody else published stays.
 */
export async function beginReviewHistory(
  tx: TenantTransaction,
  tenantId: string,
  publishedBy: string,
): Promise<void> {
  const latest = await latestVersion(tx);
  if (latest !== undefined && latest.publishedBy !== null) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: SUBMITTAL_TEMPLATE_KEY,
    definition: SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
    publishedBy,
  });
}

/** Puts the product's chain back after `beginReviewHistory`; nothing to do otherwise. */
export async function endReviewHistory(
  tx: TenantTransaction,
  tenantId: string,
  publishedBy: string,
): Promise<void> {
  const latest = await latestVersion(tx);
  const isHistory =
    latest?.publishedBy === publishedBy &&
    definitionHash(latest.definition) === hashOf(SUBMITTAL_CHAIN_WITHOUT_SIGNATURE);
  if (latest !== undefined && !isHistory) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: SUBMITTAL_TEMPLATE_KEY,
    definition: DEFAULT_SUBMITTAL_CHAIN,
    publishedBy: null,
  });
}
