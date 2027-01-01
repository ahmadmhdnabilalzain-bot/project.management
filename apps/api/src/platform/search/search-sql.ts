import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { SEARCH_LIMITS } from './limits.js';
import { searchableText } from './searchable-text.js';
import type { SearchMatch, SearchPart, SearchRecord } from './search-source.js';

const queryOf = (q: string): SQL =>
  sql`websearch_to_tsquery('public.pm_search', public.search_text_v1(${q}))`;

const vectorOf = (text: SQL): SQL =>
  sql`to_tsvector('public.pm_search', public.search_text_v1(left(${text}, ${sql.raw(String(SEARCH_LIMITS.indexedCharacters))})))`;

/** The words the database keeps of a row of `table` (its generated `search_words` column). */
export const storedWords =
  (table: SQLWrapper): SearchPart =>
  (anyWord) =>
    sql`${table}.search_words @@ ${anyWord}`;

/** The words of the reference alone, for a record of which the caller reads nothing else. */
export const referenceWords =
  (reference: SQLWrapper): SearchPart =>
  (anyWord) =>
    sql`to_tsvector('public.pm_search', public.search_text_v1(${reference})) @@ ${anyWord}`;

/**
 * The same for the rows of `table` that belong to a record. Row by row, never joined into one:
 * a long history would pass the size PostgreSQL allows a search vector, and fail every search.
 */
export const childWords =
  (table: SQLWrapper, belongs: SQL): SearchPart =>
  (anyWord) =>
    sql`exists (select 1 from ${table} where ${belongs} and ${table}.search_words @@ ${anyWord})`;

/**
 * The prefilter sees text the caller may not read, so it must only ever narrow by what more text
 * cannot turn false: it keeps a record that holds any one word the query asks for. A `-word` is
 * never applied here, because a hidden word would then drop a record and so be told to the caller;
 * `querytree` leaves the negations out, and answers `T` when nothing is left to narrow by: such a
 * query (`-word`, also `word or -other`) finds nothing by words, so that it cannot be used to load
 * a whole project. The whole query is applied later, to the readable text alone.
 */
export function searchMatch(q: string): SearchMatch {
  const tree = sql`(select querytree(${queryOf(q)}))`;
  const anyWord = sql`(select coalesce(string_agg(word[1], ' | '), '')::tsquery
    from regexp_matches(${tree}, '(''(?:[^'']|'''')*'')', 'g') as word)`;
  return (reference, ...parts) => {
    const held = sql.join(
      parts.map((part) => part(anyWord)),
      sql` or `,
    );
    return sql`(case ${tree} when 'T' then false when '' then false else ${held} end
      or public.search_code_match_v1(${reference}, ${q}))`;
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
    body: searchableText(record.body.filter(Boolean).join(' '), SEARCH_LIMITS.indexedCharacters),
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
