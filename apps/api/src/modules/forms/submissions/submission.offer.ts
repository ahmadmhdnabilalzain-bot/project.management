import type { FormDefinition } from '@pm/forms';
import type { Principal } from '@pm/policy';
import { eq } from 'drizzle-orm';
import { projects } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { FormTemplateRepository } from '../form-template.repository.js';
import { viewerOf } from '../template-access.js';
import { fillsIn } from './submission.access.js';
import { signatureFields } from './submission.answers.js';
import { submissionNotFound } from './submission.errors.js';

/** Forms offered for one project; far above what an installation holds. */
const CHOICES_LIMIT = 500;

/** The project's current version of each form the caller's company fills in on its own. */
export async function offeredForms(
  tx: TenantTransaction,
  templates: Pick<FormTemplateRepository, 'resolveForProject' | 'findIssuedVersion'>,
  principal: Principal,
  projectId: string,
) {
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project === undefined) throw submissionNotFound();
  const viewer = viewerOf(principal);
  const current = await templates.resolveForProject(tx, projectId, viewer, {
    limit: CHOICES_LIMIT,
  });
  const offered = [];
  // In turn: one connection, and a project has a handful of forms.
  for (const row of current) {
    const version = await templates.findIssuedVersion(tx, projectId, viewer, row.versionId);
    if (version === undefined) continue;
    const definition = version.document as FormDefinition;
    const signatures = signatureFields(definition);
    // A form inside another record, or with two signatures, is not filled in on its own.
    if (definition.bind.mode !== 'standalone' || signatures.length > 1) continue;
    if (!fillsIn(principal, definition)) continue;
    offered.push({
      definition,
      choice: {
        versionId: row.versionId,
        definitionId: row.definitionId,
        key: row.key,
        kind: row.kind,
        number: row.number,
        title: definition.title,
        needsSignature: signatures.length === 1,
      },
    });
  }
  return offered;
}
