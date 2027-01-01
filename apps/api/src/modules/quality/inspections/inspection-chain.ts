import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  TemplateRepository,
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../platform/workflow/index.js';
import { type InspectionKind, permissionOf } from './inspection.access.js';

const TEMPLATE_KEYS: Record<InspectionKind, string> = {
  work: '04.wir_inspection',
  material: '04.mir_inspection',
};
export const templateKeyOf = (kind: InspectionKind): string => TEMPLATE_KEYS[kind];

/** One inspection by the consultant (design 04 §4.1). Who exactly is decided when the step opens. */
export const inspectionChain = (kind: InspectionKind) => ({
  // Raise it with every change below, or no tenant that holds the chain gets the change.
  revision: 1,
  stages: [
    {
      step: {
        key: 'inspect',
        label: { en: 'Inspection', ar: 'المعاينة' },
        permission: permissionOf('wir:inspect', kind),
        constraints: { actorNot: ['instance.submitter'] },
        outcomes: [
          { outcome: 'approved', permission: permissionOf('wir:approve', kind) },
          { outcome: 'approved_with_comments', permission: permissionOf('wir:approve', kind) },
          { outcome: 'revise_and_resubmit', permission: permissionOf('wir:inspect', kind) },
          { outcome: 'rejected', permission: permissionOf('wir:reject', kind) },
        ],
        assigneeRule: { kind: 'role', role: 'resident_engineer' },
      },
    },
  ],
});

const templates = new TemplateRepository();

/** A tenant that published its own chain, or holds this revision, is left alone. */
async function isDue(tx: TenantTransaction, kind: InspectionKind): Promise<boolean> {
  try {
    const latest = await templates.load(tx, templateKeyOf(kind));
    return (
      latest.publishedBy === null &&
      (latest.definition.revision ?? 0) < inspectionChain(kind).revision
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
  kind: InspectionKind,
): Promise<void> {
  const templateKey = templateKeyOf(kind);
  if (!(await isDue(tx, kind))) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`workflow.template:${templateKey}`}, 0))`,
  );
  if (!(await isDue(tx, kind))) return;
  await templates.publish(tx, {
    tenantId,
    templateKey,
    definition: inspectionChain(kind),
    publishedBy: null,
  });
}
