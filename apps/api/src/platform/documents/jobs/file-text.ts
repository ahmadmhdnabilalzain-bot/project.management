/**
 * The text of the files of records, for their search sources.
 *
 * Two rules decide who is given a part. Row security: a company reads the parts of files on
 * records it holds, and only while the file is clean. The source: it names the records whose page
 * the person may open and, where that page shows one file only, that file.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { childWords, type SearchMatch } from '../../search/index.js';
import { grtDocumentJobs } from './document-job.schema.js';
import { grtDocumentPages } from './text-job.schema.js';

/** Parts read of one search record at most: the bound when a query holds many words. */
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
 * The parts that hold the query's words, by search record: for each word, one part that holds it,
 * so that no page with one word crowds out the page with another. A part that answers the whole
 * query by itself comes before one that does not (a phrase must stand within a part), then the
 * part with the most words. One record gives at most `PARTS_PER_RECORD` of them, so a search
 * reads at most that many parts of each record and no more than the query has words.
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
  const answers = match.answers(sql`${pages}.search_words`);
  const result = await tx.execute(sql`
    with found as (
      select readable."parentId", ${pages.body} as body,
        ${pages.attachmentId} as file, ${pages.pageNo} as page, ${pages.partNo} as part,
        ${held} as held, ${answers} as answers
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
    ), by_word as (
      select found.*, row_number() over (
          partition by "parentId", word
          order by answers desc, cardinality(held) desc, file, page, part
        ) as nth
      from found cross join lateral unnest(held) as w(word)
    ), kept as (
      select distinct "parentId", body, file, page, part, answers, cardinality(held) as words
      from by_word where nth = 1
    ), numbered as (
      select "parentId", body, row_number() over (
          partition by "parentId" order by answers desc, words desc, file, page, part
        ) as n
      from kept
    )
    select "parentId", body from numbered
    where n <= ${PARTS_PER_RECORD}
    order by n, "parentId"`);
  for (const row of result.rows as { parentId: string; body: string }[]) {
    text.set(row.parentId, [...(text.get(row.parentId) ?? []), row.body]);
  }
  return text;
}
