/** What a submit asks of the register and of the file jobs, beyond the draft's own fields. */
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';
import { DOCUMENT_CONTROL_PROBLEM_CODES } from '@pm/contracts';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { grtAttachments } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  type CanonicalCopyReadiness,
  canonicalCopyReadiness,
} from '../../../platform/documents/jobs/canonical-copy-readiness.js';
import { DXF_CONTENT_TYPE } from '../../../platform/documents/jobs/request-drawing-conversion.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { pointsUnanswered } from '../closeout/closeout.errors.js';
import { loadPoints, unansweredOf } from '../closeout/closeout.points.js';
import { CloseoutRepository } from '../closeout/closeout.repository.js';
import { drawingRevisions, drawings } from '../register/drawings.schema.js';
import { isDrawingKind } from './domain/submittal-requirements.js';
import type { Submittal } from './submittal.model.js';

/**
 * A design drawing becomes a sheet of the register when approved (design 02 §3.3), so its primary
 * file is a PDF, or a DXF file the PDF is made of.
 */
export function assertSheetFormat(
  kind: SubmittalKind,
  named: readonly { readonly attachmentId: string; readonly role: string }[],
  files: readonly { readonly id: string; readonly contentType: string }[],
): void {
  if (kind !== 'drawing') return;
  const primary = named.find((file) => file.role === 'primary');
  const type = files.find((file) => file.id === primary?.attachmentId)?.contentType;
  if (primary === undefined || type === 'application/pdf' || type === DXF_CONTENT_TYPE) return;
  throw new RequestValidationError([
    { path: 'files.primary', message: 'A design drawing is sent as a PDF or a DXF file.' },
  ]);
}

/** A copy of a file is not made yet. A retry may pass, because the copy is asked for. */
export class CopyNotReadyError extends DomainError {
  constructor(readonly attachmentIds: readonly string[]) {
    super(
      DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyNotReady,
      422,
      'A file is still being prepared for review. Try again in a few minutes.',
      {
        fieldErrors: attachmentIds.map((id) => ({
          path: `files.${id}`,
          message: 'The copy for review is not ready.',
        })),
      },
    );
  }
}

/** Why the files cannot be reviewed yet, or nothing when every uploaded PDF has its copy. */
export function copiesRefusal(readiness: CanonicalCopyReadiness): DomainError | undefined {
  if (readiness.answer === 'working') return new CopyNotReadyError(readiness.attachmentIds);
  if (readiness.answer !== 'refused') return undefined;
  return new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyRefused,
    422,
    'A file cannot be prepared for review. Replace it with another copy.',
    {
      fieldErrors: readiness.refused.map(({ attachmentId, failureCode }) => ({
        path: `files.${attachmentId}`,
        message: failureCode,
      })),
    },
  );
}

/** Every uploaded PDF has its canonical copy: the reviewer reads, stamps and signs that copy. */
export async function assertCopiesMade(
  tx: TenantTransaction,
  attachmentIds: readonly string[],
): Promise<void> {
  const refusal = copiesRefusal(await canonicalCopyReadiness(tx, attachmentIds));
  if (refusal !== undefined) throw refusal;
}

/**
 * A drawing sent as DXF is read through the PDF made of it; other companies never take the CAD
 * file. One no PDF was asked of (an installation without the converter) is therefore not sent.
 */
export async function assertDrawingConverted(
  tx: TenantTransaction,
  draft: Submittal,
): Promise<void> {
  const unconverted = draft.files.filter(
    (file) => file.role === 'primary' && file.drawing === undefined,
  );
  if (unconverted.length === 0) return;
  const [cad] = await tx
    .select({ id: grtAttachments.id })
    .from(grtAttachments)
    .where(
      and(
        inArray(
          grtAttachments.id,
          unconverted.map((file) => file.attachmentId),
        ),
        eq(grtAttachments.declaredContentType, DXF_CONTENT_TYPE),
        ne(grtAttachments.status, 'deleted'),
        ne(grtAttachments.status, 'rejected'),
      ),
    );
  if (cad === undefined) return;
  const message = 'No PDF was made of the DXF drawing.';
  throw new DomainError(DOCUMENT_CONTROL_PROBLEM_CODES.submittalDrawingNotConverted, 422, message, {
    fieldErrors: [{ path: `files.${cad.id}`, message }],
  });
}

const asRegistered = (number: string | null) => (number ?? '').trim().toUpperCase();

/**
 * A sheet of the register that already answers to this revision has to be the drawing it names,
 * or the approval would not cover it (see `drawing-approval.ts`).
 */
export async function assertNamesItsSheets(tx: TenantTransaction, draft: Submittal): Promise<void> {
  if (!isDrawingKind(draft.kind)) return;
  const sheets = await tx
    .select({ number: drawings.ref })
    .from(drawingRevisions)
    .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
    .where(
      and(
        eq(drawingRevisions.projectId, draft.projectId),
        eq(drawingRevisions.sourceSubmittalRevisionId, draft.revisionId),
      ),
    )
    .orderBy(drawings.ref);
  const named = asRegistered(draft.drawingRef);
  const other = sheets.find((sheet) => asRegistered(sheet.number) !== named);
  if (other === undefined) return;
  const message = `This submittal names drawing "${draft.drawingRef?.trim() ?? ''}", and the sheet it is for is ${other.number}.`;
  throw new DomainError(DOCUMENT_CONTROL_PROBLEM_CODES.drawingReferenceMismatch, 422, message, {
    fieldErrors: [{ path: 'drawingRef', message }],
  });
}

const pointRepository = new CloseoutRepository();

/** A revision is not sent while a point of an earlier one has no answer (U-46). */
export async function assertPointsAnswered(tx: TenantTransaction, draft: Submittal): Promise<void> {
  const points = await loadPoints(tx, pointRepository, draft.id, draft.revisionNo);
  const open = unansweredOf(points, draft.revisionNo);
  if (open > 0) throw pointsUnanswered(open);
}
