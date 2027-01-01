/**
 * The text of the files of records, for their search sources.
 *
 * Two rules decide who is given a part. Row security: a company reads the parts of files on
 * records it holds, and only while the file is clean. The source: it names the records whose page
 * the person may open and, where that page shows one file only, that file.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { childWords, SEARCH_LIMITS, type SearchMatch, storedWords } from '../../search/index.js';
import { grtDocumentJobs } from './document-job.schema.js';
import { grtDocumentPages } from './text-job.schema.js';

/** Matching parts read of one search record: enough for a snippet and for words spread out. */
const PARTS_PER_RECORD = 5;

/** Files a person may open: every file of a record, or `fileId` and its copy alone. */
export interface ReadableFiles {
  readonly recordId: string;
  /** The search record the words count for. */
  readonly parentId: string;
  readonly fileId?: string;
}

/** A record's part of a prefilter: a part of a file on one of `recordIds` holds a word. */
export const fileTextWords = (recordType: string, recordIds: SQL) =>
  childWords(
    grtDocumentPages,
    sql`${grtDocumentPages.recordType} = ${recordType}
      and ${grtDocumentPages.recordId} in (${recordIds})`,
  );

/**
 * The parts that hold a word of the query, by search record. Every record gets its first part
 * before any gets a second, and one search reads a bounded number of them.
 */
export async function fileText(
  tx: TenantTransaction,
  recordType: string,
  readable: readonly ReadableFiles[],
  match: SearchMatch,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const text = new Map<string, string[]>();
  if (readable.length === 0) return text;
  const pages = grtDocumentPages;
  // No reference to match: parts are found by their words alone.
  const holdsAWord = match(sql`''`, storedWords(pages));
  const result = await tx.execute(sql`
    select "parentId", body from (
      select readable."parentId", ${pages.body} as body,
        row_number() over (
          partition by readable."parentId"
          order by ${pages.attachmentId}, ${pages.pageNo}, ${pages.partNo}
        ) as n
      from ${pages}
      join jsonb_to_recordset(${JSON.stringify(readable)}::jsonb)
        as readable("recordId" uuid, "parentId" uuid, "fileId" uuid)
        on ${pages.recordId} = readable."recordId"
        and (
          readable."fileId" is null
          or ${pages.attachmentId} = readable."fileId"
          or ${pages.attachmentId} in (
            select ${grtDocumentJobs.resultAttachmentId} from ${grtDocumentJobs}
            where ${grtDocumentJobs.attachmentId} = readable."fileId")
        )
      where ${pages.recordType} = ${recordType} and ${holdsAWord}
    ) numbered
    where n <= ${PARTS_PER_RECORD}
    order by n, "parentId"
    limit ${SEARCH_LIMITS.candidatesPerKind}`);
  for (const row of result.rows as { parentId: string; body: string }[]) {
    text.set(row.parentId, [...(text.get(row.parentId) ?? []), row.body]);
  }
  return text;
}
