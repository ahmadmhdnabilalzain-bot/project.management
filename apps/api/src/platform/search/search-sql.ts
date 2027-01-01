import { sql, type SQL } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { SearchMatch, SearchRecord } from './search-source.js';

/** PostgreSQL refuses a tsvector of 1 MB; this keeps far below it. */
const MAX_INDEXED_CHARACTERS = 200_000;

const queryOf = (q: string): SQL =>
  sql`websearch_to_tsquery('public.pm_search', public.search_text_v1(${q}))`;

const vectorOf = (text: SQL): SQL =>
  sql`to_tsvector('public.pm_search', public.search_text_v1(left(${text}, ${sql.raw(String(MAX_INDEXED_CHARACTERS))})))`;

/**
 * The prefilter sees text the caller may not read, so it must only ever narrow by what more text
 * cannot turn false. A `-word` is the opposite: applied here, a hidden word would drop a record and
 * so be told to the caller. `querytree` leaves the negations out, and answers `T` when nothing is
 * left to narrow by. The whole query is applied later, to the readable text alone.
 */
const mayHold = (document: SQL, q: string): SQL =>
  sql`(select case narrow.tree
      when 'T' then true
      when '' then false
      else ${vectorOf(document)} @@ narrow.tree::tsquery
    end
    from (select querytree(${queryOf(q)}) as tree) as narrow)`;

export function searchMatch(q: string): SearchMatch {
  return (reference, ...columns) => {
    const words = [reference, ...columns].filter((column) => column !== undefined);
    const document = sql`concat_ws(' ', ${sql.join(words, sql`, `)})`;
    return sql`(${mayHold(document, q)} or public.search_code_match_v1(${reference}, ${q}))`;
  };
}

export interface RankedRecord {
  readonly record: SearchRecord;
  readonly rank: number;
}

/** A reference that holds the query outranks any word match. */
const CODE_RANK = 10;

/**
 * The authoritative match, over the text the caller reads and nothing else: whatever a prefilter
 * let through, a record is a hit, is counted and is ranked only by these words. Best first, then
 * the most recently changed.
 */
export async function rankRecords(
  tx: TenantTransaction,
  q: string,
  records: readonly SearchRecord[],
): Promise<RankedRecord[]> {
  if (records.length === 0) return [];
  const rows = records.map((record, i) => ({
    i,
    ref: record.reference ?? '',
    head: [record.reference, record.titleEn, record.titleAr].filter(Boolean).join(' '),
    body: record.body.filter(Boolean).join(' '),
    at: record.updatedAt.toISOString(),
  }));
  const ranked = await tx.execute(sql`
    with input as (
      select * from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        as t(i int, ref text, head text, body text, at timestamptz)
    ), document as (
      select i, ref, at,
        setweight(${vectorOf(sql`head`)}, 'A') || setweight(${vectorOf(sql`body`)}, 'C') as words
      from input
    ), scored as (
      select i, at, words @@ ${queryOf(q)} as by_words,
        public.search_code_match_v1(ref, ${q}) as by_code,
        ts_rank_cd(words, ${queryOf(q)}, 1) as score
      from document
    )
    select i, score + case when by_code then ${CODE_RANK} else 0 end as rank
    from scored where by_words or by_code
    order by rank desc, at desc, i`);
  return (ranked.rows as { i: number; rank: number }[]).flatMap(({ i, rank }) => {
    const record = records[i];
    return record === undefined ? [] : [{ record, rank }];
  });
}

/** Which of the words, as written, are among the words asked for. */
export async function matchingWords(
  tx: TenantTransaction,
  q: string,
  words: readonly string[],
): Promise<ReadonlySet<string>> {
  if (words.length === 0) return new Set();
  const found = await tx.execute(sql`
    select word from jsonb_array_elements_text(${JSON.stringify(words)}::jsonb) as t(word)
    where tsvector_to_array(${vectorOf(sql`word`)})
        && tsvector_to_array(${vectorOf(sql`${q}::text`)})
      or public.search_code_match_v1(word, ${q})`);
  return new Set((found.rows as { word: string }[]).map((row) => row.word));
}
