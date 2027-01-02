/**
 * The text of the files of records, for their search sources.
 *
 * Two rules decide who is given a part. Row security: a company reads the parts of files on
 * records it holds, and only while the file is clean. The source: it names the records whose page
 * the person may open and, where that page shows one file only, that file.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { childWords, SEARCH_LIMITS, type SearchMatch } from '../../search/index.js';
import { grtDocumentJobs } from './document-job.schema.js';
import { grtDocumentPages, grtTextJobs } from './text-job.schema.js';

/** Matching parts read of one search record: enough for a snippet and for words spread out. */
const PARTS_PER_RECORD = 5;

/** Files a person may open: every file of a record, or `fileId` and its copy alone. */
export interface ReadableFiles {
  readonly recordId: string;
  /** The search record the words count for. */
  readonly parentId: string;
  readonly fileId?: string;
}

/** The files of the join: every file of the record, or the one named and the copy made of it. */
const filesOf = (readableFileId: SQL) => sql`(
  ${readableFileId} is null
  or ${grtDocumentPages.attachmentId} = ${readableFileId}
  or ${grtDocumentPages.attachmentId} in (
    select ${grtDocumentJobs.resultAttachmentId} from ${grtDocumentJobs}
    where ${grtDocumentJobs.attachmentId} = ${readableFileId})
)`;

export interface FilePart {
  readonly fileId: string;
  readonly pageNo: number;
  readonly body: string;
  /** Something of the file was left out for a limit when it was read. */
  readonly truncated: boolean;
}

/** Every part of the words of these files, in the order of each file, up to `limit` parts. */
export async function filePartsOf(
  tx: TenantTransaction,
  recordType: string,
  readable: readonly ReadableFiles[],
  limit: number,
): Promise<readonly FilePart[]> {
  if (readable.length === 0) return [];
  const pages = grtDocumentPages;
  const result = await tx.execute(sql`
    select ${pages.attachmentId} as "fileId", ${pages.pageNo} as "pageNo", ${pages.body} as body,
      coalesce(${grtTextJobs.truncated}, false) as truncated
    from ${pages}
    join jsonb_to_recordset(${JSON.stringify(readable)}::jsonb)
      as readable("recordId" uuid, "fileId" uuid)
      on ${pages.recordId} = readable."recordId" and ${filesOf(sql`readable."fileId"`)}
    left join ${grtTextJobs} on ${grtTextJobs.attachmentId} = ${pages.attachmentId}
    where ${pages.recordType} = ${recordType}
    order by ${pages.attachmentId}, ${pages.pageNo}, ${pages.partNo}
    limit ${limit}`);
  return result.rows as unknown as FilePart[];
}

/** A record's part of a prefilter: a part of a file on one of `recordIds` holds a word. */
export const fileTextWords = (recordType: string, recordIds: SQL) =>
  childWords(
    grtDocumentPages,
    sql`${grtDocumentPages.recordType} = ${recordType}
      and ${grtDocumentPages.recordId} in (${recordIds})`,
  );

/**
 * The parts that hold a word of the query, by search record. Of one record, parts that hold
 * different words of the query come first, so that many pages with one word never crowd out the
 * page with another. Every record gets its first part before any gets a second, and one search
 * reads a bounded number of them.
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
  const held = match.wordsHeld(sql`${pages}.search_words`);
  const result = await tx.execute(sql`
    with found as (
      select readable."parentId", ${pages.body} as body,
        ${pages.attachmentId} as file, ${pages.pageNo} as page, ${pages.partNo} as part,
        ${held} as held
      from ${pages}
      join jsonb_to_recordset(${JSON.stringify(readable)}::jsonb)
        as readable("recordId" uuid, "parentId" uuid, "fileId" uuid)
        on ${pages.recordId} = readable."recordId"
        and ${filesOf(sql`readable."fileId"`)}
      where ${pages.recordType} = ${recordType}
    ), turns as (
      select *, row_number() over (
          partition by "parentId", held order by file, page, part
        ) as turn
      from found
      where cardinality(held) > 0
    ), numbered as (
      select "parentId", body, row_number() over (
          partition by "parentId" order by turn, file, page, part
        ) as n
      from turns
    )
    select "parentId", body from numbered
    where n <= ${PARTS_PER_RECORD}
    order by n, "parentId"
    limit ${SEARCH_LIMITS.candidatesPerKind}`);
  for (const row of result.rows as { parentId: string; body: string }[]) {
    text.set(row.parentId, [...(text.get(row.parentId) ?? []), row.body]);
  }
  return text;
}
