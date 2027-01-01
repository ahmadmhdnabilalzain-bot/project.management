/**
 * What another module may learn about a revision to review its files for the caller's company.
 * Row security decides what is found: a revision the company holds no grant on is not there.
 */
import { and, asc, eq } from 'drizzle-orm';
import { grtAttachments, locationNodes } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { waitingOnCompany } from './submittal-review.repository.js';
import { submittalFiles, submittalRevisions } from './submittal.schema.js';

export interface HintSubjectFile {
  readonly attachmentId: string;
  readonly role: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly storageKey: string;
  readonly sha256: string | null;
}

export interface HintSubject {
  readonly submittalId: string;
  readonly revisionNo: number;
  readonly ownerOrgId: string;
  readonly disciplineCode: string | null;
  readonly locationPath: string | null;
  readonly isDraft: boolean;
  /** One of the company's own review steps of this revision is open. */
  readonly awaitsCompany: boolean;
  /** Scanned clean and not removed, oldest first. */
  readonly files: readonly HintSubjectFile[];
}

export async function hintSubject(
  tx: TenantTransaction,
  revisionId: string,
  organisationId: string,
): Promise<HintSubject | undefined> {
  const [row] = await tx
    .select({
      submittalId: submittalRevisions.submittalId,
      revisionNo: submittalRevisions.revisionNo,
      ownerOrgId: submittalRevisions.ownerOrgId,
      state: submittalRevisions.state,
      disciplineCode: submittalRevisions.disciplineCode,
      locationPath: locationNodes.path,
      awaitsCompany: waitingOnCompany(submittalRevisions.id, organisationId).mapWith(Boolean),
    })
    .from(submittalRevisions)
    .leftJoin(locationNodes, eq(locationNodes.id, submittalRevisions.locationNodeId))
    .where(eq(submittalRevisions.id, revisionId));
  if (row === undefined) return undefined;
  const files = await tx
    .select({
      attachmentId: grtAttachments.id,
      role: submittalFiles.role,
      contentType: grtAttachments.declaredContentType,
      sizeBytes: grtAttachments.sizeBytes,
      storageKey: grtAttachments.storageKey,
      sha256: grtAttachments.sha256,
    })
    .from(submittalFiles)
    .innerJoin(grtAttachments, eq(grtAttachments.id, submittalFiles.attachmentId))
    .where(
      and(eq(submittalFiles.submittalRevisionId, revisionId), eq(grtAttachments.status, 'clean')),
    )
    .orderBy(asc(submittalFiles.createdAt), asc(submittalFiles.attachmentId));
  const { state, ...subject } = row;
  return { ...subject, isDraft: state === 'draft', files };
}
