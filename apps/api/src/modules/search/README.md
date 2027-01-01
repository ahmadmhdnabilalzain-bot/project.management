# Search

One search over every module of a project: `GET /v1/projects/{projectId}/search?q=&kind=&limit=`.

## How a record is found

1. **Prefilter.** The module that owns the record looks for the words in its own tables, under row
   security. This only narrows; it decides nothing.
2. **Visibility.** The module gives back, of those records, only what the caller may read, by the
   rules of its own register and record page.
3. **Match.** `platform/search/search-sql.ts` matches, ranks, counts and cuts snippets from that
   text and from nothing else. A word the caller may not read cannot make a hit, a count or a
   snippet.

Nothing is copied into a search index, so there is no second place where visibility is decided, and
a record is searchable the moment it is saved.

## Adding a kind

Write a `SearchSource` beside the module's register (`<record>.search.ts`), register it in the
module's `onModuleInit`, add the kind to `SEARCH_KINDS` in `@pm/contracts`, and add its case to
`test/search.session.integration.test.ts`, which holds search to what the record's page answers.

## Words

`public.search_text_v1` and the `public.pm_search` configuration fold Arabic letter forms and digits
and stem both languages (ADR-0016). A query holding a digit also matches inside a reference, without
its separators.

## When a record is not found

- The module is switched off, or the person's role cannot open the record: open its page as them.
- The words are in a field the source does not read: see the module's `*.search.ts`.
- The words are inside a file: file text is not read here yet.
- `Search` log lines give the project, kinds, total and duration, never the words.

## Limits

One query reads every candidate a module has; the cost grows with the number of matching records of
the project. A stored index can be added behind the prefilter without changing steps 2 and 3.
