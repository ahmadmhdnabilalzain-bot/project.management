/**
 * Which files of a drawing or a submittal a person may have read to them: the ones search would
 * give them, decided by the same rules. Row security keeps each company to what it holds.
 */
import { type BookSource, PROBLEM_CODES } from '@pm/contracts';
import { decide, type Principal } from '@pm/policy';
import { eq } from 'drizzle-orm';
import { locationNodes } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ReadableFiles } from '../../../platform/documents/jobs/file-text.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import * as drawingRepository from '../register/drawing.repository.js';
import { registerContext } from '../register/drawing.resource.js';
import { DRAWING_REVISION_RECORD_TYPE, drawingRevisions } from '../register/drawings.schema.js';
import { shownDrawingFiles } from '../register/shown-files.js';
import { submittalAccess } from '../submittals/submittal.access.js';
import type { SubmittalRepository } from '../submittals/submittal.repository.js';
import {
  SUBMITTAL_REVISION_RECORD_TYPE,
  submittalRevisions,
} from '../submittals/submittal.schema.js';
import { viewableRevisions } from '../submittals/viewable-revisions.js';

export interface BookFiles {
  readonly recordType: string;
  readonly files: readonly ReadableFiles[];
}

export interface BookReaderScope {
  readonly principal: Principal;
  readonly projectId: string;
}

/** The published revision of each sheet; where none is published yet, the work in progress. */
async function drawingFiles(
  tx: TenantTransaction,
  { principal, projectId }: BookReaderScope,
  drawingId: string,
): Promise<BookFiles | undefined> {
  const resource = registerContext(principal, projectId);
  if (decide({ principal, permission: 'drawing:view', resource }).effect !== 'allow') {
    return undefined;
  }
  const [seen] = await drawingRepository.listDrawings(tx, { ids: [drawingId], limit: 1 });
  if (seen === undefined) return undefined;
  const revisions = await tx
    .select({
      id: drawingRevisions.drawingId,
      revisionId: drawingRevisions.id,
      container: drawingRevisions.container,
      attachmentId: drawingRevisions.attachmentId,
    })
    .from(drawingRevisions)
    .where(eq(drawingRevisions.drawingId, drawingId));
  const published = revisions.filter((revision) => revision.container === 'published');
  return {
    recordType: DRAWING_REVISION_RECORD_TYPE,
    files: await shownDrawingFiles(tx, published.length > 0 ? published : revisions),
  };
}

/** The latest revision the person may view: a removed requirement is not read from an old one. */
async function submittalFiles(
  tx: TenantTransaction,
  { principal, projectId }: BookReaderScope,
  submittalId: string,
  submittals: SubmittalRepository,
): Promise<BookFiles | undefined> {
  const access = submittalAccess(principal, projectId);
  const { items } = await submittals.page(tx, projectId, { ids: [submittalId], limit: 1 });
  const [seen] = items;
  if (seen === undefined || !access.mayView(seen)) return undefined;
  const revisions = await tx
    .select({
      recordId: submittalRevisions.id,
      parentId: submittalRevisions.submittalId,
      revisionNo: submittalRevisions.revisionNo,
      state: submittalRevisions.state,
      ownerOrgId: submittalRevisions.ownerOrgId,
      disciplineCode: submittalRevisions.disciplineCode,
      locationPath: locationNodes.path,
      createdBy: submittalRevisions.createdBy,
    })
    .from(submittalRevisions)
    .leftJoin(locationNodes, eq(locationNodes.id, submittalRevisions.locationNodeId))
    .where(eq(submittalRevisions.submittalId, submittalId));
  const [latest] = viewableRevisions(revisions, access).sort((a, b) => b.revisionNo - a.revisionNo);
  return {
    recordType: SUBMITTAL_REVISION_RECORD_TYPE,
    files: latest ? [{ recordId: latest.recordId, parentId: latest.parentId }] : [],
  };
}

export const noSuchSource = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'This record does not exist.');

export async function bookFiles(
  tx: TenantTransaction,
  scope: BookReaderScope,
  { source, sourceId }: { source: BookSource; sourceId: string },
  submittals: SubmittalRepository,
): Promise<BookFiles> {
  const found =
    source === 'drawing'
      ? await drawingFiles(tx, scope, sourceId)
      : await submittalFiles(tx, scope, sourceId, submittals);
  if (found === undefined) throw noSuchSource();
  return found;
}
