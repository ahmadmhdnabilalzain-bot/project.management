# @pm/regulations

The reference of UAE construction rules (`docs/product/source/regulations/`, L-072) as a versioned
knowledge base: the code corpus of ADR-0008 H1. Only that text is in it; nothing from paid
standards. Approvals and dates stay in `@pm/rules`; an entry lists the rule keys that cite it.

## What it gives

- **The knowledge base.** One entry per id of the reference, word for word, with emirate or
  federal, authorities, topic, numbers with units, source link, mark (`V`, `S`, `U`), the date the
  reference was read and a SHA-256 of the text. Everything that is not an entry is kept as a note.
- **`CodeCorpusPort`.** By id, and a deterministic search (English and Arabic questions, no model,
  no outside call). `not_in_reference` never means that no such rule exists.
- **`checkAnswer`.** The only way a drafted answer about a rule may reach a person: it accepts
  fixed frame sentences and whole sentences, tables or lists of a supplied entry, each followed by
  that entry's id in square brackets. Everything else is refused with a reason.
- **`compareWithLimit`.** A measured value against a limit, with units, in code.

## Where an entry belongs

The file says it (an emirate, or federal). An entry of the federal part that its own title or
heading limits to one emirate is filed under that emirate: the list is `ONE_EMIRATE_ONLY` in
`src/files.ts`.

## Run and test

```sh
pnpm --filter @pm/rules run build
pnpm --filter @pm/regulations run build   # writes dist/corpus.json; never committed
pnpm --filter @pm/regulations run test
```

## Deploy

It ships inside the API image (`.dockerignore` lets the reference into the build context). A
change of the reference gives a new `version` with the next build.

The routes belong to the module `regulations`, which is off unless `MODULES_ENABLED=regulations`
is set (`docs/design/module-switch.md`).

## When it breaks

- **The build fails with "does not say when it was read".** A file of the reference lost its
  "Valid on" date.
- **`loses_no_entry_the_reference_defines` fails.** The reference gained or lost entries. Check the
  ids, then the pinned count.
- **`accounts_for_every_line_as_entry_heading_or_left_out_on_purpose` fails.** A line is in no
  entry: either an entry is now cut short (mend the parser), or the text holds no rule (name it in
  `test/left-out.ts` with the reason).
- **A route answers 404 `MODULE_DISABLED`.** The installation has not switched the module on.
- **"an entry id is defined twice".** Two entries of the reference share an id.
- **The API does not start, `corpus.json` missing.** The package was not built.
- **A question finds nothing.** Every word weighs: add a meaning to `src/glossary.ts` when two
  words mean the same, never to make one question pass.

## Known limits

- The search matches words. It does not understand a question, and it never says that an entry
  answers it.
- A quotation is checked word for word, not for the sentences around it: show the whole entry
  beside it.
- Entries without a link in the reference have `sourceFrom: "none"`.
