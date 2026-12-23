/** What a submit asks of the register and of the file jobs, beyond the draft's own fields. */
import { DOCUMENT_CONTROL_PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { canonicalCopyReadiness } from '../../../platform/documents/jobs/canonical-copy-readiness.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { drawingRevisions, drawings } from '../register/drawings.schema.js';
import type { Submittal } from './submittal.model.js';

/** A copy of a file is still being made. A retry may pass, so the job is asked for again. */
export class CopyNotReadyError extends DomainError {
  constructor(readonly attachmentIds: readonly string[]) {
    super(
      DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyNotReady as ProblemCode,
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

/** Every uploaded PDF has its canonical copy: the reviewer reads, stamps and signs that copy. */
export async function assertCopiesMade(
  tx: TenantTransaction,
  attachmentIds: readonly string[],
): Promise<void> {
  const readiness = await canonicalCopyReadiness(tx, attachmentIds);
  if (readiness.answer === 'working') throw new CopyNotReadyError(readiness.attachmentIds);
  if (readiness.answer === 'refused') {
    throw new DomainError(
      DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyRefused as ProblemCode,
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
}

const asRegistered = (number: string | null) => (number ?? '').trim().toUpperCase();

/**
 * A sheet of the register that already answers to this revision has to be the drawing it names,
 * or the approval would not cover it (see `drawing-approval.ts`).
 */
export async function assertNamesItsSheets(tx: TenantTransaction, draft: Submittal): Promise<void> {
  if (draft.kind !== 'shop_drawing') return;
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
  throw new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.drawingReferenceMismatch as ProblemCode,
    422,
    message,
    { fieldErrors: [{ path: 'drawingRef', message }] },
  );
}
