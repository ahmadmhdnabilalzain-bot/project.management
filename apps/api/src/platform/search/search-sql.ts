import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { SEARCH_LIMITS } from './limits.js';
import { parseQueryTree, type QueryTree } from './query-tree.js';
import { textParts } from './searchable-text.js';
import type { SearchMatch, SearchPart, SearchRecord } from './search-source.js';

const queryOf = (q: string): SQL =>
  sql`websearch_to_tsquery('public.pm_search', public.search_text_v1(${q}))`;

const vectorOf = (text: SQL): SQL =>
  sql`to_tsvector('public.pm_search', public.search_text_v1(left(${text}, ${sql.raw(String(SEARCH_LIMITS.indexedCharacters))})))`;

/** The words the database keeps of a row of `table` (its generated `search_words` column). */
export const storedWords =
  (table: SQLWrapper): SearchPart =>
  (word) =>
    sql`${table}.search_words @@ ${word}`;

/** The words of the reference alone, for a record of which the caller reads nothing else. */
export const referenceWords =
  (reference: SQLWrapper): SearchPart =>
  (word) =>
    sql`to_tsvector('public.pm_search', public.search_text_v1(${reference})) @@ ${word}`;

/**
 * The same for the rows of `table` that belong to a record. Row by row, never joined into one:
 * a long history would pass the size PostgreSQL allows a search vector, and fail every search.
 */
export const childWords =
  (table: SQLWrapper, belongs: SQL): SearchPart =>
  (word) =>
    sql`exists (select 1 from ${table} where ${belongs} and ${table}.search_words @@ ${word})`;

/**
 * A reference matches only a query that holds a digit (`search_code_match_v1`). Asked here, the
 * function is not called for every row of a search that it could never answer.
 */
const codeMatch = (reference: SQLWrapper, q: string): SQL =>
  /\p{Nd}/u.test(q) ? sql`public.search_code_match_v1(${reference}, ${q})` : sql`false`;

/** Every word the tree requires is held by some row or part of the record. */
function holds(tree: QueryTree, parts: readonly SearchPart[]): SQL {
  if ('word' in tree) {
    const word = sql`${tree.word}::tsquery`;
    return sql`(${sql.join(
      parts.map((part) => part(word)),
      sql` or `,
    )})`;
  }
  const [each, joiner] = 'all' in tree ? [tree.all, sql` and `] : [tree.any, sql` or `];
  return sql`(${sql.join(
    each.map((one) => holds(one, parts)),
    joiner,
  )})`;
}

/**
 * The prefilter of one search. It sees text the caller may not read, so it must only ever narrow by
 * what more text cannot turn false: it keeps a record that holds, somewhere, every word the query
 * requires. A `-word` is never applied here, because a hidden word would then drop a record and so
 * be told to the caller; `querytree` leaves the negations out, and a query that leaves nothing to
 * narrow by (`-word`, also `word or -other`) finds nothing by words, so that it cannot be used to
 * load a whole project. The whole query is applied later, to the readable text alone.
 */
export async function searchMatch(tx: TenantTransaction, q: string): Promise<SearchMatch> {
  const asked = await tx.execute(sql`select querytree(${queryOf(q)}) as tree`);
  const tree = parseQueryTree((asked.rows as { tree: string }[])[0]?.tree ?? '');
  const match = (reference: SQLWrapper, ...parts: SearchPart[]): SQL =>
    sql`(${tree ? holds(tree, parts) : sql`false`} or ${codeMatch(reference, q)})`;
  const wordsHeld = (column: SQLWrapper): SQL =>
    sql`array(select unnest(tsvector_to_array(${column}))
      intersect select unnest(tsvector_to_array(${vectorOf(sql`${q}::text`)})))`;
  return Object.assign(match, { wordsHeld });
}

export interface RankedRecord {
  readonly record: SearchRecord;
  readonly rank: number;
}

/** Above any word score, which the normalisation (33) keeps below 1. */
const CODE_RANK = 10;

/**
 * The authoritative match, over the text the caller reads and nothing else: whatever a prefilter
 * let through, a record is a hit, is counted and is ranked only by these words. A hit by its
 * reference comes first, then the best by words, then the most recently changed.
 *
 * A long record is judged in parts. Its words, and what a query leaves out, are judged over all of
 * them; a phrase must stand within one part.
 */
export async function rankRecords(
  tx: TenantTransaction,
  q: string,
  records: readonly SearchRecord[],
): Promise<RankedRecord[]> {
  if (records.length === 0) return [];
  const { indexedCharacters, indexedParts } = SEARCH_LIMITS;
  const rows = records.map((record, i) => ({
    i,
    ref: record.reference ?? '',
    head: [record.reference, record.titleEn, record.titleAr].filter(Boolean).join(' '),
    parts: textParts(record.body.filter(Boolean).join(' '), indexedCharacters, indexedParts),
    at: record.updatedAt.toISOString(),
  }));
  const ranked = await tx.execute(sql`
    with input as (
      select * from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        as t(i int, ref text, head text, parts jsonb, at timestamptz)
    ), piece as materialized (
      select i, jsonb_array_length(parts) > 1 as long,
        setweight(${vectorOf(sql`head`)}, 'A') || setweight(${vectorOf(sql`part`)}, 'C') as words
      from input cross join lateral jsonb_array_elements_text(parts) as p(part)
    ), judged as (
      select i, bool_or(words @@ ${queryOf(q)}) as in_a_part,
        max(ts_rank_cd(words, ${queryOf(q)}, 33)) as score
      from piece group by i
    ), asked as (
      -- Also with no minus sign, which the parser would otherwise keep on a number left out.
      select tsvector_to_array(${vectorOf(sql`${q}::text`)}
        || ${vectorOf(sql`replace(${q}, '-', ' ')`)}) as words
    ), whole as (
      -- Only the words the query names, so that no length of text passes the size of a vector.
      select i, array_to_tsvector(array_agg(distinct word)) as words
      from piece cross join asked cross join lateral unnest(tsvector_to_array(piece.words)) as w(word)
      where long and word = any(asked.words) group by i
    ), scored as (
      select i, at, score, public.search_code_match_v1(ref, ${q}) as by_code,
        case when whole.words is null or ${queryOf(q)}::text like '%<%' then in_a_part
          else whole.words @@ ${queryOf(q)} end as by_words
      from input join judged using (i) left join whole using (i)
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
