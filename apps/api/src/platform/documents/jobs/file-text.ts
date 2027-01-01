/**
 * The text of the files of records, for their search sources. Row security gives each company the
 * pages of the files it may read (class GRT, and only while the file is clean), so nothing here
 * decides who reads what.
 */
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import { childWords, type SearchMatch, storedWords } from '../../search/index.js';
import { grtDocumentPages } from './text-job.schema.js';

/** Matching pages read of one record: enough for a snippet and for words spread over pages. */
const PAGES_PER_RECORD = 5;

const filesOf = (recordType: string, records: SQL | undefined) =>
  and(eq(grtDocumentPages.recordType, recordType), records);

/** A record's part of a prefilter: a page of a file on one of `recordIds` holds a word. */
export const fileTextWords = (recordType: string, recordIds: SQL) =>
  childWords(
    grtDocumentPages,
    filesOf(recordType, sql`${grtDocumentPages.recordId} in (${recordIds})`) ?? sql`false`,
  );

/** The pages that hold a word of the query, by the record whose files they are of. */
export async function fileText(
  tx: TenantTransaction,
  recordType: string,
  recordIds: readonly string[],
  match: SearchMatch,
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (recordIds.length === 0) return new Map();
  const { recordId, attachmentId, pageNo, body } = grtDocumentPages;
  const numbered = tx
    .select({
      recordId,
      body,
      n: sql<number>`row_number() over (partition by ${recordId} order by ${attachmentId}, ${pageNo})`.as(
        'n',
      ),
    })
    .from(grtDocumentPages)
    .where(
      and(
        filesOf(recordType, inArray(recordId, [...recordIds])),
        // No reference to match: pages are found by their words alone.
        match(sql`''`, storedWords(grtDocumentPages)),
      ),
    )
    .as('numbered');
  const rows = await tx
    .select({ recordId: numbered.recordId, body: numbered.body })
    .from(numbered)
    .where(sql`${numbered.n} <= ${PAGES_PER_RECORD}`)
    .orderBy(numbered.recordId, numbered.n);
  const pages = new Map<string, string[]>();
  for (const row of rows) pages.set(row.recordId, [...(pages.get(row.recordId) ?? []), row.body]);
  return pages;
}
