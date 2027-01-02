/** How the section text of a submittal is tied to the project's index (design 02 §2.5.1b). */
import { and, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SubmittalKind } from '../submittals/domain/submittal-requirements.js';
import { sectionKey, sectionKeySql } from './section-key.js';
import { unknownSection } from './spec-section.errors.js';
import { specSections } from './spec-section.schema.js';

/**
 * The id of the active row the text names, or null. A submittal of kind `specification` that names
 * a section has to name one of the index; for every other kind the text stays free.
 */
export async function specSectionIdOf(
  tx: TenantTransaction,
  projectId: string,
  kind: SubmittalKind,
  specSection: string | null | undefined,
): Promise<string | null> {
  const sectionNo = specSection?.trim();
  if (!sectionNo) return null;
  const [row] = await tx
    .select({ id: specSections.id })
    .from(specSections)
    .where(
      and(
        eq(specSections.projectId, projectId),
        eq(sectionKeySql(specSections.sectionNo), sectionKey(sectionNo)),
        eq(specSections.status, 'active'),
      ),
    );
  if (row === undefined && kind === 'specification') throw unknownSection(sectionNo);
  return row?.id ?? null;
}
