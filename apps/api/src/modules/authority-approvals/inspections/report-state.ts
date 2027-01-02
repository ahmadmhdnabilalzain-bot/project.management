import { inArray } from 'drizzle-orm';
import { attachments } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type ReportState, reinspectionSource, type VisitFacts } from '../domain/inspection.js';
import type { VisitRow } from './inspection.repository.js';

/** What the scan of a report's file says so far; `null` when there is no file. */
export function reportStateOf(status: string | null): ReportState | null {
  if (status === null) return null;
  if (status === 'clean') return 'clean';
  return status === 'quarantined' ? 'checking' : 'refused';
}

/** The visits of each chain a further attempt may follow, by id. */
export async function reinspectionSources(
  tx: TenantTransaction,
  rows: readonly VisitRow[],
): Promise<ReadonlySet<string>> {
  const fileIds = rows.flatMap((row) => row.reportAttachmentId ?? []);
  const files =
    fileIds.length === 0
      ? []
      : await tx
          .select({ id: attachments.id, status: attachments.status })
          .from(attachments)
          .where(inArray(attachments.id, fileIds));
  const statusOf = new Map(files.map((file) => [file.id, file.status]));
  const chains = Map.groupBy(rows, (row) => row.chainRootId);
  return new Set(
    [...chains.values()].flatMap((chain) => {
      const source = reinspectionSource(
        chain.map((row) => ({
          id: row.id,
          attemptNo: row.attemptNo,
          // The CHECK constraints keep these columns inside their lists.
          status: row.status as VisitFacts['status'],
          result: row.result as VisitFacts['result'],
          report: reportStateOf(statusOf.get(row.reportAttachmentId ?? '') ?? null),
          accepted: row.acceptedAt !== null,
        })),
      );
      return source === null ? [] : [source.id];
    }),
  );
}
