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
 * The parts that hold a word of the query, by search record. Of one record, parts that hold
 * different words of the query come first, so that many pages with one word never crowd out the
 * page with another. Every record keeps those, however many records match; the other parts are
 * bounded across the search. One record gives at most `PARTS_PER_RECORD` of them in all.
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
        and (
          readable."fileId" is null
          or ${pages.attachmentId} = readable."fileId"
          or ${pages.attachmentId} in (
            select ${grtDocumentJobs.resultAttachmentId} from ${grtDocumentJobs}
            where ${grtDocumentJobs.attachmentId} = readable."fileId")
        )
      where ${pages.recordType} = ${recordType}
    ), turns as (
      select *, row_number() over (
          partition by "parentId", held order by file, page, part
        ) as turn
      from found
      where cardinality(held) > 0
    ), numbered as (
      select "parentId", body, turn, row_number() over (
          partition by "parentId" order by turn, file, page, part
        ) as n
      from turns
    ), placed as (
      select "parentId", body, turn, n, row_number() over (order by n, "parentId") as place
      from numbered
      where n <= ${PARTS_PER_RECORD}
    )
    select "parentId", body from placed
    -- The first part of each set of words is what makes a record a hit: never cut off. The bound
    -- is on the further parts, which hold words already read.
    where turn = 1 or place <= ${SEARCH_LIMITS.candidatesPerKind}
    order by n, "parentId"`);
  for (const row of result.rows as { parentId: string; body: string }[]) {
    text.set(row.parentId, [...(text.get(row.parentId) ?? []), row.body]);
  }
  return text;
}
