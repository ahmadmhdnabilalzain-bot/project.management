# Search

One search over every module of a project: `GET /v1/projects/{projectId}/search?q=&kind=&limit=`.

## How a record is found

1. **Prefilter.** The module that owns the record looks, in its own tables and under row security,
   for records that hold **every word the query requires** somewhere: on the row, on a child row or
   in a file. It uses the `search_words` column the database keeps for each row. This only narrows;
   it decides nothing. It reads text the caller may not, so it never applies a `-word`
   (`querytree`, read by `platform/search/query-tree.ts`): doing so would drop a record and tell the
   caller a word it cannot read. It hands back all the ids, newest change first, and a reader.
2. **Visibility.** The module gives back, of those records, only what the caller may read, by the
   rules of its own register and record page.
3. **Match.** `platform/search/search-sql.ts` matches, ranks, counts and cuts snippets from that
   text and from nothing else. A word the caller may not read cannot make a hit, a count or a
   snippet.

`matchRecords` reads the candidates 2,000 at a time until 2,000 of them have passed steps 2 and 3,
or none are left, so that a near miss or a hidden record never takes the place of an older match. It
reads at most 10,000 candidates of a kind (`SEARCH_LIMITS`), the most recently changed; beyond that
an older match is not found, and the `Search` log line names the kind in `boundReached`.

Nothing is copied into a search index, so there is no second place where visibility is decided, and
a record is searchable the moment it is saved.

## Records with only some of the words

When a kind has fewer full matches than the limit, records that hold some of the words fill the
rest, after the full ones and marked `partial: true`. `total` counts full matches only. The same
three steps decide who sees them, and a record holding a `-word` is never one. There are none for a
single word, a query with `or`, or a phrase (a hyphenated number is read as a phrase). It is a
second prefilter, of the records holding any of the words, and it ranks the newest
`partialCandidatesPerKind` that match.

## Words in files

Of a record's files, one part is read for each word of the query, and at most five parts: a part
that answers the whole query by itself first, then the part with the most words. A query of more
than five words that stand on more than five different pages finds the record only partly.

## Adding a kind

Add a generated `search_words` column to the table in a migration (as the search migration does;
it is not declared in the Drizzle schema, so that reading a row never loads it). Write a
`SearchSource` beside the module's register (`<record>.search.ts`), register it in the module's
`onModuleInit`, add the kind to `SEARCH_KINDS` in `@pm/contracts`, and add its case to
`test/search.session.integration.test.ts`, which holds search to what the record's page answers.

## Words

`public.search_text_v1` and the `public.pm_search` configuration fold Arabic letter forms and digits
and stem both languages (ADR-0016). A query holding a digit also matches inside a reference, without
its separators.

## When a record is not found

- The module is switched off, or the person's role cannot open the record: open its page as them.
- The words are in a field the source does not read: see the module's `*.search.ts`.
- The words are inside a file: drawings and submittals only, and see
  `platform/documents/text/README.md` for a file whose text was not read, and
  `platform/documents/ocr/README.md` for a scan.
- `Search` log lines give the project, kinds, total and duration, never the words.

## Limits

Every row a company holds is checked against its stored words, and each candidate's readable text
is then matched again. A word that thousands of records hold is therefore the slow case: with 5,000
drawings and 5,000 blockers that all match, a search took about 0.45 s on a four-core development
machine (2027-01-01), and about 0.25 s when only one kind matched. An index cannot serve the
prefilter under row security (ADR-0016, F10).

A record's text longer than 200,000 characters is judged in ordered parts of that length
(`textParts`). Single words, and words left out, are judged over all parts. A query with a phrase
must be answered within one part. Past ten parts the middle of the text is not searched.

The answer is sent with `Cache-Control: no-store`.

A phrase (`"fire door"`) is prefiltered by its words and adjacency is checked only in step 3; a
query whose records nearly all fail step 3 reads every candidate.

Accepted gap: inside one company, the time a search takes can differ when a record limited to
another trade holds the word, although the answer does not. Between companies there is no such
difference: row security never hands their rows to the query.
