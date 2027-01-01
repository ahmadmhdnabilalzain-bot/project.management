# 0016. Search records and attachment text inside PostgreSQL, behind a search port

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session (technical decision, drafted by a worker session)

## Context

Universal search (U-02, release R1) is "the core daily need": find the right drawing, letter or RFI in seconds across every record and every attachment (L-016). Spec 01 section 8.5 fixes the product behaviour, and these acceptance criteria apply:

- **AC-17:** a scanned Arabic PDF is found by an Arabic word, with the page number.
- **AC-29:** an Arabic query with diacritics matches the same word without them.
- **AC-30:** a record the user may not view never appears, and the result count excludes it.
- **Latency:** search p95 of 800 ms (spec 01 non-functional table).

Constraints from earlier decisions:

- **Tenancy.** One project is hosted by one tenant, and several parties (contractor, consultant, developer, subcontractor) work inside it. Row-level security (RLS) separates tenants. Table classes TEN, WSH, GRT and PRV separate parties (ADR-0005 and its amendments in PR #42). The policy service decides visibility beyond RLS (spec 01 section 3.2, conditions A1 to A8). Search is a named side channel in threat T-02, whose first control says the A1 to A4 predicates must run in the query and never as a filter after the fetch.
- **Portable production (ADR-0012, L-031).** Each client's production is containers, PostgreSQL 16+ with RLS, an S3 API, OIDC, Valkey, SMTP and a key-management port. Every extra stateful service is a per-client operations job. Demos run on Render and Neon with synthetic data.
- **Government clients (L-030).** Data stays in the client's chosen country. Fewer products to patch and certify is better.
- **Events (ADR-0013).** Changes arrive as a transactional outbox with thin signed events (ids and status, S0 and S1 only) and idempotent consumers.
- **Attachments (ADR-0007).** The pipeline already extracts text and runs Arabic and English OCR "indexed for search (U-02)". It stores a confidence per page and provenance (source version, page).
- **Stack (ADR-0004).** Full-text search starts in PostgreSQL, with a dedicated engine only when measured need requires one.
- **Bilingual.** English and Arabic everywhere, often mixed in one record.

What happens if nothing is decided: each module grows its own `ILIKE` list filter, Arabic variants do not match, and the side channel in T-02 stays open.

### Verified facts this decision rests on

Every row was checked on 2026-12-07. "Tested" means run by the author on PostgreSQL 16.15 (Ubuntu package), database `C.UTF-8`, in the worker container. PostgreSQL 17 and 18 were **not** run. Official sources are linked.

| # | Fact | Evidence |
| --- | --- | --- |
| F1 | PostgreSQL 16, 17 and 18 ship an `arabic` text search configuration and an `arabic_stem` Snowball dictionary. The Snowball build lists `stem_UTF_8_arabic` in `REL_15` to `REL_18` (`src/backend/snowball/Makefile`), and `snowball_create.pl` lists `arabic` in `@languages` for `REL_16` to `REL_18`. Tested: `pg_ts_config` on 16.15 lists `arabic`. | [Makefile REL_16](https://github.com/postgres/postgres/blob/REL_16_STABLE/src/backend/snowball/Makefile), [snowball_create.pl REL_18](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/snowball/snowball_create.pl) |
| F2 | There is **no Arabic stop-word file**: `src/backend/snowball/stopwords/arabic.stop` returns 404 in `REL_16` and `REL_18`, while `english.stop` and `turkish.stop` exist. So no Arabic stop words are removed. | raw.githubusercontent.com, same paths |
| F3 | The PostgreSQL 16 and 18 documentation pages on dictionaries, configuration, controls, indexes, limitations and the text search introduction do not mention Arabic at all (searched). The Snowball section describes the template generically, so Arabic support is only visible in the catalogue and the source, which is why this ADR does not rely on the manual. | [12.6.6 Snowball dictionary](https://www.postgresql.org/docs/16/textsearch-dictionaries.html) |
| F4 | The default parser keeps combining marks and tatweel inside one `word` token, so a stored word with tashkeel is a different token from the bare word. Arabic-Indic digits (`١٢٣`) are `word` tokens, not numbers. `A-101-Rev3` becomes `asciiword` "A", `int` "-101" (with the minus sign) and `numword` "Rev3". `STR/ARC-0042_B` is one `file` token. Tested with `ts_debug`. | author test |
| F5 | `arabic_stem` already folds tashkeel, tatweel, alef variants and ta marbuta: `كَتَبَ` becomes `كتب`, `إبراهيم` and `ابراهيم` match, and `مدرسة` and `مدرسه` both become `مدرس`. It does **not** unify the final ya with alef maqsura: raw `على` stems to `عل` while `علي` stays `علي`. Tested. | author test |
| F6 | The stock `unaccent` leaves Arabic unchanged (`مُحَمَّد` returns as is), and `unaccent(text)` is STABLE, not IMMUTABLE, so it cannot be used in an index expression as is. Tested. | [unaccent](https://www.postgresql.org/docs/16/unaccent.html), author test |
| F7 | `pg_trgm` returns **no trigrams for Arabic** in a database whose `LC_CTYPE` is `C` (`show_trgm('مدرسة')` returns `{}`), and works under `C.UTF-8`. So trigram search silently fails on a database with the wrong ctype. `lower()` also does not fold `ÄÖ` under `C`. Tested. The `en_US.UTF-8` and ICU-provider cases are UNVERIFIED. | [pg_trgm](https://www.postgresql.org/docs/16/pgtrgm.html), author test |
| F8 | RLS policy expressions run before any user condition, except leakproof functions. The system enforces policies "before any user-supplied conditions ... that contain non-leakproof functions". Only a superuser can mark a function `LEAKPROOF`. | [Row security policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html), [CREATE FUNCTION](https://www.postgresql.org/docs/16/sql-createfunction.html) |
| F9 | In PostgreSQL 16.15 (`pg_proc.proleakproof`) **not leakproof:** `ts_match_vq` (the `@@` operator), `similarity_op` and `word_similarity_op` (the `%` and `<%` trigram operators), `textlike`, `texticlike` (`LIKE`, `ILIKE`), `arrayoverlap` and `arraycontains` (`&&`, `@>`), `ts_headline`, `ts_rank`, `unaccent`, `lower`. **Leakproof:** `starts_with`, `texteq`, `uuid_eq`, `int4eq`, `int8eq`, `timestamptz_eq`. Tested. | author test |
| F10 | Consequence of F8 and F9, **tested**: under RLS the planner does not use the GIN index for `tsv @@ query`. It reads every row of the caller's tenant and project scope through the btree and applies `@@` as a filter. Measured below. | author test, see "Measured results" |
| F11 | `ts_rank` and `ts_rank_cd` "do not use any global information". A rank for one document does not depend on other documents, so relevance cannot leak corpus statistics across parties or tenants. | [Controls, ranking](https://www.postgresql.org/docs/16/textsearch-controls.html) |
| F12 | Limits: a lexeme must be shorter than 2 KB, a `tsvector` shorter than 1 MB, and positions are at most 16,383. A long OCR document therefore cannot be one row. | [12.11 Limitations](https://www.postgresql.org/docs/16/textsearch-limitations.html) |
| F13 | The managed demo providers list the extensions this design uses: Neon lists `pg_trgm`, `unaccent` and `btree_gin`, and Render lists them too. Role and ctype behaviour on both is UNVERIFIED (see readiness check in decision 2). | [Neon extensions](https://neon.com/docs/extensions/pg-extensions), [Render extensions](https://render.com/docs/postgresql-extensions) |
| F14 | External engines: OpenSearch is Apache-2.0 and has document-level security that applies a role's query as a filter, with the advice to keep those queries simple. Meilisearch Community is MIT, and its Enterprise Edition (sharding and other features) is Business Source License 1.1 with a commercial agreement for production use. Meilisearch scopes users with tenant tokens that embed filters. Typesense is GPL-3.0. Arabic analysis quality of each engine, and Meilisearch high availability in the Community edition, are UNVERIFIED. | [OpenSearch LICENSE](https://github.com/opensearch-project/OpenSearch/blob/main/LICENSE.txt), [OpenSearch DLS](https://docs.opensearch.org/docs/latest/security/access-control/document-level-security/), [Meilisearch README](https://github.com/meilisearch/meilisearch), [tenant tokens](https://www.meilisearch.com/docs/learn/security/multitenancy_tenant_tokens), [Typesense LICENSE](https://github.com/typesense/typesense/blob/master/LICENSE.txt) |

### Measured results

All numbers are **indicative sandbox figures**, not acceptance evidence. They come from one container, PostgreSQL 16.15, a warm cache and synthetic data: 300,000 entries (one project of 200,000 and twenty of 5,000), a Zipf-distributed vocabulary of 20,000 words (half Arabic-script, half Latin), 50 words (about 320 bytes) per entry, and the `simple` configuration. Term frequency inside the 200,000-entry project: rare 253 matches, mid 1,971 (1%), high 56,788 (28%).

| Query path | Rare | Mid | High |
| --- | --- | --- | --- |
| A. RLS forced on the table, stored `tsvector`, GIN unusable (F10) | 126 ms | 116 ms | 140 ms |
| B. Same data, definer function with explicit predicates, rank over all matches | 2.7 ms | 9 to 18 ms | 284 ms |
| C. Chosen design: definer function, expression GIN prefixed by `project_id`, window of 2,000 newest matches, ranked, top 25 | 10 ms | 67 to 96 ms | 166 to 187 ms |

- **Path A scales with the size of the caller's scope, not with the number of matches.** On a 4,000-row project it took 9.6 ms against 0.9 ms with the same predicates written explicitly. Extrapolating linearly to the 2 million rows per project of the spec 01 seeded dataset gives roughly 1.2 to 1.4 s per search. That is an extrapolation and it misses the 800 ms budget.
- **Path C on a 5,000-entry project took 2 ms** for the mid term, so a small project is not slowed by a large one, because the `btree_gin` index is prefixed by `project_id` and its plan shows `Index Cond` on both `project_id` and the tsvector expression.
- **Hydrating 25 rows under RLS and building 25 highlights** took about 65 ms (measured together with the mid-term candidate query).
- **Size per million entries** (320-byte body plus a 200-character title, no stored `tsvector`): heap 598 MB, GIN 213 MB (217 MB with the `project_id` prefix), btree on `(tenant_id, project_id, id)` 57 MB. Total about 0.87 GB per million entries before trigram indexes. A stored `tsvector` roughly doubled the heap in the first run, so it is not stored.
- **Isolation check inside the test:** with the tenant variable set to a different tenant, both the definer function and a direct `SELECT` returned zero rows.
- **Not measured:** trigram lanes. A first probe used synthetic codes with heavy duplication and was not representative, so this ADR sets targets for them instead of claiming results.

## Decision

**Search runs inside the primary PostgreSQL database (full-text search plus `pg_trgm`), behind a `SearchPort`. The engine returns candidate ids only. PostgreSQL, under RLS and the policy service, decides what the caller sees and renders every snippet.** An external engine is a later adapter behind the same port, not part of R1.

### 1. Engine

PostgreSQL full-text search and `pg_trgm` in the same database as the records, in release R1. The decision criteria and the result:

| Criterion | PostgreSQL FTS + `pg_trgm` | External engine (OpenSearch, Meilisearch, Typesense) |
| --- | --- | --- |
| Portable per-client production (ADR-0012) | No new service. Same backup, restore, monitoring, patching and identity as the database | One more stateful service per client: install, sizing, backups, upgrades, support access. OpenSearch typically needs a multi-node cluster for high availability (UNVERIFIED here) |
| Government hosting | One processor and one data store to certify and keep in-country | A second data store with the same data, a second set of patches and access reviews |
| Permission filtering | Same transaction, same RLS, same policy predicates. No second copy of access rules | Access rules duplicated into the engine as filters or tokens, and kept in sync (revocation lag) |
| Ranking leakage | `ts_rank` uses no corpus statistics (F11) | Engines with corpus-wide term statistics can leak them across parties unless indexes are separate |
| Arabic | Snowball stemmer plus our own normaliser (decision 2), verified above | Lucene-family analysers are mature for Arabic, but this ADR did not verify any engine (F14) |
| Typo tolerance, facets, scale | Adequate for the R1 pilot with bounds (decision 5). Weaker at hundreds of millions of entries | Stronger |
| Licence | PostgreSQL licence, already in the stack | OpenSearch Apache-2.0 is the only candidate with no commercial or copyleft constraint (F14) |
| Cost | No new hosting cost | Extra nodes and operations per client |

PostgreSQL wins on portability, government hosting and operations cost, and it keeps one permission model. Its limits (relevance tuning, very large corpora) are handled by explicit bounds now and an upgrade path later.

**Upgrade path to an external engine** (no model change):

- The port is `SearchPort` in `apps/api/src/modules/search/` (domain layer, no framework imports): `query(request, scope)`, `upsert(entries)`, `remove(refs)`, `reindex(job)`.
- The R1 adapter is `PostgresSearchAdapter`. A later `OpenSearchAdapter` would consume the **same** outbox events and the same projection port (decision 4), so no module changes.
- **The invariant that survives the swap:** the engine returns only candidate entry ids and scores. The API then reads those ids from PostgreSQL under RLS, applies the policy check, and builds snippets from PostgreSQL text. An engine bug or a stale engine copy therefore cannot reveal text or a record the caller may not see.
- A contract test suite (`SearchPortContract`) runs against every adapter. It contains the isolation tests of the test plan.
- OpenSearch is the default candidate for a future adapter because of its licence (F14). Choosing it needs its own ADR and a spike on Arabic quality, document-level security and operations cost.
- **Revisit triggers (numbers):** search p95 above 800 ms for three consecutive weeks while database CPU is below 70%; the candidate window truncates on more than 20% of multi-term queries; search tables above 300 GB in one database; the golden relevance set (decision 5) stays below its bar after tuning; or a client needs facets over more than 2,000 matches or fuzzy matching beyond one edit.

Hosted search services are rejected by policy: they would move tenant text outside the client's chosen country and outside ADR-0005's residency rule.

### 2. Arabic and English text pipeline

**One normaliser, used at index time and at query time.** It is a pure SQL function `search_normalize(text)` that is `IMMUTABLE`, so it can sit in an index expression. Source columns are never changed: the original text is stored and shown, and only the search copy is normalised.

| Step | Rule (version 1) | Why |
| --- | --- | --- |
| Case | `lower()` | Latin codes and words |
| Marks | Delete U+064B to U+065F (tashkeel), U+0670 (dagger alef) and U+0640 (tatweel) | F4: otherwise the stored token differs from the bare word. Satisfies AC-29 |
| Alef | `أ إ آ ٱ` become `ا` | Spelling variants |
| Ya | `ى` becomes `ي`, and Persian `ی` becomes `ي` | F5: the stemmer does not unify alef maqsura with ya |
| Ta marbuta | `ة` becomes `ه` | Common typing variant |
| Kaf | Persian `ک` becomes `ك` | Keyboards that produce Persian forms |
| Digits | Arabic-Indic `٠-٩` and Persian `۰-۹` become `0-9` | F4: the parser does not treat them as numbers |

Hamza on waw and ya (`ؤ`, `ئ`) is **not** folded. The table above states what the golden tests (test plan) pin down. Persian ya and kaf folding are specified here and verified by the first slice's golden tests, not yet tested.

**Configuration.** `CREATE TEXT SEARCH CONFIGURATION pm_search (COPY = pg_catalog.english)`, then `ALTER ... ALTER MAPPING FOR word, hword_part, hword WITH arabic_stem`. Latin words get the English stemmer and Arabic-script words get `arabic_stem`. Tested on 16.15: `مخطط الطابق الأول` is found by the phrase `الطابق الاول`, `مُحَمَّد` by `محمد`, `١٢٣` by `123`, `إبراهيم` by `ابراهيم`, `على` and `علي` both become `عل`, and the prefix `مهند:*` matches `مهندسون`. Known costs: `على` ("on") and `علي` ("Ali") collapse to one lexeme, so person names also go through the trigram lane; and the English configuration drops English stop words, so a bare `A` in `A-101` is dropped from the full-text lane (the code lane keeps it).

**No stock `unaccent`** (F6): it does nothing for Arabic and is not immutable. Latin accent folding is deferred until a measured need appears.

**Mixed-script codes.** The default parser mangles codes (F4), so codes get their own lane:

- `search_split_codes(text)` replaces `-`, `_`, `/` and `.` between letters and digits with a space before tokenising. `STR-ARC-0042-Rev3 / MEP_101.2` becomes the tokens `str arc 0042 rev3 mep 101 2`, and the phrase `str-arc-0042` matches it (tested).
- Every entry also stores `code_key`: the normalised reference with separators and spaces removed (`str-arc-0042-rev3` becomes `strarc0042rev3`). A btree prefix lookup on `code_key` uses `starts_with` (leakproof, F9) and finds `A101`, `A-101` and `A 101` alike. A trigram index on `code_key` gives typo tolerance for codes.

**Versioning.** The normaliser, the splitter and the configuration are versioned by name (`search_normalize_v1`, index `norm_version`). A change ships as a new function, a new `CREATE INDEX CONCURRENTLY` and a reindex, then the old index is dropped (expand and contract, standards section 8).

**Environment readiness check.** Because of F7, `/readyz` and the migration run a self-test and fail with a named error if any of these is false: `show_trgm('مدرسة') <> '{}'`; `search_normalize('ÄÖ') = 'äö'`; the golden Arabic stems match on the running major version. This guards against a database created with the wrong ctype on a client or demo host, and against Snowball differences between PostgreSQL majors (UNVERIFIED for 17 and 18).

### 3. Security: results, counts, snippets and leakproof functions

**3.1 Why a definer function.** Under forced RLS the GIN index is unusable for `@@` and `%` (F8, F9, F10), which costs 1.2 to 1.4 s at spec scale. Making operators leakproof needs a superuser (F8) and a change to built-in catalogue entries. Managed providers normally withhold a true superuser (UNVERIFIED for Neon and Render), so that path is not portable.

The leader accepted this as **the one registered exception to "force row level security"**, on these conditions, all binding:

- **a. Owner.** The search tables are owned by `pm_search`: `NOLOGIN`, not superuser, `rolbypassrls = false`, and `pm_app` is not a member. RLS is **enabled but not forced**, with the class policies of ADR-0005 Amendment 2 defined on them, so the policies apply to every role except that owner (a table owner skips RLS unless it is forced, the same page as F8).
- **b. One function.** `search_candidates` is the **only function `pm_search` owns**. It is `SECURITY DEFINER`, pins `search_path = pg_catalog, pg_temp`, has `EXECUTE` revoked from `PUBLIC` and granted to `pm_app`, and:
  - schema-qualifies `search_tsv`, `search_normalize_v1` and every table it names, the same as the writer functions;
  - reads the tenant **only** from `app.tenant_id` and fails closed (raises) when it is unset, and applies tenant equality itself whatever scope is passed in;
  - reads `app.project_id` and `app.party_org_id` the same way and applies the compiled scope (3.3) as typed parameters, never as dynamic SQL;
  - for GRT rows, compiles the live grant-existence check (`record_party_grant`, which `pm_search` can therefore `SELECT`) into its own predicate, so a revoked row never takes up the window; step 2 re-checks it under RLS as defence in depth;
  - returns **ids and rank only**, never text or lexemes;
  - enforces the window limit (2,000) inside the function, so a caller cannot ask for more.
- **c. Step 2 hides drops.** Step 2 reads entry rows as `pm_app` under RLS and silently drops any id it cannot see. The response never reveals a dropped id or how many were dropped.
- **d. Registry.** The **FORCE exceptions** are the three search tables with `search_candidates` and, separately, `chat_is_member` (ADR-0020), and nothing else. The writer functions below are registered definer functions, not FORCE exceptions, because RLS fully applies to them. CI fails on any other non-forced tenant table, and on any other definer function that reads tenant tables and is not registered.
- **e. Mutation tests.** Removing the tenant predicate, the project predicate or the party predicate from the function must make an isolation test fail (test plan). Removing the grant-existence predicate for GRT rows from step 1 must fail the revoked-grant test (condition h).
- **f. Crowding.** The function applies every compiled predicate **inside** the window, so candidates hidden from the caller never occupy it. When the window fills, the response says more results may exist (`mayHaveMore`), computed from step 1's count and independent of step 2 drops. Hidden candidates can therefore never silently push visible matches out.
- **g. Grants.** `pm_app` has `SELECT` only on the search tables. It has no `INSERT`, `UPDATE` or `DELETE`.
- **h. Grant read (GRT).** The candidate function must read the live grants, so `pm_search` gets `GRANT SELECT ON record_party_grant`. That table is class WSH with forced RLS, so the policies still apply to `pm_search`, and a `SELECT` policy `TO pm_search` carries the tenant predicate and the project predicate (`tenant_id` and `project_id` equal their settings), and nothing broader. The function identifies the caller's party from **exactly these transaction settings, never from arguments:** `app.tenant_id` (tenant), `app.project_id` (project) and `app.party_org_id` (the caller's organisation row in the host tenant). It matches `record_party_grant.org_id` to `app.party_org_id` for the record's type and id. No participant setting is read, because grants are per organisation. This grant and its policy are a fitness-registry entry, and `pm_search` holds no other privilege on any table outside the search tables. Isolation test: a live grant is found, and a revoked grant is not.
- **Writes (leader ruling).** Indexing goes through `search_upsert` and `search_remove`, `SECURITY DEFINER` functions owned by a second `NOLOGIN` role `pm_search_writer`. That role does **not** own the search tables, so RLS and its `WITH CHECK` clauses apply to every write. Conditions:
  - `pm_search_writer` has `rolbypassrls = false` and holds `SELECT`, `INSERT`, `UPDATE` and `DELETE` on exactly the search tables and nothing else, plus `USAGE` on the schema if needed. `SELECT` is required because `INSERT ... ON CONFLICT DO UPDATE` with the `source_version` guard, and `UPDATE` or `DELETE` with a `WHERE` clause, read the existing row, and row security applies the `SELECT` policies to it.
  - Both functions pin `search_path = pg_catalog, pg_temp`, schema-qualify every object they name (including `search_normalize_v1`), read the tenant from `app.tenant_id` and fail closed when it is unset (the tenant is never an argument), and accept only the registered source types.
  - `REVOKE EXECUTE ... FROM PUBLIC`, then `EXECUTE` goes to the indexer's runtime role only (the ADR-0013 consumer role), never to `pm_app`'s request path.
  - The indexer sets `app.tenant_id`, `app.project_id` and `app.party_org_id` from the event's record (the owning organisation for PRV rows), never from a caller. When a move between classes needs a delete and then an insert (for example WIP to shared), it **re-sets the transaction settings between the delete and the insert**, because the two rows can belong to different organisations.
  - Both functions are listed in the fitness registry next to `search_candidates`. The FORCE exception is `search_candidates` (together with `chat_is_member`, ADR-0020). `search_upsert` and `search_remove` are registered definer functions, not FORCE exceptions. Mutation tests: dropping the tenant check must fail a test, and writing to another tenant must fail a test. The first test asserts **the function's own error**, because the `WITH CHECK` clause below is a second barrier and would otherwise hide the mutation.
- **Rationale.** This has the same trust shape as the external-engine port of decision 1: ids leave RLS, and rendering stays under RLS. A GIN index cannot serve the non-leakproof `@@` match under RLS (F8, F9, F10).
- Writing the predicates explicitly makes them ordinary leakproof equalities on `project_id`, which lets the planner use the `project_id`-prefixed GIN index (path C).

**3.2 Three steps, so RLS stays an independent barrier.**

1. **Candidates (definer function, per project).** Returns only `(entry_id, rank)` for at most a window of 2,000 entries. Never text, never lexemes.
2. **Confirm and hydrate (as `pm_app`, same transaction).** Reads the entry rows by primary key `entry_id = ANY($ids)`. RLS applies in full, including the PRV restrictive policy and the live `record_party_grant` check for GRT. Anything the policies hide is dropped here. The total, the facets and the snippets are computed only from rows that survive this step.
3. **Policy check on the page.** The policy service evaluates `canView` on the returned page (at most 50 rows) with live record attributes. A row it denies is dropped and `search_scope_drift_total` is incremented. The expected value is zero. Any sustained non-zero value is an alert, because it means the compiled predicate and the policy service disagree.

A bug in step 1 therefore cannot leak a row. A grant revoked a second ago is enforced live in step 2, with no wait for the index.

**3.3 Compiling the policy into the query (T-02 control 1).** The policy service returns a `SearchScope` for `search:query`. **`SearchScope` is an engine-neutral predicate AST, not SQL.** Its nodes are a closed vocabulary: `and`, `or`, `not`, `eq(attribute, value)`, `in(attribute, values)`, `prefix(attribute, value)` and `contains(attribute, value)`, over a fixed list of entry attributes. Per allowed record type it carries the compiled A2 (party), A3 (discipline and trade), A4 (location prefixes), A5 (own records), A7 (clearance) and A8 (access list) conditions. Each adapter translates the AST: the PostgreSQL adapter maps it onto the typed parameters of `search_candidates` (A4 becomes `starts_with(location_path, prefix)`, never `LIKE`), and a later OpenSearch adapter would map it to a boolean filter. Unknown attributes or nodes are rejected, so a scope can never smuggle in free SQL.

- **Rule:** a record type is searchable only if its `view` policy is *fully compilable* to those attributes. The policy service declares this per resource, and a fitness test fails if a type is registered for search without the declaration. Types that cannot meet the rule stay out of global search and keep their module list filter.
- A property-based test generates random principals and records and asserts that the compiled predicate and `canView` agree.

**3.4 What is indexed, and what never is.**

- Indexed: titles, reference numbers, S0 text, party-internal S1 text (in PRV rows owned by the author's organisation), and attachment text.
- **Never indexed, logged or snippeted:** S3 personal data and S4 wage and bank data. S2 commercial fields (rates, prices, amounts) are not indexed either. A record type whose existence needs commercial clearance carries `min_clearance` and is filtered by it.
- **Personnel records are out of global search in R1.** Their module's own list filter serves them under the S3 rules (spec 06 R-3).
- Record types that exist only for the owning party (tender, rate build-up, bid decision) are PRV rows.
- **Class CON is not indexed (fail closed, L-039).** Records of table class CON (contract-scoped money: subcontract IPCs, variations, payment certificates, valuations) are **not indexed** until ADR-0005 Amendment 2 and the CON policy land. A fitness test fails if a CON-class type is registered for search. **The CON class covers child, rendition and page rows too:** no page row is written when the parent link is a CON record, for example the PDF of a subcontract payment certificate. When the policy lands, a sibling table `search_entry_con` is added with `contract_id` and the `contract_party` membership predicate, in the same three-step pipeline. One class per table is binding: never a nullable `contract_id` with a conditional policy.

**3.5 Table classes (ADR-0005 Amendment 2).** One physical table per class, so a table never mixes classes:

| Table | Class | Holds | Policy |
| --- | --- | --- | --- |
| `search_entry_wsh` | WSH | S0 text of workspace-shared records and document pages | tenant and project equal their variables |
| `search_entry_grt` | GRT | S0 text of records shared by grant that are not contract-scoped money (class CON records are not indexed, 3.4) | WSH predicate plus the live `record_party_grant` check |
| `search_entry_prv` | PRV | S1 text and WIP document pages, owned by one organisation | tenant, project and `owner_org_id` equal their variables |

**Policy shape.** `pm_search_writer` is not the table owner, so the policies apply to it inside its definer functions. `UPDATE`, `DELETE` and `INSERT ... ON CONFLICT DO UPDATE` read the existing row through the `SELECT` policies, so the writer needs its own `SELECT` policy without the grant check. Otherwise, after a grant is revoked, `search_remove` would silently match zero rows and leave a stale GRT row, and an upsert would raise a policy error. For each search table:

- Two `SELECT` policies:
  - `TO pm_app`: the tenant, project and class predicates (PRV adds `owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid`), and for GRT the live `record_party_grant` check;
  - `TO pm_search_writer`: the tenant, project and class predicates only (PRV adds `owner_org_id`), with **no** grant check.
- The grant check therefore applies to `pm_app` only, and writes never depend on `record_party_grant`.
- Write policies `TO pm_search_writer` only, by command: `INSERT` has `WITH CHECK`, `UPDATE` has `USING` and `WITH CHECK`, and `DELETE` has `USING` only. The check expression is `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid AND project_id = nullif(current_setting('app.project_id', true), '')::uuid`. PRV adds `AND owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid`.
- No policy applies to `pm_search` (the owner skips RLS unless forced) and none lets `pm_app` write.

A record with both shared and private text produces rows in two tables, and a hit in the private row is shown only to its owner. A controlled document in WIP is PRV for its originator. When it is shared or published, the indexer moves its pages to the WSH or GRT table in one transaction (AC-15 of spec 02).

**3.6 Counts, facets and totals never leak.**

- Totals and facets are computed in step 2 from confirmed rows only.
- The total is capped: it shows an exact number below 1,000 and otherwise `1000+`. Facets are computed over the confirmed window and are marked approximate when the window was truncated.
- The cap also bounds the work and the timing signal. Rows hidden from the caller never enter the window.
- Search is executed **per project**, because the RLS variables hold one project at a time (Amendment 2). Single-project search is `GET /v1/projects/{projectId}/search`. Cross-project search is `GET /v1/search?projectIds=`. More than 10 ids returns `400 VALIDATION_FAILED`. A hidden or unknown project id returns `404 NOT_FOUND`, and this per-id rule is stated here once. The API runs one short transaction per project (concurrency 4) and merges by rank, which is comparable across projects (F11). Tenant-level records without a project are outside R1 global search.
- Timing: the `project_id` prefix on the GIN index (path C) means a lookup touches only that project's postings, so the time does not depend on other tenants' or projects' data.

**3.7 Snippets.** A snippet is built by `ts_headline` from the text of the confirmed row, and each row holds a single sensitivity class. A field the caller cannot read is not in any row the caller can read, so it cannot appear. `ts_headline` does not escape its input, so the source text is HTML-escaped first and matches are wrapped in private-use delimiters (U+E000 and U+E001), which the web client turns into `<mark>` elements as React text nodes. No `dangerouslySetInnerHTML`.

**3.8 Other side channels.** Typeahead and "did you mean" run the same three steps, so they suggest only visible text. A saved search stores the query text only and is re-run under the caller's current permissions. There is no cross-user result cache in R1. A hidden object is `404`, never `403`, and a search never returns a per-hit denial.

### 4. Index updates, backfill, reindex and attachment text

**Write path.** Each searchable record type registers itself with the search module: its outbox event types and a **projection function** that returns a `SearchableRecord` (title, reference, summary, body parts by class, location path, discipline, trade, originator and assigned organisation, status, clearance, access list, a monotonic `source_version`). The projection is part of the owning module and reads S0 and S1 only.

- The indexer is an ADR-0013 consumer. Events are thin: ids and status. On each event it opens a tenant transaction, calls the projection, and upserts through `search_upsert`.
- **Idempotent and order-safe:** consumers dedupe on the inbox table (`event_id`), and `search_upsert` applies a row only if `source_version` is at least the stored one. A `content_hash` skips no-op rewrites.
- **Deletes and archives:** a soft-deleted record is removed from the index at once (the index is derived data), whatever the legal hold. Archived records stay and are filtered by status.
- **Scope-changing events** (move to another location, grant change, status container change, confidentiality change) go to a priority lane with a p99 target of 5 s. They rewrite attributes, not text, so they are cheap.
- **Freshness target:** p95 5 s and p99 30 s from commit to searchable. Search is not read-your-writes; the UI shows a banner when the measured lag for the tenant exceeds 60 s.
- **Poison events** go to the dead-letter queue defined in ADR-0013 and are counted (`search_index_dead_letter_total`).

**Backfill and reindex.** One idempotent job type serves first backfill, a normaliser or configuration upgrade, and repair. It pages through the owning module's projection with keyset pagination on `(tenant_id, record_id)`, one tenant at a time with concurrency 1 per tenant, and writes with a new `norm_version`. The query path serves the old version until the job marks the new one complete in `search_index_state`, then flips atomically and deletes the old rows. A failed or interrupted job resumes from its watermark. Reindexing does not use the outbox, so it cannot flood it.

**Attachment text (ADR-0007 pipeline step 4).**

- The documents module emits a thin `document.text_extracted` event (version id, page count). The indexer reads the pages through a documents-module port and writes one entry per page (`entry_kind = 'page'`, with `document_version_id`, `page_no` and `ocr_confidence`). One row per page respects the `tsvector` limits (F12).
- A page row **copies the scope of its parent record** at index time and is updated, without re-tokenising, when the parent's scope changes. Attachments follow their parent's permissions (spec 01 R-17). **A page row follows its parent's class table:** a page of a GRT parent lives in `search_entry_grt` under the parent's grant policy, a page of a PRV parent in `search_entry_prv`, and a page of a WSH parent in `search_entry_wsh`. **No page row is written when the parent link is a CON record** (class CON covers child, rendition and page rows). A fitness test fails if the page indexer is registered for a link to a CON type.
- A file is never indexed before the malware scan is clean (pipeline step 1).
- **Limits (proposals):** at most 2,000 pages indexed per document version, at most 100 KB of text per page, and pages with mean OCR confidence below 0.30 are not indexed. Anything cut is flagged `truncated` on the document so the UI can say so. Text and OCR extraction limits themselves belong to the ADR-0007 pipeline slice.
- **Revisions:** results show the latest published revision by default. Superseded revisions stay searchable behind a filter. A revision that is WIP is PRV to its originator (3.5).
- A document linked to several records gets one set of page rows per link, since scope differs per link. Photos without a text layer produce no page rows.

### 5. Relevance, typo tolerance, filters and targets

**Relevance.** The full-text vector weights title and reference **A**, summary **B**, body and comments **C**, and attachment page text **D**. Rank is `ts_rank_cd(vector, query, 1)` with the default weights, then an exact-code match wins outright, then a recency tie-break of at most 10%. The tie-break order is rank, then `updated_at`, then `entry_id`. Query parsing uses `websearch_to_tsquery` on the normalised text, so quotes, `-` and `or` work. The query is bound as a parameter and limited to 256 characters and 12 terms, with no leading wildcards and no regular expressions.

**Window.** Step 1 takes the 2,000 newest matches of a project, ranks them, and returns the top of that window. For a very common term the window is by recency, not by rank. That is a deliberate bound (path C) and the risk is stated under Consequences.

**Typo tolerance.**

- Arabic spelling variants and inflections are handled by decision 2, not by fuzziness.
- A **trigram lane** on `title` and `code_key` (word similarity at least 0.45, query length at least 4) runs when the full-text lane returns fewer than 10 hits, and shows "did you mean". Target: one edit in tokens of 5 or more characters, in titles and references.
- A **code lane** (btree `starts_with` on `code_key`) runs first for any query that looks like a code.
- **Typeahead** adds a prefix match (`token:*`) on the last term of the full-text query, built from sanitised tokens. The prefix `مهند:*` matched `مهندسون` in the test above.
- Trigram search needs a UTF-8 ctype (F7) and is covered by the readiness check.

**Filters.** Project, record type, location subtree (`starts_with` on `location_path`), date range, originating or assigned party, status, discipline, and "latest revision only". Facets: record type, status, project, party.

**Targets.** All are initial values for the R1 pilot, to be calibrated on pilot data. They are proposals for leader review.

| Measure | Target | How it is measured |
| --- | --- | --- |
| Search request p95 (spec 01) | 800 ms, split: candidates 350 ms, confirm and highlight 150 ms, policy check 100 ms, API and serialisation 50 ms, slack 150 ms | Server RED histogram per phase (`search_duration_seconds{phase}`) on the seeded benchmark and in production |
| Typeahead p95 | 250 ms | Same |
| Freshness (commit to searchable) | p95 5 s, p99 30 s | `search_index_lag_seconds`, from outbox event time to commit of the index row |
| Index size per million record entries | At most 1.5 GB in total, including trigram indexes. Measured basis 0.87 GB without trigram (above) | `pg_total_relation_size` on the seeded dataset |
| Index size per million attachment pages (3 KB average text) | At most 6 GB. UNMEASURED | Same, on a generated OCR-like corpus |
| Relevance, deterministic | 100% of the normalisation variant pairs in the golden file match | Unit tests, run on every supported PostgreSQL major |
| Relevance, judged | At least 200 labelled queries in Arabic, English and mixed. MRR@10 at least 0.70 and Arabic-variant recall@10 at least 0.90 | Nightly job over the seeded dataset. Values are placeholders until pilot data exists |

**How it is measured.** A seeded, reproducible dataset generator builds the spec 01 shape: 1,000 projects, 2 million rows per project of which an assumed 10% are searchable records, plus pages for scanned documents. The run uses a load script at 20 concurrent users, takes p95 from the server histograms, and attaches `EXPLAIN (ANALYZE, BUFFERS)` for step 1 to the PR (standards section 11). A **plan test** runs on every PR at small scale and asserts that step 1 shows `Index Cond` on both `project_id` and the tsvector expression. That test fails if anyone moves the query onto the forced-RLS path (F10), which is the regression that would otherwise show only at scale.

**Scale statement.** At the assumed 10% searchable share (200,000 record entries per project) and an assumed 100,000 page rows per project, the platform holds about 300 million entries. At the size targets that is on the order of 0.9 TB across all search tables, which is why the revisit triggers in decision 1 include a size limit. Hash partitioning by `tenant_id` is the first remedy and is not part of the first slices. Per-client production holds far less.

### 6. Data model, tenancy class, retention

- **Search tables:** `search_entry_wsh`, `search_entry_grt` and `search_entry_prv` (3.5), generated from one definition so they cannot drift. All carry `tenant_id` and `project_id` and are in the fitness registry. Columns: `entry_id uuid` (primary key, opaque), `entry_kind` (`record` or `page`), `record_type`, `record_id`, `document_version_id` and `page_no` (pages), `title`, `ref_no`, `code_key`, `summary`, `body`, `ocr_confidence`, `location_path`, `discipline_id`, `trade_id`, `originator_org_id`, `assigned_org_id`, `created_by`, `status`, `min_clearance`, `access_user_ids`, `updated_at`, `source_version`, `content_hash`, `norm_version`. PRV adds `owner_org_id NOT NULL`. Foreign keys are composite and include `tenant_id` (Amendment 2, covert channel).
- **Indexes:** `gin (project_id, search_tsv(...))` through `btree_gin`; btree `(tenant_id, project_id, updated_at DESC)`; btree `(tenant_id, project_id, code_key text_pattern_ops)`; trigram GIN on `title` and `code_key`; unique `(record_type, record_id, entry_kind, page_no, document_version_id)` within the tenant and project.
- **The `tsvector` is not stored.** The expression index `search_tsv(title, ref_no, summary, body)` (immutable, weighted) is enough, and ranking recomputes it for the at most 2,000 window rows. This halves the heap (see measured results).
- **`search_index_state`** (class TEN): per tenant and record type, the active `norm_version`, status and backfill watermark.
- **`search_recent` and `search_saved`** (class TEN, owned by `user_id`): the last 20 recent searches kept 90 days, and named saved searches kept until the user deletes them. They hold query text and filters only and are erased with the user.
- **Retention and erasure.** Index rows follow their source: deleted with it, purged with it. The index holds S0 and S1 plaintext, so **it is not covered by the per-tenant data key** (D-07). Tenant exit and erasure (D-14) must delete the three search tables' rows for the tenant explicitly, and the offboarding checklist lists them. Backups include the index, which is rebuildable and not a system of record.

### 7. Observability and failure modes

**Logs and metrics.** Structured logs carry `requestId`, `tenantId`, project count, filter keys used, phase timings, window truncation flag and result-count bucket. They never carry the query text, snippets or titles (standards section 5). Metrics:

- `search_requests_total{outcome}` and `search_duration_seconds{phase}`;
- `search_window_truncated_total`;
- `search_scope_drift_total` (expected 0, alert on any sustained value);
- `search_index_lag_seconds` and `search_index_backlog`;
- `search_index_dead_letter_total`;
- `search_reindex_progress`;
- `search_zero_result_ratio`, tenant-scoped with no content (spec 01 analytics row).

**Error codes** (RFC 9457 problem details): a malformed query or cursor (too long, too many terms, a cursor beyond the window) uses the API conventions' validation shape of PR #71, `400 VALIDATION_FAILED` with field-error codes, not bespoke 400 codes. Search adds `SEARCH_RATE_LIMITED` (429), `SEARCH_UNAVAILABLE` (503 with `Retry-After`). There is no per-hit denial code.

**Limits.** 30 searches a minute and 120 typeahead requests a minute per user; at most 4 concurrent searches per tenant (bulkhead); `statement_timeout` 1.5 s on step 1 and 500 ms on steps 2 and 3.

| Failure | Behaviour |
| --- | --- |
| Outbox backlog or indexer down | Results are stale but correct. The lag banner appears at 60 s and an alert fires at 120 s. Revocations still take effect at once through step 2 |
| Poison event or projection error | The event goes to the dead-letter queue with its ids. The record is retried by the repair job. Other events continue |
| Step 1 timeout | `503 SEARCH_UNAVAILABLE`. No partial or unfiltered result is ever returned |
| Load shedding | In order: typo lane off, snippets off (titles only), then rate limit. Each step is logged and counted |
| Database ctype or Snowball difference | The readiness check fails with the named assertion and the instance does not take traffic |
| Corrupt or missing index entries | Run the reindex job for the tenant and record type. The index is derived data |
| Normaliser or configuration upgrade | Versioned reindex with an atomic flip (decision 4). The old index serves until the flip |
| Drift between compiled scope and policy service | Rows are dropped in step 3, `search_scope_drift_total` alerts, and the property-based test is extended with the failing case |
| GIN pending list growth during bulk load | The backfill job batches writes and vacuums between tenants. The `gin_pending_list_limit` default is kept |

### 8. Threat model additions

These rows are for the leader to add to `docs/security/threat-model.md`. They are not edited here.

| # | Threat | Control in this ADR |
| --- | --- | --- |
| S-1 | A party finds another party's record through search (T-02 side channel) | RLS classes on the search tables, three-step pipeline, compiled scope, step 3 check |
| S-2 | Inference through totals, facets, suggestions or "did you mean" | Counts and facets from confirmed rows only, capped totals, suggestions through the same pipeline |
| S-3 | A snippet shows a field the caller cannot read | One class per row, S2 to S4 never indexed, snippets from the confirmed row only |
| S-4 | Index lag shows a record that just moved scope or lost a grant | Grants and party scope live in step 2, priority lane for scope events, step 3 live check. Residual: counts may include a record whose location or discipline changed within the lag window, never its title |
| S-5 | Misuse of the definer function or the unforced tables | No tenant argument, fail-closed tenant read, pinned `search_path`, `pm_app` has `SELECT` only on the tables (no `INSERT`, `UPDATE` or `DELETE`), owner `NOLOGIN`, one registered function, fitness test, mutation test that removes a predicate. Same limit as T-06: an injection that can run `set_config` can set the variables |
| S-6 | Timing oracle across tenants or parties | `project_id` prefix on the GIN index, bounded window, rate limits, uniform timeouts |
| S-7 | Denial of service by expensive queries | Query limits, window cap, bulkhead, statement timeouts, load shedding |
| S-8 | Stored cross-site scripting through snippets | Escape before `ts_headline`, private-use delimiters, no raw HTML in the client |
| S-9 | Hostile text in OCR or comments steers a later AI assistant (ADR-0008) | Indexed text is data. The assistant retrieves through the same scoped port and treats results as untrusted |
| S-10 | Index data survives tenant exit | Explicit deletion and a checklist entry (decision 6) |
| S-11 | Personal data in query logs | Query text never logged, only counts and timings |

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| A. PostgreSQL full-text search plus `pg_trgm`, queried as the RLS-forced role | Simplest. One barrier | The GIN index is unusable under RLS (F10): 1.2 to 1.4 s at spec scale | Misses the 800 ms budget by design |
| B. PostgreSQL with leakproof operators set by a superuser | Keeps forced RLS and the index | Needs superuser (F8) and changes built-in catalogue entries. Managed providers normally withhold superuser (UNVERIFIED for Neon and Render) | Not portable |
| C. PostgreSQL with a definer function and a second RLS confirmation (chosen) | Fast, portable, RLS remains an independent barrier, engine-agnostic invariant | One documented exception to "force", and compiled scope needs the policy service contract | Chosen |
| D. Post-filter: search the tenant, then drop rows the policy denies | Simple to write | Counts and pagination leak or break, and it contradicts T-02 control 1 | Violates AC-30 |
| E. OpenSearch | Strong analysers, scale, facets, Apache-2.0 | A multi-node cluster per client, a second data store, duplicated access rules | Operations cost and government hosting. It is the planned later adapter |
| F. Meilisearch | Light, easy relevance, tenant tokens | Community edition is MIT but Enterprise features need a commercial agreement. High availability and Arabic quality unverified | Same reasons as E, and less verified |
| G. Typesense | Fast, scoped keys | GPL-3.0 licence. Memory-resident index (UNVERIFIED here), so possibly a RAM cost per client | Licence and cost |
| H. Hosted search service | No operations | Tenant text leaves the client's country | Residency rule |
| I. A token table with btree lookups (every lexeme a row) | Leakproof, works under forced RLS | Several times larger, no phrase search, no stemming, no ranking | Too costly for the gain |

## Consequences

- **Positive:** one database and one permission model. No new service per client. Arabic variants are matched by a tested normaliser. Hidden records, counts, facets and snippets are protected by three independent layers. The engine can change later without touching modules, because PostgreSQL renders every result.
- **Negative:**
  - **A documented exception to "FORCE ROW LEVEL SECURITY"** for the three search tables, with a `NOLOGIN` owner.
  - Compiled scope couples search to the policy service, and a type that cannot be compiled is not searchable.
  - A common term ranks only the 2,000 newest matches, so an old exact match may be missed. The code and title lanes soften this.
  - Facets and totals are approximate above the window.
  - The index duplicates S0 and S1 text and grows with data: planning figure 0.87 GB per million entries before trigram indexes.
  - Trigram and Snowball behaviour depends on the database ctype and PostgreSQL version. The readiness check catches it.
  - Tenant offboarding needs an explicit index purge.
- **Open questions for the leader:**
  1. **Resolved by the leader:** the `ENABLE` without `FORCE` exception is accepted on the conditions in 3.1. Remaining action: the ADR-0005 fitness registry lists exactly these tables and `search_candidates`.
  2. The `PolicyScope` to `SearchScope` contract and the per-resource "view is compilable" declaration belong to the policy-service slice. Confirm that A6 (workflow state) never applies to `view`.
  3. Confirm that personnel and tenant-level records stay out of R1 global search.
  4. Confirm the 10-project fan-out limit and the 2,000-entry window.
  5. Confirm that `pm_search` can be created and can own tables on the demo providers (UNVERIFIED on Neon and Render).
  6. **Resolved by the leader:** the `pm_search_writer` write path is accepted on the conditions in 3.1.
- **Unverified in this ADR:** PostgreSQL 17 and 18 Arabic output (tested on 16.15 only); trigram behaviour under `en_US.UTF-8` and ICU-provider databases; default ctype on Neon and Render; Arabic quality and licence terms for commercial use of any external engine; the trigram lane's performance; page-level index size.
- **Follow-ups:**
  - Threat-model rows S-1 to S-11 and an ADR-0005 fitness-registry entry for the exception.
  - A spec 01 section 8.5 edit: the 2,000-entry window, the `1000+` total, per-project fan-out, personnel excluded.
  - The ADR-0007 pipeline slice must emit `document.text_extracted` with page confidence.
  - The offboarding checklist (D-14) lists the search tables.
- **Revisit when:** any trigger in decision 1 fires, PostgreSQL 17 or 18 changes the Arabic stems the golden tests pin, or the policy service gains conditions that cannot be compiled to entry attributes.

## Amendment 1 (2027-01-01): release 1 searches the records' own tables

Accepted by the leader at the review of the first search slice. It replaces decisions 3 and 4 of
this record for release 1; the sections above stay as the design to return to.

**Decision.** There are no search entry tables, no definer function, no search roles and no indexer.
Each searched table keeps a stored generated `search_words` vector, under the table's own row
security. The module that owns a kind of record reads its candidates, decides what the caller may
open with the same rules as its register, and ranks, counts and quotes only that text.

**Reason.** A second copy of every record needs its own rules of who reads it, kept equal to nine
modules' rules, and an indexer that applies every later change of a right. Reading the records
themselves has one rule per kind and no delay: a right that is lost is lost to search at once.

**Obligations of a searched kind.** Its prefilter holds the reader's visibility wherever row security
does not, matches only the reference of a record whose words the caller cannot read, and leaves out
the query's negations. A query that only leaves words out finds nothing by words.

**Bounds.** 30 searches a minute for a person, 4 at once for a tenant (429), and the 2,000 most
recently changed matches of each kind; a total counts no further than that.

**Look at it again** when one project holds 100,000 records of the searched kinds, when a search of
the seeded benchmark (decision 5) takes more than 500 ms at the 95th percentile, or when the text of
attached files is searched and does not meet the same figure.

## Implementation plan

Each slice is one PR of about 400 changed lines or fewer, non-generated.

| # | Slice | Depends on |
| --- | --- | --- |
| 1 | Foundations: ctype readiness check, `pm_search` role, `search_normalize_v1`, `search_split_codes`, `pm_search` configuration, golden tests for every row of the normaliser table on each supported PostgreSQL major | none |
| 2 | Tables, definer functions and policies: the three class tables, registry entries and the fitness exception, `search_candidates`, `search_upsert`, `search_remove`, isolation and mutation tests, the plan test | 1, ADR-0005 amendments, tenancy core |
| 3 | `SearchPort` and the PostgreSQL adapter: query parsing, three-step pipeline, window, rank, facets, escaped snippets, error codes, OpenAPI, RED metrics | 2, policy service (`SearchScope`) |
| 4 | Indexer: registration registry, outbox consumer with inbox dedupe, `source_version`, delete path, scope lane, lag metric | 2, ADR-0013 outbox |
| 5 | Backfill and reindex job: versioned flip, watermark, progress metrics, runbook | 4 |
| 6 | Attachment text indexer: page rows, limits, confidence, revision and WIP moves | 4, ADR-0007 pipeline slice |
| 7 | Typo and typeahead lanes: code lane, trigram lanes, did-you-mean, `search_recent` and `search_saved` | 3 |
| 8 | Web: global search box, filters and facets, snippets, Arabic and English with right-to-left layout, accessibility checks, one Playwright journey | 3, web frame |
| 9 | Benchmark and relevance gates: seeded generator, nightly performance job, golden relevance set, results recorded in the PR | 3, 6, 7 |

## Test plan

- **Unit:** normaliser golden pairs (tashkeel, alef, ya, ta marbuta, kaf, tatweel, both digit sets, mixed-script codes, `A101` equals `A-101`), query parser limits, rank ordering and tie-break, snippet escaping, scope compilation.
- **Property-based:** random principals and records, compiled predicate equals `canView`.
- **Isolation (integration, real PostgreSQL, run in CI):**
  - **Cross-tenant matrix:** a query as tenant A never returns, counts or highlights tenant B rows, through the definer function and through direct `SELECT` as `pm_app`.
  - **Cross-party matrix:** on one project, a subcontractor never sees the contractor's PRV rows, a non-grantee never sees GRT rows, and a revoked grant disappears on the next request without a reindex.
  - **Variable abuse:** the function raises when `app.tenant_id` or `app.project_id` is unset, and `pm_app` holds `SELECT` only on the search tables (no `INSERT`, `UPDATE` or `DELETE`).
  - **Mutation checks:** remove the tenant predicate, the project predicate or the party predicate from the function and the suite must fail.
  - **GRT grant read:** a live grant is found and a revoked grant is not, with `pm_search` limited to the tenant and project policy on `record_party_grant`. Mutation: removing the grant-existence predicate from step 1 must fail the revoked-grant test.
  - **Crowding:** fill the window with matches that are hidden from the caller and confirm that visible matches still appear, and that a full window sets `mayHaveMore`. A step 2 drop is never visible in the response.
  - **Writer functions:** dropping the tenant check from `search_upsert` or `search_remove` fails a test, writing to another tenant fails a test, `pm_app` cannot execute either function, and `pm_search_writer` has `rolbypassrls = false`, owns no search table and holds `SELECT`, `INSERT`, `UPDATE` and `DELETE` on exactly the search tables. **Policy commands:** `INSERT` has `WITH CHECK`, `UPDATE` has `USING` and `WITH CHECK`, `DELETE` has `USING` only. After a grant is revoked, `search_remove` still removes the stale GRT row and an upsert still succeeds. The function's own tenant error is asserted (not the `WITH CHECK` failure), the `WITH CHECK` barrier is tested separately, and `PUBLIC` has no `EXECUTE`.
  - **CON class:** a consultant searching "subcontract payment" gets nothing about a subcontract payment certificate, not even a title or reference, and registering a CON-class type for search fails the fitness test. A consultant also cannot find the attached PDF of a subcontract payment certificate, and the fitness test fails on a page-indexer link to a CON type.
  - **Counts and facets:** two principals with different scope get different totals, and neither total includes a hidden record (AC-30). A hidden-only match returns zero and the same response shape as no match.
  - **Snippets:** a match that exists only in a PRV row of another party yields no hit and no snippet.
  - **Timing:** response time for a hidden-only match and for no match differs by less than the noise bound across 200 runs.
  - **Pooling:** the interleaved two-party suite through PgBouncer in transaction mode with one server connection.
  - **Fitness:** the three tables, `search_candidates`, `search_upsert` and `search_remove` are registered, the `SELECT` grant on `record_party_grant` to `pm_search` and its tenant-and-project `SELECT` policy are registered (and `pm_search` holds no other privilege outside the search tables), any other non-forced tenant table or unregistered definer function that reads tenant tables fails CI (the FORCE exceptions are the search tables with `search_candidates`, and `chat_is_member`; the writers are registered definer functions with RLS fully applied), the tables are in the registry with a class, the policies exist, `pm_search` is `NOLOGIN`, not superuser, `rolbypassrls = false`, and `pm_app` is not a member.
- **Plan test:** step 1 uses `Index Cond` on `project_id` and the tsvector expression, and a forced-RLS variant of the same query does not (documents F10 and guards the regression).
- **Pipeline:** an out-of-order or duplicate event leaves the newest state, a poison event reaches the dead-letter queue, a soft delete removes the entry, a scope move updates attributes, a document revision moves WIP pages from PRV to shared, and an unclean file is never indexed. Reindex flips atomically and resumes after a crash.
- **Acceptance:** AC-17 (scanned Arabic PDF found with page number), AC-29 (diacritics), AC-30 (no hidden record, count excludes it).
- **Performance:** the seeded benchmark of decision 5 with `EXPLAIN (ANALYZE, BUFFERS)` evidence, and the nightly relevance run.
