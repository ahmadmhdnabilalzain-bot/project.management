/**
 * The approval of a taking over (design section 5.2): the consultant inspects and recommends, then
 * the contract's form decides who certifies. Nothing here happens by time alone.
 */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';

export const TOC_TEMPLATE_KEY = '04.toc';

export const TOC_STEPS = {
  inspect: 'inspect',
  recommend: 'recommend',
  issueEngineer: 'issueEngineer',
  issueEmployer: 'issueEmployer',
} as const;
export type TocStepKey = (typeof TOC_STEPS)[keyof typeof TOC_STEPS];

/** The steps the consultant takes; the issuer takes the others. */
export function isConsultantStep(key: string): boolean {
  return key === TOC_STEPS.inspect || key === TOC_STEPS.recommend;
}

const decisions = (permission: string) => [
  { outcome: 'approved', permission },
  { outcome: 'revise_and_resubmit', permission },
];

const issue = (key: TocStepKey, kind: string, permission: string, role: string) => ({
  step: {
    key,
    label: { en: 'Certification', ar: 'الاعتماد' },
    permission,
    when: { eq: ['facts.issuerKind', kind] },
    constraints: { actorNot: ['instance.submitter', 'step:recommend.actor'] },
    outcomes: decisions(permission),
    assigneeRule: { kind: 'role', role },
    signatureRequired: true,
  },
});

export const DEFAULT_TOC_CHAIN = {
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: TOC_STEPS.inspect,
        label: { en: 'Inspection', ar: 'المعاينة' },
        permission: 'toc:review',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: decisions('toc:review'),
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
    {
      step: {
        key: TOC_STEPS.recommend,
        label: { en: 'Recommendation', ar: 'التوصية' },
        permission: 'toc:review',
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: decisions('toc:review'),
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
        signatureRequired: true,
      },
    },
    issue(TOC_STEPS.issueEngineer, 'engineer', 'toc:certify', 'resident_engineer'),
    issue(TOC_STEPS.issueEmployer, 'employer', 'toc:approve', 'project_director'),
  ],
} as const;

const templates = new TemplateRepository();

async function isDue(tx: TenantTransaction): Promise<boolean> {
  try {
    const latest = await templates.load(tx, TOC_TEMPLATE_KEY);
    return (
      latest.publishedBy === null && (latest.definition.revision ?? 0) < DEFAULT_TOC_CHAIN.revision
    );
  } catch (error) {
    if (error instanceof WorkflowRuleError && error.rule === WORKFLOW_RULES.notFound) return true;
    throw error;
  }
}

/** Gives a tenant the product's chain at its first use, so it never fails for lack of set-up. */
export async function ensureTocChain(tx: TenantTransaction, tenantId: string): Promise<void> {
  if (!(await isDue(tx))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${TOC_TEMPLATE_KEY}`}, 0))`,
  );
  if (!(await isDue(tx))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey: TOC_TEMPLATE_KEY,
    definition: DEFAULT_TOC_CHAIN,
    publishedBy: null,
  });
}
