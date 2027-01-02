/** What the stored runs and hints look like to a reader, and which hints a reader may still see. */
import type { Hint, HintRun } from '@pm/contracts';
import { asc, inArray } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { HintSubject } from '../../document-control/submittals/hint-subject.js';
import type { CodeCorpusPort } from '../corpus/code-corpus.port.js';
import { aiHintClauseRefs, type aiHintRuns, type aiHints } from '../hints.schema.js';

type RunRow = typeof aiHintRuns.$inferSelect;
type HintRow = typeof aiHints.$inferSelect;

export const runView = (row: RunRow): HintRun => ({
  id: row.id,
  submittalRevisionId: row.submittalRevisionId,
  attachmentId: row.attachmentId,
  mode: row.mode,
  status: row.status,
  unavailableReason: row.unavailableReason,
  hintCount: row.hintCount,
  requestedAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
});

/** The hints as they are answered: only those whose source can still be shown in the same words. */
export async function hintViews(
  tx: TenantTransaction,
  corpus: CodeCorpusPort,
  rows: readonly HintRow[],
): Promise<Hint[]> {
  if (rows.length === 0) return [];
  const refs = await tx
    .select()
    .from(aiHintClauseRefs)
    .where(
      inArray(
        aiHintClauseRefs.hintId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(aiHintClauseRefs.clauseId));
  return rows.flatMap((row) => {
    const clauses = refs
      .filter((ref) => ref.hintId === row.id)
      .flatMap((ref) => {
        const clause = corpus.find(ref.clauseId);
        // Another edition in the corpus now: the words shown would not be the words used.
        if (clause?.edition !== ref.edition) return [];
        return [clause];
      });
    // A hint whose source can no longer be shown is not shown.
    if (clauses.length === 0) return [];
    return [
      {
        id: row.id,
        runId: row.runId,
        attachmentId: row.attachmentId,
        audience: row.audience,
        checkId: row.checkId,
        category: row.category,
        message: row.message,
        sheetRef: row.sheetRef,
        confidence: row.confidence,
        clauses,
      },
    ];
  });
}

/** An uploader's hints stay while the revision is seen; a reviewer's only while the step is open. */
export const readable = (row: HintRow, subject: HintSubject): boolean =>
  row.audience === 'uploader' || subject.awaitsCompany;
