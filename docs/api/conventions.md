# API conventions

The single reference every API module follows. If a module needs to break a rule here, it records why in its PR and, when the exception is lasting, in an ADR. The quality bar is [ENGINEERING_STANDARDS.md](../ENGINEERING_STANDARDS.md) §4, §5 and §9. The stack is in [ADR-0004](../decisions/0004-technology-stack-modular-monolith.md) and tenancy in [ADR-0005](../decisions/0005-multi-tenancy-access-control-and-data-residency.md).

**Status of this document.** It describes the target contract. Section 15 ("Gaps") lists, with `file:line` against commit `448f37f`, where the code on `main` differs and what change closes each gap. Rows marked closed (gaps 15 and 16) were fixed by the `/api` prefix change; every other row is still open.

## 0. How to read this

- **MUST** and **SHOULD** carry the meaning defined at the top of [ENGINEERING_STANDARDS.md](../ENGINEERING_STANDARDS.md).
- "Leader ruling" marks a rule the tech lead fixed before this document. It is not open for module authors.
- "Proposed" marks a choice this document makes where no ruling, spec or ADR exists. The PR description lists each one so the leader can overturn it.
- Wire examples use the JSON naming of section 7.1. Contracts live in `packages/contracts/src/`.

### 0.1 Standards relied on

| Standard | Used for | Status |
| --- | --- | --- |
| RFC 9457 Problem Details for HTTP APIs | Error bodies (section 6) | Proposed Standard, July 2023, obsoletes RFC 7807 |
| RFC 9110 HTTP Semantics | Methods, status codes, conditional requests (§13: `If-Match` §13.1.1, `ETag` §8.8.3, 412 §15.5.13), `Retry-After` §10.2.3, 202 §15.3.3 | Internet Standard (STD 97) |
| RFC 6585 Additional HTTP Status Codes | 428 Precondition Required, 429 Too Many Requests | Proposed Standard |
| RFC 8288 Web Linking | `Link` header for pagination | Proposed Standard |
| RFC 3339 | Timestamps | Proposed Standard |
| RFC 8594 `Sunset` and RFC 9745 `Deprecation` header fields | Deprecation notice (section 1.3) | RFC 8594 Informational, RFC 9745 Proposed Standard |
| RFC 9651 Structured Field Values for HTTP | Syntax of `Idempotency-Key` and the rate-limit fields | Proposed Standard |
| IETF `draft-ietf-httpapi-idempotency-key-header` | `Idempotency-Key` request header (section 4) | **Internet-Draft, not an RFC.** Datatracker: <https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/>. Revision `-09`, dated 21 November 2026, expires 25 May 2027. It specifies `400` for a missing key, `422` for a reused key and `409` for a request in flight, which this document follows. Replay marking is not in the draft, so `Idempotent-Replayed` is a repository extension |
| IETF `draft-ietf-httpapi-ratelimit-headers` | `RateLimit` and `RateLimit-Policy` fields (section 8.4) | **Internet-Draft, not an RFC.** Datatracker: <https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/>. Revision `-12`, dated 20 November 2026, expires 24 May 2027. Clients must still rely on `Retry-After`, which is normative |
| OpenAPI 3.1.0 | The published contract (section 9) | Specification |
| JSON Schema 2020-12 | The schema dialect of OpenAPI 3.1 | Specification |

## 1. Resources, URLs and versions

### 1.1 Public URL shape

- **Single origin.** The web app and the API share one origin in every environment (ADR-0011).
- **One path everywhere (leader ruling).** The API serves **every** route under `/api` itself, through the Nest global prefix `api`, with no exclusions. Every hop forwards the path unchanged (the Vite dev proxy, the Caddy edge with `handle /api/*`, the AWS load balancer), so there is nothing to keep in sync. A request without the prefix (`/health`) is `404 NOT_FOUND`. Route contracts in `@pm/contracts` keep paths relative to the OpenAPI `servers` entry `/api`.
- **Version in the path.** Domain routes are `/api/v1/...` (Standards §9). Examples below drop the `/api` prefix and write `/v1/...`.
- **Unversioned surfaces.** Operations probes (`/api/health`, `/api/ready`, `/api/openapi.json`), the list of switched-off modules (`/api/modules`) and the browser-only session endpoints (`/api/auth/*`, ADR-0011) are outside `/v1`, but they are under `/api` like everything else. They are not part of the public data contract and may change with their own release notes. Probes keep their own bodies (section 6.7).
- **The tenant is never in the URL.** The tenant comes from the authenticated principal's active tenant (ADR-0011 D7). The project host, the consultant or the project owner, owns the tenant, and guest organisations act inside it (L-043, per the leader's addendum), so the request context's tenant is the host's tenant for every actor. A request header that names a tenant may only assert it and must match, else `400 TENANT_CONTEXT_MISMATCH` (ADR-0011 D10).

### 1.2 Naming

| Element | Rule | Example |
| --- | --- | --- |
| Collection | Plural noun, lowercase, kebab-case | `/v1/projects`, `/v1/projects/{projectId}/work-items` |
| Item | Collection plus opaque id | `/v1/projects/{projectId}/rfis/{rfiId}` |
| Path parameter | camelCase, `<singular>Id` | `{projectId}`, `{rfiId}` |
| Nesting | At most project, then record, then one sub-collection | `/v1/projects/{projectId}/submittals/{submittalId}/comments` |
| State change or command | `POST` to a verb segment under the record | `POST .../rfis/{rfiId}/submit` |
| Collection-level command | `POST` to a verb segment under the collection | `POST /v1/me/work-items/acknowledge` (ADR-0015) |
| Signature on a record | A sub-resource of the project | `POST /v1/projects/{projectId}/signatures`, `GET /v1/projects/{projectId}/signatures/{signatureId}` |
| Form submission | A sub-resource of the project | `POST /v1/projects/{projectId}/form-submissions`, `GET /v1/projects/{projectId}/form-submissions/{submissionId}` |
| Long-running operation | `POST` to a noun that names the job; the result is a job under the same project | `POST /v1/projects/{projectId}/report-exports`, then `/v1/projects/{projectId}/jobs/{jobId}` |

Rules:

1. **Project-scoped records are addressed only through the project path.** `/v1/projects/{projectId}/rfis/{rfiId}` is the one URL for an RFI. A record whose project differs from `{projectId}` is a miss: `404 NOT_FOUND`, the same as a record that does not exist. This gives the policy service its project context from the URL. **Every project-owned resource sits under `/v1/projects/{projectId}`, with no exceptions** (leader ruling). Workflow decisions, for example, are `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions`, not a top-level `/v1/workflow/...` route.
2. **Tenant-level resources** (organisations, users, templates, and the jobs that belong to no project) sit directly under `/v1`. Everything else sits under a project (rule 1).
3. **"Me" resources** (`/v1/me/...`) are the caller's own data.
4. **Verbs only for commands.** A command is a `POST` whose result is a state change that is not a field edit (`submit`, `approve`, `acknowledge`). Plain edits are `PATCH`. Do not invent `/getRfi` or `/updateRfi`.
5. **Methods.** `GET` and `HEAD` never change state. `POST` creates or runs a command. `PATCH` is partial update (section 5.1). `PUT` replaces a singleton that has no identity of its own (for example `PUT /v1/me/notification-preferences`). `DELETE` removes or archives.
6. **Idempotent by method.** `GET`, `PUT` and `DELETE` are idempotent by RFC 9110 §9.2.2 and are safe to retry. `POST` and `PATCH` are not, so section 4 and section 5 apply.
7. **Soft delete.** `DELETE` of a record under retention archives it (spec 01 R-50) and returns `204`. A second `DELETE` returns `404 NOT_FOUND`: an archived record is hidden, and clients treat that `404` as success for a retried delete.

### 1.3 Versioning policy

- **Additive changes stay in `/v1`:** a new endpoint, a new optional request field, a new response field, a new optional query parameter, a new problem code, and a new value of a response enum. Clients **MUST** ignore unknown response fields and **MUST** tolerate unknown values of a response enum (section 7.5).
- **Breaking changes need `/v2`:** removing or renaming a field, endpoint or enum value, making an optional request field required, narrowing an accepted range, changing a status or a code for an existing condition, or changing a field's meaning or unit.
- **Both versions run side by side.** A deprecated endpoint answers with `Deprecation` (RFC 9745) and, once a removal date is fixed, `Sunset` (RFC 8594), and links to its replacement with `Link: <...>; rel="successor-version"` (RFC 5829). The minimum notice before removal is 6 months (product default (configurable), spec 01 U-13). Mobile apps in the field make this window a real requirement.
- **A changelog** entry accompanies every contract change (spec 01 U-13). The generated OpenAPI snapshot diff (section 9.3, not built yet) is the evidence.
- **The OpenAPI `info.version` is SemVer** of the contract: patch for documentation, minor for additive, major for a new `/vN`.

## 2. Pagination

### 2.1 Rules

Every list endpoint is paginated (Standards §9). **Leader ruling:** keyset, opaque cursors.

| Item | Rule |
| --- | --- |
| Style | Keyset (a.k.a. cursor) only. `OFFSET` is never used |
| Request | `?limit=` (integer) and `?cursor=` (opaque string) |
| `limit` | Default 50, maximum 200 (product default (configurable) per resource; a resource may lower the maximum, never raise it). Above the maximum is `400 VALIDATION_FAILED`, not a silent clamp, so a client bug shows up |
| Order | Default sort per resource, overridable through the allow-list of section 3. Keyset needs a total order, so the server always appends the primary key `id` as the last, ascending tiebreaker |
| Null sort keys | `NULLS LAST` for ascending **and** for descending, written explicitly in every query, because PostgreSQL's default for `DESC` is `NULLS FIRST`. Each list's index declares the same order (`ORDER BY name DESC NULLS LAST, id`), or the planner cannot use it for the keyset scan |
| Response | An envelope: `{ "data": [...], "page": { "limit": 50, "nextCursor": "..." \| null } }` |
| `Link` | The next page is also given as `Link: <...?cursor=...>; rel="next"` (RFC 8288), omitted on the last page. Backward paging is not supported. A client that needs to go back keeps its own stack of cursors |
| Empty last page | A page may be empty only when `nextCursor` is `null` |
| Stability | A row inserted or changed during paging may appear or be skipped, but no row that exists for the whole traversal is repeated or skipped. This is the keyset guarantee and the reason for the total order |

### 2.2 The cursor

The cursor is **opaque to clients and signed by the server**:

- **Content.** `base64url(JSON)` of: format version `v`, the sort specification, the last row's sort-key values and `id`, a hash of the active filters, the tenant id, an expiry, and a key id. A server-side HMAC-SHA-256 over that payload follows it.
- **Why signed.** A client cannot forge a position, change the sort or filters mid-traversal, or feed type-confused values into the keyset comparison. It also binds the cursor to the tenant and to the filter set, so a cursor from one list is refused on another.
- **Instants in full.** A sort key that is a timestamp travels with the database's microseconds (`InstantPosition` in `platform/http/cursor`). A JavaScript `Date` keeps milliseconds only, so a cursor made from one skips every remaining row of the last row's millisecond.
- **Length.** A cursor is some 400 characters, so a list's query schema accepts `LIST_CURSOR_MAX` (`@pm/contracts`), never a tighter figure of its own.
- **Not encrypted.** It carries only values of the row the caller already received. For that reason a **sort or filter key may never be a field the caller's clearance masks** (spec 01 R-4): a masked field cannot be a sort key, because the order itself would leak it.
- **Expiry.** 24 hours (product default (configurable)). An expired, tampered or foreign cursor is `400 VALIDATION_FAILED` with the field error `path: "cursor"`, code `CURSOR_INVALID`. The client restarts from the first page.
- **Keys.** The signing key comes from the validated configuration module and is rotated with a key id; the previous key is accepted until the longest cursor lifetime has passed.

### 2.3 Counts

- **No total by default.** `?count=capped` adds `page.count` and `page.countCapped` to the first page only. The count stops at 1,000 (product default (configurable)); when it stops, `countCapped` is `true` and the UI shows "999+".
- **A count may only be offered if it is computed by the same visibility predicate as the rows**: RLS plus the policy service's list filter in SQL. If a module filters rows in application code after the query, it **MUST NOT** offer a count, because a count over a pre-filter set would reveal how many hidden rows exist.
- **Counts for badges** (unread, My Work) follow the capped rule of ADR-0015.

## 3. Filtering, sorting and search

- **Allow-lists per resource.** Each list route declares in its contract the fields it can filter on and sort by, with the operators each allows. Anything else is `400 VALIDATION_FAILED` (unknown parameter), never ignored.
- **Filters.** `filter[<field>]=a,b` is equality or "any of". Ranges use `filter[<field>.gte]` and `filter[<field>.lte]`, allowed only for fields declared range-able (dates, instants, numbers). At most 10 filter parameters and 50 values per filter (bounds, Standards §11).
- **Sort.** `?sort=-createdAt,name`: a comma list, `-` for descending, at most 3 keys, each on the allow-list. The server appends `id`.
- **Search.** `?q=` is full-text search over the fields the resource declares (Postgres FTS and `pg_trgm`, ADR-0004). It combines with filters by AND. Minimum 2 and maximum 100 characters. With `q`, the default sort is relevance and the cursor carries the rank.
- **Masked fields are never filter or sort keys** (section 2.2). A boolean "has value" filter on a masked field is also refused.
- **Sparse fields and expansion are not supported.** One representation per resource keeps the contract, the policy masking and the caching rules simple. Add a purpose-built sub-resource instead.
- **Dates and instants in filters** use the formats of section 7.2 and 7.3.

## 4. Idempotency keys

Retrying a `POST` after a timeout, a dropped connection or an offline replay must not create a second record or run a command twice. This covers form submissions, chat sends and the mobile offline queue. **Leader ruling R6:** one platform store serves every module. No module keeps its own idempotency table.

### 4.1 The header

`Idempotency-Key: "<value>"`. The value is a Structured Field String (RFC 9651), so it is quoted. Clients send a fresh UUIDv4 per logical operation and reuse it for every retry of that operation. Constraints: 8 to 64 characters from `[A-Za-z0-9._~-]`, else `400 IDEMPOTENCY_KEY_INVALID`.

### 4.2 Where it applies

- **Required** on every `POST` that creates a record or runs a command with a side effect. The route contract declares `idempotency: 'required'`. A missing key is `400 IDEMPOTENCY_KEY_REQUIRED`. Required routes include creates, commands (`submit`, `approve`), bulk actions, job starts, upload starts and chat sends.
- **Optional** on `POST` routes that are naturally idempotent (a lookup done with `POST` for a large query body).
- **Not used** on `GET`, `HEAD`, `PUT` and `DELETE`: idempotent by method. `PATCH` is protected by `If-Match` (section 5), which also stops a double application.
- **Exception:** marking notifications as read (`POST /v1/me/notifications/{notificationId}/read` and `.../read-all`) asks for no key, because a repeat changes nothing. It is not a precedent for other commands.
- **A key sent to a route that does not declare idempotency is ignored** and never stored. The route contract is the authority, so the server does not guess.

### 4.3 Storage, scope and fingerprint

- **Table `idempotency_key`**, tenant-owned with RLS like every table (ADR-0005). Primary key `(tenant_id, user_id, key)`.
- **Scope is the tenant and the tenant-scoped user.** `user_id` is the `users.id` row of the session's active tenant (ADR-0011 D7), **never the global identity id**. Two users, or one person in two tenants, may use the same key text without colliding, and no user can replay or learn about another user's key.
- **The fingerprint** is the SHA-256 of the **method, the route template, the path parameter values and the canonicalised body**. The route is therefore covered: the same key sent to a different route, a different record or a different body has a different fingerprint and is `422 IDEMPOTENCY_KEY_REUSED`. It is not executed.
- **Columns.** `request_fingerprint`, `response_status`, `response_headers` (an allow-list: `Location`, `ETag`, `Content-Type`), `response_body` (up to 64 KiB, product default (configurable)), `created_at`, `expires_at`. There is no `in_progress` state: a row exists only for committed work.
- **Same transaction as the write.** The row is inserted by `INSERT ... ON CONFLICT DO NOTHING` inside the request's tenant transaction, and the response is written into it before commit. The key row and the business change commit or roll back together. There is no "the work happened but the key was lost" case.
- **Only `2xx` responses are stored and replayed.** A `4xx` or `5xx` rolls the transaction back, and the key row with it, so every retry after a failure is evaluated again against current state.
- **Retention.** 7 days (product default (configurable)), long enough for a field crew's offline queue to flush after a weekend. A cleanup job deletes expired rows. A stored response is tenant data under the tenant's retention and erasure rules (ADR-0005).

### 4.4 Behaviour

The order of evaluation is **authenticate, authorise, step-up where required, replay lookup, then state checks** (preconditions, references, rules). A replay never skips authentication or authorisation, and it never re-runs state checks.

| Case | Response |
| --- | --- |
| First use of a key | Run the request in the transaction that holds the key row. Return the normal response |
| Same key, same fingerprint, the first request committed | **Replay** the stored `2xx`: status, body and allow-listed headers, plus `Idempotent-Replayed: true`. The response carries the new request's `X-Request-Id`. Stale `If-Match` and changed state are not re-checked |
| Same key, same fingerprint, the first request is still running | The second insert **waits on the unique index** under a bounded `lock_timeout` (product default (configurable): 2 seconds). If the first commits, the second replays it. If the first rolls back, the second runs. If the timeout expires, the answer is `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After: 2`. Only that timeout produces this code |
| Same key, different fingerprint | `422 IDEMPOTENCY_KEY_REUSED`. Not executed |
| The first attempt failed (`4xx`, `5xx`, crash) | No row exists, so the retry is a first use |
| Key expired | Treated as new. A client that may replay older than 7 days also uses a client-generated id (section 4.5) |

A replayed `201` still carries the original `Location`, even if the record has since been archived.

**Standards position.** The header and the status choices follow `draft-ietf-httpapi-idempotency-key-header` (section 0.1): `400` for a missing key, `422` for a reused key, `409` for a request in flight. The `Idempotent-Replayed` response header is a **repository extension** and is not in the draft.

### 4.5 Chat sends and offline queues

- A chat message or an offline-created record carries a **client-generated id** in the body (`clientId`, a UUID) as well as the header. A unique constraint `(tenant_id, client_id)` on the target table makes the create idempotent beyond the 7-day key window, and gives the mobile sync engine a stable local identity.
- **Why `(tenant_id, client_id)` and not `client_id` alone.** A global unique index would let tenant A learn that tenant B holds an id from a unique-violation. The composite keeps ids tenant-private (hidden is indistinguishable from missing, ADR-0005).
- A create that repeats a `clientId` with an **identical** body returns the existing record (`200` with the same representation, `Idempotent-Replayed: true`). With a **different** body it is `422 CLIENT_ID_REUSED`.
- Ordered offline queues send each item with its own key and `If-Match` for edits (section 5.5). The sync protocol itself is the R2 sync ADR, not this document.

## 5. Optimistic concurrency

### 5.1 Model

Every mutable, versioned record has `row_version`, an integer counter that starts at 1 and increments by exactly 1 on every committed change (spec 01 §4.1). The bare word "version" is not used (glossary C-14). On the wire the field is `rowVersion`.

- **`ETag` is the row version:** a strong validator, `ETag: "7"`. It is the validator of the **stored row**, not of response bytes. For that reason a route whose representation varies by caller (masking by clearance, language) never uses it for conditional `GET` (section 10.2). It is emitted on every single-record response (`GET`, `POST` create, `PATCH`, command) so a client always has the validator for its next write.
- **`If-Match` is required on `PATCH`, `PUT` and `DELETE`** of a versioned record. Comparison is the strong comparison of RFC 9110 §13.1.1. `If-Match: *` is refused (it defeats the check).
- **`PATCH` semantics (leader ruling).** Partial update with a **strict** schema: only named fields change, an omitted field is unchanged, `null` clears a nullable field, and an **unknown key is `400 VALIDATION_FAILED`** (Zod `.strict()`). JSON Merge Patch (RFC 7396) is not used because it cannot say "set to null" and "omit" distinctly for typed contracts, and JSON Patch (RFC 6902) is not used because it is hard to validate with one schema.
- **Append-only records** (audit events, attendance events, ledger rows) have no `rowVersion`, no `ETag` and no `PATCH`.

### 5.2 Status and code

| Situation | Status | Code |
| --- | --- | --- |
| `If-Match` header missing on a versioned write | `428 Precondition Required` (RFC 6585) | `PRECONDITION_REQUIRED` |
| `If-Match` does not match the record's current `rowVersion` | `409 Conflict` (leader ruling, section 5.3) | `STALE_VERSION` |
| `If-Match` is syntactically invalid, or `*` | `400` | `VALIDATION_FAILED` |

### 5.3 Why `STALE_VERSION` is 409 (leader ruling)

**Leader ruling:** a stale version is `409 STALE_VERSION`, as spec 01 R-5 and U-13 already say. This document first proposed `412`, and the ruling replaces it.

- **Known deviation from RFC 9110.** §13.1.1 says a server that receives an `If-Match` whose condition is false **MUST NOT** perform the method and responds `412 Precondition Failed`. This API answers `409` instead, so a generic HTTP client or gateway that special-cases 412 does not recognise the failure. The cost is accepted for one status family: every "your change conflicts with the current state" outcome is `409`, and the `code` tells the cases apart. Clients **MUST** branch on `code`, not on the status alone.
- Under ruling R3 the `409` family is exactly `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`.
- **Missing `If-Match`** stays `428 PRECONDITION_REQUIRED` (RFC 6585), because that is a client bug and not a conflict.
- The problem body carries `params.currentRowVersion`, so the client can detect a no-op race without another request. The caller already passed the visibility and permission checks (section 6.5), so this reveals nothing they could not read.

### 5.4 Body-carried versions

A write **always uses `If-Match`, never a body field** (leader ruling R2). ADR-0015 shows `expected_version` in a body for `PUT /v1/me/notification-preferences`; that becomes `If-Match` with the singleton's `ETag` (listed in the Gaps). **There are no version fields in request bodies**, so a bulk action never edits versioned records: it is limited to commands that carry no version (acknowledge, delegate). Anything that edits a versioned record is a per-record `PATCH`.

### 5.5 Client behaviour

- Send the `ETag` last received for the record. On `409 STALE_VERSION`, refetch, show the difference or reapply the edit, and retry with the new `ETag` and a **new** `Idempotency-Key` (a new logical operation).
- **Offline queues** capture the `ETag` when the edit is made. A queued edit that fails with `STALE_VERSION` is a **conflict** the sync engine surfaces for the user. It is never silently retried with a refreshed `ETag`, which would overwrite another person's change.

## 6. Errors: Problem Details

### 6.1 The shape

Every non-success response from a domain route is `application/problem+json` (RFC 9457, Standards §4). The shape is `problemDetailsSchema` in `packages/contracts/src/problem.ts`, extended as below.

| Member | Type | Rule |
| --- | --- | --- |
| `type` | string | `urn:problem:<code-kebab>`, from `problemTypeUri(code)`. A URN, not a URL, because there is no public documentation page per code yet. RFC 9457 §3.1.1 allows any URI, and clients treat `type` as an identifier |
| `title` | string | Short, localised (section 7.6). Constant per code and language |
| `status` | integer 400 to 599 | Equals the HTTP status |
| `detail` | string | One safe sentence for a person, localised. **Never** SQL, stack, file paths, internal ids, library messages or another party's data. Clients must not parse it (RFC 9457 §3.1.4) |
| `instance` | string | The request path without the query string. Use `requestId` (next row), not `instance`, to find the exact occurrence in the logs |
| `code` | string | The stable `SCREAMING_SNAKE_CASE` code of section 6.3. **The only member clients branch on** |
| `requestId` | string | Equals the `X-Request-Id` response header (Standards §5) |
| `errors` | array | Present for `VALIDATION_FAILED`, and for the 422 codes that section 6.3 marks as carrying it (for example `TEMPLATE_INVALID` and `PRE_SUBMISSION_CHECK_FAILED`): `{ path, code, message }` per failing item |
| `params` | object | Optional. Machine-readable, rule-specific values, for example `{ "currentRowVersion": 8 }` or `{ "openCount": 3 }`. Values are strings, numbers or booleans; keys are camelCase; **no free text, no hidden ids, no personal data**. Never localised |
| Registered extensions | | `acr` and `maxAge` on `STEP_UP_REQUIRED` (ADR-0011). A new extension member is added to `problemDetailsSchema` first |

Field errors: `path` is the dot-separated path in the request (`items.3.quantity`, `""` for the whole body, `cursor` or `filter[status]` for query parts). `code` is a stable field-level code (`REQUIRED`, `TOO_SMALL`, `TOO_BIG`, `INVALID_FORMAT`, `INVALID_ENUM_VALUE`, `UNKNOWN_KEY`, `INVALID_TYPE`, `CURSOR_INVALID`), mapped from the Zod issue code so clients can localise and highlight without parsing `message`. `message` is localised and safe. A 422 code that carries `errors[]` lists its own item codes in section 6.3 (for example `TITLE_BLOCK_FIELD_MISSING` under `PRE_SUBMISSION_CHECK_FAILED`). They follow the same rules: stable, `SCREAMING_SNAKE_CASE`, and never free text.

### 6.2 Business-rule failures: one specific code per rule

**Question from the leader's addendum:** one generic 422 code with a `rule` field, or a specific code per rule? **Decision: a specific code per rule.**

- The catalogue is the contract. Standards §5 asks for "a stable error-code catalog" where "the same condition always yields the same code". A generic code plus a free `rule` string moves the catalogue into strings nobody lints.
- Clients, tests and the OpenAPI document branch and list by `code`. A route declares the codes it can return, so the contract test fails when a rule emits an undeclared code.
- It matches the accepted `MANDATORY_CLASS_LOCKED` (ADR-0015) and the leader's `PARTY_TYPE_NOT_ALLOWED`.

**The pattern, for every module:**

1. **`409` is only for the concurrent-change family** (leader ruling R3): `STALE_VERSION`, `STEP_NOT_OPEN` (a workflow decision on a step that is no longer the open step) and `IDEMPOTENCY_IN_PROGRESS`. The cause is another request changing or holding the same thing, and a retry after a refresh may succeed.
2. **Every other business rule is `422` with its own stable top-level code**, whether it is a state rule, a duplicate or a closed period: `PARTY_TYPE_NOT_ALLOWED`, `MANDATORY_CLASS_LOCKED`, `RESUBMISSION_ACTIONS_OPEN` (a revision cannot be submitted while comment actions are open, with `params.openCount`), `PRICING_NOT_AVAILABLE`, `HAS_CHILDREN`, `DUPLICATE_SIBLING_CODE`, `PARENT_CYCLE`, `DEPTH_EXCEEDED`, `JOB_ALREADY_FINISHED`.
3. A reference in the **body** to a record that is missing or hidden is **`422 REFERENCE_INVALID`** (leader ruling), with the field error naming the path. A *query-string* id that scopes a read is a `404` (section 6.5). Hidden and missing are indistinguishable.
4. **Rule codes are specific, never generic.** There is **no** `CONFLICT`, no `BUSINESS_RULE_VIOLATION` with a `rule` member, no `INVALID_STATE_TRANSITION`, no `ALREADY_EXISTS` and no `POLICY_DENIED` (leader rulings). `params` carries values, never the rule's identity. No `FOO_NOT_FOUND` variants either: a missing path id is `NOT_FOUND`.
5. The code name is a noun phrase for the violated rule, not for the HTTP status. Codes live in `@pm/contracts` (`PROBLEM_CODES`), are added in the same change as the module, with a status, an English and an Arabic title and a test (ADR-0011 D10 sets the same rule). **A code is never reused for a different condition and never inlined as a string.**
6. Rule codes are **module-owned** but listed in section 6.3, so a clash is found at review.

### 6.3 The code table

"Main" means present in `PROBLEM_CODES` on `main`. "ADR-0011" and "ADR-0015" are accepted or proposed there and not yet on `main`. "Proposed" is added by this document and the owning PR adds it.

| Code | Status | Meaning | Source |
| --- | --- | --- | --- |
| `BAD_REQUEST` | 400 | Request could not be understood and no specific code fits. Avoid in new code | Main |
| `VALIDATION_FAILED` | 400 | Schema, shape, size, unknown key or query-parameter failure. Carries `errors[]` | Main |
| `IDEMPOTENCY_KEY_REQUIRED` | 400 | A required `Idempotency-Key` is missing | Proposed |
| `IDEMPOTENCY_KEY_INVALID` | 400 | The key is malformed | Proposed |
| `TENANT_CONTEXT_MISMATCH` | 400 | A tenant asserted in the request differs from the session's | ADR-0011 |
| `MODULE_DISABLED` | 404, 503 | This installation has the module switched off (`docs/design/module-switch.md`). 503 with `Retry-After` only for a signed device request, so the device keeps its events. `GET /api/modules` lists the modules that are off | Main |
| `UNAUTHORIZED` | 401 | No or invalid credentials | Main |
| `SESSION_EXPIRED` | 401 | The session ended by idle or absolute timeout | ADR-0011 |
| `SESSION_REVOKED` | 401 | The session was revoked | ADR-0011 |
| `STEP_UP_REQUIRED` | 401 | A stronger or more recent authentication is needed. Extension members `acr`, `maxAge` | ADR-0011 |
| `FORBIDDEN` | 403 | The caller may see the object but not do this action (also the guard-level denial). No `POLICY_DENIED` exists | Main |
| `CSRF_REJECTED` | 403 | State-changing request failed the CSRF checks | ADR-0011 |
| `TENANT_NOT_ALLOWED` | 403 | The identity may not act in the requested tenant | ADR-0011 |
| `NOT_FOUND` | 404 | A path id is missing **or hidden** | Main |
| `METHOD_NOT_ALLOWED` | 405 | | Main |
| `REQUEST_TIMEOUT` | 408 | The request body did not arrive in time | Proposed |
| `IDEMPOTENCY_IN_PROGRESS` | 409 | A duplicate waited on the unique index until `lock_timeout` expired (section 4.4). `Retry-After` is set | Proposed |
| `STALE_VERSION` | 409 | `If-Match` does not match the current `rowVersion` (section 5.3) | Main |
| `STEP_NOT_OPEN` | 409 | A workflow decision targets a step that is not the open step | Leader ruling R3; ADR-0014 module |
| `PAYLOAD_TOO_LARGE` | 413 | Body over the limit | Main |
| `URI_TOO_LONG` | 414 | | Main |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | | Main |
| `HAS_CHILDREN` | 422 | The record has children and cannot be archived (spec 01 R-50) | Spec 01 |
| `OUTCOME_NOT_ALLOWED` | 422 | The chosen outcome is not allowed on this workflow step | ADR-0014 |
| `CLARIFICATION_LIMIT_REACHED` | 422 | The step has used its allowed clarification requests for this cycle | ADR-0014 |
| `RECALL_NOT_ALLOWED` | 422 | A decision exists, so the record can no longer be recalled | ADR-0014 |
| `TEMPLATE_INVALID` | 422 | A workflow template failed publish validation. `errors[]` lists the failures | ADR-0014 |
| `PREVIOUS_INSTANCE_NOT_CLOSED` | 422 | A new workflow instance can follow only a closed instance of the same record | ADR-0014 |
| `PREVIOUS_INSTANCE_REQUIRED` | 422 | The record has a closed workflow instance, so a new one must name it as its predecessor | ADR-0014 module |
| `PREVIOUS_INSTANCE_ALREADY_FOLLOWED` | 422 | The named workflow instance already has a successor | ADR-0014 module |
| `PREVIOUS_INSTANCE_CONTRACT_MISMATCH` | 422 | The named workflow instance belongs to another contract than the record now does | ADR-0014 module |
| `INSTANCE_CLOSED` | 422 | The workflow instance is closed, and a closed instance never changes | ADR-0014 module |
| `DELEGATION_EXCEEDS_AUTHORITY` | 422 | The delegator lacks, or the delegate cannot hold, a delegated permission | ADR-0014 |
| `DELEGATION_NOT_ELIGIBLE` | 422 | The delegate is not in the step's organisation | ADR-0014 |
| `UPLOAD_INCOMPLETE` | 422 | `complete` was called but the object is not in storage | Proposed (ADR-0007 module) |
| `REFERENCE_INVALID` | 422 | A body reference is missing or hidden | Main |
| `PROJECT_CODE_MISSING` | 422 | The project has no code yet, so its records cannot be numbered (`NumberingService.allocateNumber`) | Main (numbering) |
| `CONTRACT_ROLE_INVALID` | 422 | A contract role outside the fixed set, or a delegation for a role that carries none | Contract register (P-CON-1) |
| `CONTRACT_ROLE_FIXED` | 422 | The employer and contractor are set when the contract is created and never change | Contract register (P-CON-1) |
| `CONTRACT_ROLE_CONFLICT` | 422 | One participant cannot be both employer and contractor | Contract register (P-CON-1) |
| `CONTRACT_EMPLOYER_INVALID` | 422 | The employer of a child contract must be its creator or the parent contractor | Contract register (P-CON-1) |
| `CONTRACT_PARTY_CLASS_BARRED` | 422 | A developer on a child contract, or a consultant on a subcontract or supply contract | Contract register (P-CON-1) |
| `CONTRACT_PARTY_CLASS_MISMATCH` | 422 | The party class does not fit the contract kind | Contract register (P-CON-1) |
| `CONTRACT_PARTY_RECORD_ONLY` | 422 | An organisation with no login may only be a contractor (L-061) | Contract register (P-CON-1) |
| `CONTRACT_PARENT_REQUIRED` | 422 | A subcontract or supply contract needs a parent | Contract register (P-CON-1) |
| `CONTRACT_PARENT_INVALID` | 422 | The parent kind cannot hold this kind | Contract register (P-CON-1) |
| `CONTRACT_SUB_SUBCONTRACT_UNSUPPORTED` | 422 | No contract sits under a subcontract in R1 | Contract register (P-CON-1) |
| `CONTRACT_PARTIES_REQUIRED` | 422 | A contract was committed without an employer and a contractor | Contract register (P-CON-1) |
| `CONTRACT_COLUMN_IMMUTABLE` | 422 | The identity, kind or creator of a contract cannot change | Contract register (P-CON-1) |
| `CONTRACT_AED_AMOUNT_MISMATCH` | 422 | An AED contract has two different amounts | Contract register (P-CON-1) |
| `CONTRACT_REFERENCE_TAKEN` | 422 | The reference is already used on this project | Contract register (P-CON-2) |
| `DOCUMENT_STATE_INVALID` | 422 | The state of a staff or company document does not allow this | Staff documents (M11-2a) |
| `DOCUMENT_ALREADY_SUPERSEDED` | 422 | The document is not the current one, or its renewal is already open | Staff documents (M11-2a) |
| `DOCUMENT_ALREADY_CURRENT` | 422 | The person has a current document of this type, and only one is normal | Staff documents (M11-2a) |
| `DOCUMENT_DATES_INVALID` | 422 | Expiry before issue, or no expiry where the type has one | Staff documents (M11-2a) |
| `DOCUMENT_NUMBER_REQUIRED` | 422 | The type of document needs its number before it is submitted | Staff documents (M11-2a) |
| `PERSON_OFFBOARDED` | 422 | Nothing is added or changed for an offboarded person | Staff documents (M11-2a) |
| `CONTRACT_PARTY_TAKEN` | 422 | The participant already holds this role on the contract | Contract register (P-CON-2) |
| `CONTRACT_VALUE_NOT_SHOWN` | 403 | The caller sees the contract header and not its money; says nothing about whether a value exists | Contract register (P-CON-2) |
| `APPOINTMENT_HAS_FOREIGN_CONTRACT_ROLES` | 422 | An appointment whose holder has a role on another employer's contract cannot be ended | Contract register (P-CON-2) |
| `NUMBERING_PATTERN_INVALID` | 422 | A number pattern is outside the closed grammar (spec 02 §4.2) | Numbering |
| `NUMBERING_PATTERN_COLLISION` | 422 | A number pattern could print the same reference as another series of the project | Numbering |
| `NUMBERING_NUMBER_TAKEN` | 422 | The pattern would produce a number that already exists; change the pattern | Numbering |
| `NUMBERING_SCHEME_FROZEN` | 422 | A number of the series has been issued, so its sequence scope cannot change | Numbering |
| `NUMBERING_VALUE_MISSING` | 422 | The pattern or its sequence scope needs a code that was not supplied | Numbering |
| `IDEMPOTENCY_KEY_REUSED` | 422 | The key was used with a different request | Proposed |
| `MANDATORY_CLASS_LOCKED` | 422 | A request tries to disable a locked notification channel | ADR-0015, accepted |
| `RESUBMISSION_ACTIONS_OPEN` | 422 | A revision cannot be submitted while comment actions are open. `params.openCount` | Leader ruling; spec 02 gate |
| `PRICING_NOT_AVAILABLE` | 422 | Pricing is not available for the requested item or context | Leader ruling; commercial module |
| `PARTY_TYPE_NOT_ALLOWED` | 422 | The organisation's party type may not take this role or action | Leader ruling; tenancy module |
| `DUPLICATE_SIBLING_CODE` | 422 | A sibling in the same parent already uses this code | Project-structure module, see section 15 |
| `PARENT_CYCLE` | 422 | A move would make a node its own ancestor | Project-structure module |
| `ROOT_EXISTS` | 422 | The project already has a root node | Project-structure module / Proposed |
| `NOT_IN_ORGANISATION` | 422 | The referenced person or record does not belong to the organisation | Project-structure module / Proposed |
| `NESTING_NOT_ALLOWED` | 422 | The node type may not be nested under that parent | Project-structure module / Proposed |
| `DEPTH_EXCEEDED` | 422 | The hierarchy would exceed the maximum depth | Project-structure module |
| `CLIENT_ID_REUSED` | 422 | A `clientId` was repeated with a different body (section 4.5) | Proposed |
| `JOB_ALREADY_FINISHED` | 422 | Cancel was requested for a job in a terminal state | Proposed |
| `UPLOAD_CONTENT_MISMATCH` | 422 | Stored object size, hash or sniffed type differs from what was declared | Proposed (ADR-0007 module) |
| `ATTACHMENT_ENCRYPTED` | 422 | The uploaded file is protected with a password, so it cannot be scanned and was refused (RULINGS §15) | Proposed (attachments module) |
| `PRECONDITION_REQUIRED` | 428 | `If-Match` missing on a versioned write | Proposed |
| `RATE_LIMITED` | 429 | Too many requests. `Retry-After` is set | ADR-0011 |
| `INTERNAL_ERROR` | 500 | Unexpected failure. Generic detail, quote `requestId` | Main |
| `SERVICE_UNAVAILABLE` | 503 | A dependency is down | Main |
| `SESSION_STORE_UNAVAILABLE`, `SESSION_KEY_UNAVAILABLE`, `IDENTITY_PROVIDER_UNAVAILABLE`, `LOGIN_BUSY` | 503 | Session infrastructure failures | ADR-0011 |

**Upload codes (leader ruling).** `UPLOAD_INCOMPLETE` and `UPLOAD_CONTENT_MISMATCH`, both `422`, are the catalogue's codes. The attachments module (PR #58) uses these names and defines no others for the same conditions.

**Shared codes.** Each code below has **one owner**. Every other module references the code and **never redefines it**.

| Code | Status | Meaning | Owner |
| --- | --- | --- | --- |
| `DECISION_COMMENT_REQUIRED` | 422 | The outcome may not be recorded without a comment that says why | ADR-0014 |
| `SEGREGATION_OF_DUTIES` | 422 | The same person may not take both parts of a maker-checker or approval pair | ADR-0014 |
| `SIGNATURE_REQUIRED` | 422 | The action needs a signature that is not present | ADR-0014 |
| `STAMP_NOT_CONFIGURED` | 422 | The organisation has no company stamp configured for this action | The signatures design |
| `PROGRESS_NODE_NOT_LEAF` | 422 | Progress is claimed on a leaf; this WBS node has children | Main (`docs/design/live-progress-report.md`) |
| `PROGRESS_NODE_HAS_ENTRIES` | 422 | A WBS node with progress entries cannot become a parent | Main (`docs/design/live-progress-report.md`) |
| `PROGRESS_NODE_NOT_CONFIGURED` | 422 | The leaf has no progress method yet | Main (`docs/design/live-progress-report.md`) |
| `PROGRESS_STEP_ORDER_INVALID` | 422 | A step of a sequential leaf was ticked before an earlier one | Main (`docs/design/live-progress-report.md`) |
| `PROGRESS_CLAIM_BELOW_CERTIFIED` | 422 | A claim below the last certified value needs `correctionReason` | Main (`docs/design/live-progress-report.md`) |
| `PROGRESS_CLAIM_SUPERSEDED` | 422 | A later correction replaced the claim, so it can only be rejected | Main (`docs/design/live-progress-report.md`) |
| `PROGRESS_VERIFICATION_COMMENT_REQUIRED` | 422 | An adjusted or rejected verification needs a comment | Main (`docs/design/live-progress-report.md`) |
| `PROGRESS_HOLD_POINT_BLOCKED` | 422 | A hold point is not released. `params.holdPoint` and `params.releasingParty` name it | Main (`docs/design/live-progress-report.md`) |
| `MONEY_IN_TEXT` | 422 | A free-text field of a record visible outside its contract carries an amount or a price (section 7.8). `params.field` names the field | The platform money guard, defined in this document |
| `INVITATION_INVALID` | 422 | The invitation is expired, used or not valid for this person | Tenant onboarding |
| `FILES_UNCLASSIFIED` | 422 | Files on the record have no classification, so the action cannot proceed | Document control |
| `REVIEW_STAMP_REQUIRED` | 422 | A review decision needs a stamp (forwarding or review) that is missing, stale or bound to another step or decider | Document control (PR #69) |
| `REVIEW_STAMP_CODE_MISMATCH` | 422 | The review stamp shows another code than the decided outcome | Document control |
| `PRE_SUBMISSION_CHECK_FAILED` | 422 | A blocking pre-submission rule check failed. Carries `errors[]` with the item codes `TITLE_BLOCK_FIELD_MISSING`, `REVISION_NOT_IN_SCHEME`, `REVISION_UNEXPECTED`, `FILE_NAME_PATTERN_MISMATCH` and `STAMP_NOT_AVAILABLE`, path `checks.<checkKey>.files.<n>.<field>` | Document control |
| `RECORD_ONLY_PARTICIPANT` | 422 | The participant is record-only (an authority, a master developer, an FM operator, or any party set record-only), so no user can be seated for it. Nor can a record be shared with it: grant the organisation that acts for it | Tenancy (P-PTY); record grants (`pm_grants.grant_record_access`) |
| `SPEC_SECTION_UNKNOWN` | 422 | The specification section number is not in the project's section index | Document control |
| `TRANSMITTAL_AUTOMATIC_IMMUTABLE` | 422 | An automatic transmittal cannot be edited or voided | Document control |
| `CLASSIFICATION_LOCKED` | 422 | The classification can no longer be changed in the record's current stage | Document control (PR #69) |
| `ATTACHMENT_STATE_CHANGED` | 422 | The attachment changed state between the request and the action | Attachments (PR #58) |
| `GRANT_ROLE_CONFLICT` | 422 | The grantee already holds a different role on the record; revoke it before granting another | Record grants (`pm_grants.grant_record_access`) |
| `LAST_ORIGINATOR` | 422 | A record keeps at least one originator, so the last originator grant cannot be revoked | Record grants (`pm_grants.revoke_record_access`) |

**Every shared code is Proposed until its owner's PR merges.** Until then the owner's design is the definition, and this table only reserves the name and the owner.

**Per-module codes.** The designs for document control, tenant onboarding, signatures, progress, dashboards, forms, variations, blockers, chat and document generation each own their codes under section 6.2. Each design **registers its codes in `PROBLEM_CODES`, with a status, EN and AR titles and a test, in the PR that merges it**, and adds them to this section. Until then they are proposals in that design, not part of this catalogue.

Further module codes follow the pattern of section 6.2. The login redirect vocabulary of ADR-0011 D1 (`LOGIN_FAILED_CODES`) is **not** Problem Details and is not in this table.

### 6.4 What a client must do per status

| Status | Client action |
| --- | --- |
| 400 | Fix the request. Do not retry unchanged |
| 401 | Re-authenticate (`SESSION_EXPIRED`) or step up (`STEP_UP_REQUIRED`), then retry |
| 403 | Show "not permitted". Do not retry |
| 404 | The thing is not there for this caller. Do not retry |
| 409 | A concurrent change. `STALE_VERSION`: refetch, merge, retry with the new `ETag`. `STEP_NOT_OPEN`: refresh the workflow. `IDEMPOTENCY_IN_PROGRESS`: retry after `Retry-After` |
| 422 | Fix the input, the reference or the situation the rule names. Do not retry unchanged |
| 428 | A client bug: send `If-Match` |
| 429, 503 | Retry after `Retry-After` with backoff and jitter (Standards §4) |
| 5xx | Retry only if the operation is idempotent (`GET`, or a `POST` with an `Idempotency-Key`) |

### 6.5 Which error wins: precedence

The server evaluates in this order and returns the first failure. The order exists so an error never discloses more than the caller may know.

1. **Transport:** `414`, `413`, `415`, malformed JSON `400`.
2. **Authentication:** `401`.
3. **Tenant context:** `400 TENANT_CONTEXT_MISMATCH`, `403 TENANT_NOT_ALLOWED`.
4. **Path and query shape:** `400 VALIDATION_FAILED` (a malformed id in the path is a shape failure, not a miss).
5. **Object visibility:** a missing **or hidden** id in the path, **or in a query parameter that scopes a read** (for example `?targetId=`), is `404 NOT_FOUND` (leader ruling). A query id behaves like a path id because it selects what is read. A filter value that merely narrows a list (`filter[status]`) is not a scope and never produces a 404. The two cases are indistinguishable in status, code, body, headers and timing class (spec 01 R-38 and R-46). RLS is what makes a hidden row not exist for the query.
6. **Permission on the visible object:** `403 FORBIDDEN`.
7. **Step-up:** `401 STEP_UP_REQUIRED` when the action needs a stronger or more recent authentication (ADR-0014 D8). It comes after authorisation, so only a caller who may act learns that a step-up would help, and before the replay lookup, so a replay cannot bypass it.
8. **Body shape:** `400 VALIDATION_FAILED`.
9. **Idempotency claim:** `400`, `409 IDEMPOTENCY_IN_PROGRESS` after the lock timeout, `422 IDEMPOTENCY_KEY_REUSED`, or a replay of a stored `2xx` (which ends evaluation: preconditions and rules are not re-run).
10. **Preconditions:** `428`, then `409 STALE_VERSION`.
11. **References in the body:** `422 REFERENCE_INVALID`.
12. **Rules and state:** `422` rule codes, or `409 STEP_NOT_OPEN` for the workflow concurrency case.

Why 403 before `STALE_VERSION`: a caller who may not act must not learn the current version. Why 404 for hidden objects before anything else: it is the only check that must not depend on the caller's permissions.

A **body** reference that is hidden is `422 REFERENCE_INVALID`, never `404` and never `403`, so a write cannot be used to probe for ids. The same applies to a list of ids in a bulk action: one bad id fails the whole request with no hint about which are visible beyond the path of the first (ADR-0015 for acknowledge).

### 6.6 No internal detail

- `detail` and `errors[].message` come from a fixed catalogue keyed by `code`, never from a thrown error's `message`. Framework errors map to fixed wording (as `FASTIFY_CLIENT_FAILURES` does today).
- Stack traces, SQL, constraint names, table names, file paths, library versions and other tenants' data are never in a response. They are in the log with the `requestId` and the `cause` chain (Standards §4, §5).
- A database unique-violation is translated by the repository into the rule's own `422` code, never surfaced raw.

### 6.7 Exceptions

Operational probes return their own small bodies: `/api/health` and `/api/ready` return `{ "status": ... }`, and a not-ready `/api/ready` is `503` with the readiness body, not a problem. Everything else is Problem Details.

## 7. Data conventions

### 7.1 Naming and casing (leader ruling R1)

JSON member names and query parameter names are **camelCase** (`createdAt`, `rowVersion`). The existing wire contract already uses camelCase (`requestId`), and TypeScript clients need no renaming. Database columns stay `snake_case` and the repository maps them. Specs write the stored names (`row_version`, `amount_minor`); the wire name is the camelCase of it (`rowVersion`, `amountMinor`). This is a leader ruling (R1), and it matches `@pm/contracts` (`projectId`, `stepId`). ADR-0015's `expected_version` is superseded by `If-Match` (section 5.4).

### 7.2 Ids

- **Format.** A UUID in lowercase canonical text (`6f9d2c41-...`), generated by the server (`gen_random_uuid()`, UUIDv4). Parsed with `z.uuid()`. A malformed id in a path is `400 VALIDATION_FAILED`.
- **Opaque.** Clients never parse, order or construct ids, and ids carry no meaning or tenant. Standards §8: not sequential, not guessable.
- **Human references** (RFI-0042, drawing numbers) are separate, visible fields (`reference`), unique within their scope, never used as path ids.
- **Client-generated ids** exist only as `clientId` (section 4.5), always scoped by tenant.
- **A foreign key in a body or response is the bare id string** (`"projectId": "..."`). A to-one link is not an embedded object.

### 7.3 Timestamps and dates

- **Instants** (something that happened or will happen at a moment): RFC 3339 in UTC with `Z` and **millisecond** precision, `2026-12-07T08:30:00.123Z`. Server output is always this form. Input accepts any RFC 3339 offset and is normalised to UTC. Naming: `<verb>edAt` (`createdAt`, `submittedAt`) and `<noun>At`.
- **Calendar dates** (a day on the site calendar, such as a report date or a due date with no time): `YYYY-MM-DD`, **in the Asia/Dubai time zone** (leader ruling, spec 03 R-32). A date field never carries a time or an offset. Naming: `<noun>Date`, `dueDate`. A calendar date is not converted to an instant by clients; deriving the instant of "end of day in Dubai" is the server's job.
- **Durations** are integer seconds in `<noun>Seconds`, not ISO 8601 strings.
- **Never** epoch numbers, local times without an offset, or `DD/MM/YYYY` strings on the wire. Display formatting and the Hijri calendar are presentation concerns of the client (web i18n).

### 7.4 Money, percentages, quantities

- **Money (leader ruling, spec 01 C-33).** Integer minor units plus a currency code: `{ "amountMinor": 1250000, "currency": "AED" }` (12,500.00 AED, 2 decimals). In a record the pair is flat, `<name>Minor` and `currency` beside it, matching the stored `<name>_minor` and `currency`. When the currency is not AED, the AED amount is stored beside it by the owning module. **Never** floats, never decimal strings for money. The contract type is `z.number().int().safe()`, so a value above `Number.MAX_SAFE_INTEGER` fails `400 VALIDATION_FAILED`. The currency is a three-letter ISO 4217 code, and the number of minor-unit digits is a property of the currency, never assumed to be 2.
- **Percentages and rates (leader ruling).** Integer **basis points**, suffix `Bps`: 5.25% is `525`. Range is declared per field (a retention rate is `0..10000`; a variation can exceed that).
- **Fractional quantities** (BOQ quantities, areas) are not ruled yet. **Proposed:** a decimal **string** with a unit code, `{ "value": "12.345", "unit": "m3" }`, never a JSON number, so no precision is lost in transit. The owning spec confirms the unit catalogue.

### 7.5 Enums

- **Values are stable lowercase `snake_case` strings** (`presenter_asserted`, `in_review`). Never numbers, never display text. Reason and problem codes are the one `SCREAMING_SNAKE_CASE` family (`LIST_STALE`).
- **Request enums are closed.** An unknown value is `400 VALIDATION_FAILED` with field error code `INVALID_ENUM_VALUE`.
- **Response enums are open.** Adding a value is non-breaking (section 1.3), so clients must handle an unknown value with a neutral fallback.
- Labels are rendered by the client from the value, in the user's language (web i18n catalogues). The API sends no labels for enums.

### 7.6 Localisation

- **Languages:** `en` (default) and `ar`.
- **Selection:** the `Accept-Language` request header, parsed with quality values and matched to the supported set; no match falls back to `en`. The response says what was used with `Content-Language`, and has `Vary: Accept-Language` wherever language affects the body.
- **What is localised:** the Problem Details `title`, `detail` and `errors[].message`. The strings live in one catalogue keyed by problem or field-error code, with an English and an Arabic entry, and the same CI parity check that spec 01 R-32 requires for UI strings (a key missing in one language fails CI). The catalogue lives in `@pm/contracts` so the web app and mobile reuse it for offline messages.
- **What is not localised:** `code`, `params`, enum values, ids, and **user-entered content** (names, descriptions, comments), which are returned exactly as stored. Bilingual master data is the owning module's concern.
- **Arabic plurals** use CLDR categories (zero, one, two, few, many, other) through ICU MessageFormat (ADR-0015 D8). A message with a count passes the number in `params` and the client formats, or the server selects the plural form.
- **Direction and numerals** are presentation. The API sends Western Arabic digits in JSON numbers only, as JSON requires.

### 7.7 Nullability and shape

- **Responses are shape-stable:** every declared field is present on every response. A value with no content is `null`, never omitted and never `""`. Arrays are `[]`, never `null`. Booleans are never `null`.
- **Create requests:** an omitted optional field means "use the default or leave unset". `null` is accepted only for fields the contract declares nullable.
- **`PATCH`:** omitted means unchanged, `null` means clear (nullable fields only), anything else sets.
- **Strings** are trimmed, NFC-normalised, with a declared maximum. A required string that is blank after trimming is `VALIDATION_FAILED`. Control characters other than newline and tab are refused.
- **Unknown keys** are rejected on every request body (strict schemas). A client cannot smuggle a field such as `tenantId` or `rowVersion` into a write.
- **Server-owned fields** (`id`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy`, `rowVersion`) are never accepted in a request. **`tenantId` is never returned in a resource payload and never accepted** (leader ruling). The client never needs its own tenant id to call the API. The cross-tenant project picker returns an opaque switch handle, designed with the auth-session module (ADR-0011), not a tenant id.

### 7.8 Money visibility (leader ruling R7, L-039)

Anything derived from a contract-scoped (CON) record is itself CON, with its `contract_id` and the `contract_party` policy of ADR-0005 Amendment 4 (PR #62). That covers child rows, snapshots, renditions, comments, search-index rows, events and notifications.

- **A response, an event or a list row for a WSH or GRT record carries no amount and no id of a CON row.** At most it carries a boolean `hasCost`.
- **Free text on a WSH or GRT row that could hold a price is a leak.** The text belongs on the CON row. A field that can hold a price is never a free-text field on a visible record.
- Sorting, filtering, counts and cursors obey the same rule (sections 2.2 and 2.3): a CON field is never a key for a caller outside the contract.
- **The money guard (leader ruling).** There is **one platform guard**, `MoneyGuard.check(field, text)`, and it owns `MONEY_IN_TEXT`:
  - It runs on every write to a free-text field of a WSH, GRT or TND table: titles, descriptions, comments, minutes text, chat sent to a non-contract channel, and bidder-authored text.
  - It rejects with `422 MONEY_IN_TEXT` and `params.field`, **before any state change**.
  - **Detection:** a currency code, word or sign next to a number, in either order, with an optional magnitude (`50k`, `3 million`). The list of currencies is `GUARD_TABLE` in `@pm/contracts`, data with tests, not module code. Quantities and dimensions without a currency pass. A line break never joins a number and a currency.
  - **A figure with no currency.** A price word (quotation, quote, price, cost, amount, value, rate, fee, or their plurals; السعر، المبلغ، التكلفة، القيمة) followed within four words by a figure of four digits or more, or with thousands separators, is refused too (rule `MG-BARE`). Figures grouped with spaces (`45 000`) and `priced` count too. It passes when a unit follows the figure (also compound, as `kg/m3`), a reference word (code, item, drawing, رقم, بند) comes just before it, the figure is part of a code or a date, or a sentence or a line ends between the two. A figure written before the word, or in words, is not found.
  - **Length.** A guarded contract field declares `.max()` of at most 10,000 characters, and `moneyFreeText` refuses a schema without one. A longer text is refused and never scanned.
  - **Coverage.** Every text or JSON column that the application can write on a WSH, GRT or TND table is declared as guarded, or as not free text with a reason (`apps/api/test/support/money-text-columns.ts`). Columns older than the rule are on a list that only shrinks.
  - **Contract wording.** A currency word may follow a nationality from a closed list (`500 US dollars`, `500 Saudi riyals`, `500 سعودي ريال`), and one bracketed run of letters may stand between the number and the currency when it holds a number word, in English or Arabic (`5,000 (five thousand) dirhams`, `AED (five thousand) 5,000`). Any other remark joins nothing (`Level 2 (near lift) AED cabinet`), and so does a bracket that holds figures, which the other rules read.
  - **Spelling.** Accented letters, curly and angle quotation marks, a run of dots and a plural `AEDs` do not hide an amount. A text that folds to more than twice the length limit is refused unread.
  - **The defibrillator and codes.** "AED" is also a defibrillator and part of codes. These shapes pass, and no others (`site-terms.ts`): a code numbered with a leading zero (`PTW-AED-0012`, `AED-01`), a distribution-board path (`DB/AED/1`; also `MDB`, `SMDB`, `EDB`, `LP`, `PP`, `MCC`), "in" or a table bar before a place (`in AED room`, `| AED station`, `in Dh zone`), and `cabinet in AED 1` with one digit. Each needs one line, and none passes when an amount is written just before: three digits or more, a grouped or decimal number, or a magnitude word (`15,000 in AED box`). `AEDs` counts defibrillators beside a number under 100 with no magnitude word (`2 AEDs`, but not `50k AEDs`).
  - **CON fields are exempt.** Modules call the guard. They never write their own check or their own code.
- **The guard is an aid, not the wall.** Table classes and permissions keep prices from a caller. The guard does **not** catch:
  - an amount in words ("five thousand dirhams"), also when the currency stands inside the bracket (`5,000 (five thousand dirhams)`);
  - a nationality that is not on the list, or other words between the number and the currency (`500 Canadian dollars`, `500 net AED`);
  - a share of the contract ("3% of the contract sum");
  - a number with no currency, or a currency spelled another way (`Rs`, `ر.س`, `A E D`, look-alike letters of another alphabet);
  - a code whose letters are written in two unusual forms with a third kind glued on;
  - a small or metre-like amount worded like a place (`50 in AED room`, `5m in AED room`) or like a code (`AED-050`); a number beside `AEDs` with only a lone `m` (`3m AEDs`);
  - HTML entities, and amounts in pictures, scans or attachments;
  - number first with sentence punctuation or a spaced dash before the currency (`500, AED`, `500 - AED`), which reads like `Level 2 - AED cabinet`;
  - a number and its currency on two lines.
- **Known false refusals,** and the way out for the person writing:
  - `DH 12 rev C`, a drawing or door code written with a space: write it with a dash (`DH-12`);
  - a number beside a bracket with a number word and `AED` as a defibrillator (`5 (five) AED cabinets`, `Door 5 (one leaf) AED`): write "defibrillator";
  - `2 AED units at gate 3`, where `AED` is a defibrillator: write "defibrillator" or `2 AEDs`;
  - any real currency code beside a number, such as `5 SAR` for five search and rescue teams: write the words out.

### 7.9 One class per table (leader ruling R9)

A table has exactly one access class (TEN, WSH, GRT, PRV or CON), and so does every row in it.

- **A row derived from a CON record lives in a sibling table** with `contract_id NOT NULL` and the CON policy, plus the parent's other policies.
- **A reader that needs both** (the visible record and its CON sibling) uses a `security_invoker` view built with `UNION ALL`, so each branch is evaluated under the caller's own policies.
- **A policy never contains `OR`** to mix classes. Mixing classes in one policy is how a row leaks to a party that should not see it.
- **R9 covers GRT too.** A row derived from a GRT record lives in a GRT table with the parent's grant policy.
- **Events about CON records carry ids and status only**, never amounts or text, and are consumed only by `contract_party`-scoped consumers.
- **The visible route never joins the CON sibling.** Only the CON route may use the `UNION ALL` view. The visible representation carries at most `hasCost` (section 7.8).

## 8. Bulk operations, long-running work, files and rate limits

### 8.1 Bulk operations

Bulk exists only where a spec allows it (spec 01 §5.2 allows acknowledge and delegate). It is a **collection-level command** with an array in the body.

- `POST /v1/<collection>/<action>` with `{ "items": [ ... ] }`. At most **100** items (product default (configurable)); more is `400 VALIDATION_FAILED`. `Idempotency-Key` is required.
- **Atomic by default.** All items succeed or none are applied, in one transaction. Any failure returns one problem (`422 REFERENCE_INVALID` for a bad reference, with `errors[].path = "items.3.id"`, for example). A caller must not be able to tell hidden ids from missing ones, so the problem names the first failing path only and not the set.
- **Partial mode** is opt-in per route (`bulk: 'partial'` in the contract), used only where partial success is the point (an import row set). It returns `200` with `{ "results": [ { "index": 0, "status": 201, "resource": {...} }, { "index": 1, "status": 422, "problem": {...} } ] }`. Each `problem` is a full Problem Details object. `207 Multi-Status` is **not** used (it is a WebDAV status with XML expectations).
- A bulk action never edits a versioned record (section 5.4).
- **Larger or slower than the bound** is not a bulk call: it is a job (section 8.2).

### 8.2 Long-running work: one async pattern

**Leader addendum:** large uploads and long operations (drawing sets, AI hints) follow one pattern. **A request that cannot finish within the API budget starts a job and returns `202`.** The budget is the p95 target of 300 ms (Standards §11); anything that can exceed about 2 seconds, or whose duration depends on input size, is a job. Imports, exports, report generation, drawing-set processing, AI hint generation and bulk work over the cap all use it.

**1. Start.** `POST` the operation (with `Idempotency-Key`). The handler validates, checks permissions, **enqueues** the work (BullMQ, ADR-0004, through the outbox so the enqueue commits with the request's data) and returns:

```http
HTTP/1.1 202 Accepted
Location: /api/v1/projects/2c7e9a10-5d3b-4f86-8a41-0b6d9e3f7c52/jobs/6f9d2c41-3b7a-4e58-9a12-8d0c5e7b1f34
Retry-After: 2
Content-Type: application/json
X-Request-Id: ...

{ "id": "6f9d2c41-3b7a-4e58-9a12-8d0c5e7b1f34", "kind": "drawing_set_process", "status": "queued", ... }
```

**2. Poll.** `GET /v1/projects/{projectId}/jobs/{jobId}` returns the job resource. The job's own failure is **data**, so a failed job is still `200`:

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | uuid | |
| `kind` | enum | The operation (open enum) |
| `status` | `queued`, `running`, `succeeded`, `failed`, `cancelled` | Terminal: the last three |
| `projectId` | uuid or null | Set for project-scoped jobs |
| `createdAt`, `startedAt`, `finishedAt` | instants or null | |
| `progress` | `{ "done": int, "total": int }` or null | |
| `result` | `{ "href": string, "resourceType": string, "resourceId": uuid }` or null | Where the produced record is |
| `error` | Problem Details object or null | Set when `failed`. Same catalogue and localisation as any error |

While `queued` or `running` the response has `Retry-After` (seconds) as the polling hint.

**3. Cancel.** `POST /v1/projects/{projectId}/jobs/{jobId}/cancel` returns `202` and is idempotent. A job already terminal returns `422 JOB_ALREADY_FINISHED`.

Rules:

- **Jobs are project-owned (leader ruling R5).** A job started from a project route lives under `/v1/projects/{projectId}/jobs`. **`/v1/jobs/{jobId}` exists only for jobs that belong to no project** (for example a tenant-level import or export), and its start route is the tenant-level route that created it. A project job is never reachable through `/v1/jobs`.
- **Visibility.** A job is visible to its creator and to users with the permission on its target. Anyone else gets `404 NOT_FOUND`, the same as an unknown id.
- **Idempotent start.** A replay of the start with the same key returns the **same** `202` and the same job id.
- **The worker runs in the tenant context** that created the job (RLS applies in the job as in a request) and writes the result in a transaction. Jobs are idempotent and resumable (Standards §11), with a dead-letter path for poison messages.
- **Retention.** Terminal jobs are kept 30 days (product default (configurable)).
- **Notification** of completion goes through the notification engine (ADR-0015), not through a callback in the API. Polling is the contract.

### 8.3 Files: presigned transfer (ADR-0007)

The API never proxies file bytes. ADR-0007 owns the pipeline; this is its HTTP shape.

1. **Start.** `POST /v1/projects/{projectId}/uploads` (idempotent) with `{ fileName, contentType, sizeBytes, sha256 }`. Validates size and an allow-listed type, creates an `upload` record, and returns `201`:
   `{ "id": "...", "expiresAt": "...", "target": { "method": "PUT", "url": "https://...", "headers": { "content-type": "...", "x-amz-checksum-sha256": "..." } } }`.
   Large files use a multipart variant that returns one URL per part.
2. **Transfer.** The client `PUT`s the bytes straight to object storage with exactly the signed headers. **The presigned URL is a bearer credential:** it is never logged, never put in a URL the app logs, expires within 15 minutes (product default (configurable)), and is bound by the signature to the size, content type and checksum declared in step 1. The bucket's CORS and the web app's `connect-src` allow the storage origin (infrastructure, ADR-0012).
3. **Complete.** `POST /v1/projects/{projectId}/uploads/{uploadId}/complete` (idempotent). The server checks the object exists (`422 UPLOAD_INCOMPLETE` if not), that size and hash match (`422 UPLOAD_CONTENT_MISMATCH`) and sniffs the content type (never trusting the extension, ADR-0007), then creates the document version. Scanning, preview and extraction run as jobs; the response is `201` with the document in `processingStatus: "pending"`, or `202` with a job when the work is large (section 8.2).
4. **Download.** `GET /v1/projects/{projectId}/documents/{documentId}/versions/{n}/content` is authorised by the policy service and answers **`303 See Other`** with `Location:` a presigned `GET` URL valid for 60 seconds or less (ADR-0007) and `Cache-Control: no-store`. The `Authorization` header is not forwarded to a different origin by browsers, which is what is wanted.
5. **Error codes** for steps 3 and 4 are `UPLOAD_INCOMPLETE` and `UPLOAD_CONTENT_MISMATCH` (section 6.3). The attachments module uses exactly these.
6. **Never** a public bucket URL, never a long-lived URL stored in a record, and never an anonymous drawing view (L-033).

### 8.4 Rate-limit headers

- **Keys.** Per authenticated principal within the tenant, and per client IP for unauthenticated routes. State is in Valkey (ADR-0004). Limit classes are declared per route: `read`, `write`, `expensive` (exports, AI, search with `q`) and `auth` (ADR-0011).
- **Product defaults (configurable, proposed):** `read` 300 per minute, `write` 120 per minute, `expensive` 10 per minute per principal.
- **On every limited response:** `RateLimit-Policy: "read";q=300;w=60` and `RateLimit: "read";r=212;t=41` (the IETF draft, revision `-12`, section 0.1).
- **On `429`:** `Retry-After: <seconds>` (RFC 9110 §10.2.3, normative) and Problem Details `RATE_LIMITED`. Clients and the web client back off on `Retry-After`.
- **Limits never reveal other users' usage.** The numbers are the caller's own.
- Per-tenant API keys with their own quotas are an R-later feature (spec 01 U-13) and use the same fields.

## 9. OpenAPI

### 9.1 Single source

**The Zod contracts in `@pm/contracts` are the source of truth.** A route is one `RouteContract` (`defineRoute`), registered on the server from the descriptor and rendered into OpenAPI 3.1 from the same descriptor, so the live route, the validation and the document cannot drift. `GET /api/openapi.json` serves it, and `/api/docs` serves Swagger UI outside production.

A route contract is extended to carry everything this document defines:

- `request: { params, query, body, headers }`, each a Zod schema. The server's `ZodValidationPipe` parses them; OpenAPI renders them as `parameters` and `requestBody`.
- `responses` per status, including success headers (`ETag`, `Location`, `Retry-After`, `RateLimit`).
- `problems: ProblemCode[]` the route can return, rendered as response entries that reference the Problem Details component, so the code list per operation is in the document.
- `idempotency: 'required' | 'optional' | 'none'`, `concurrency: 'if-match' | 'none'`, `list: { sort, filter, maxLimit }`, `cache: 'no-store' | 'revalidate'`, `limit: 'read' | 'write' | 'expensive' | 'auth'`, `permission: 'resource:action'` (spec 01 R-1).
- Request schemas are rendered with `io: "input"` and strict objects (`additionalProperties: false`); responses with `io: "output"`. Reusable shapes are named once (Zod `id` metadata) and referenced.

### 9.2 How clients get their types

- **Web and mobile (TypeScript):** import schemas and `z.infer` types from `@pm/contracts`, and call the API through the typed client driven by the route contract (`apps/web/src/api/client.ts`). There is no generated client and no second copy of any type (Standards §3: one source of truth).
- **Everyone else** (integrators, API-key customers, test tools): the published `openapi.json`, with Problem Details declared once as a component.
- **Contract tests** run the API against the OpenAPI document (response bodies validated against the declared schema for every declared status).

### 9.3 Publishing and CI

Planned (2026-12-23): the committed `openapi.json` and the two CI checks below are a follow-up without a slice.

- **Snapshot.** The generated document is committed as `docs/api/openapi.json` and CI regenerates it and fails on a diff, so a contract change is always visible in a PR.
- **Breaking-change check.** CI compares the snapshot with `main` using an OpenAPI diff tool and fails on a change that section 1.3 calls breaking, unless the PR adds a `/vN`.
- **Descriptions** are written once in the contract and are English. Problem titles are localised (section 7.6), not the OpenAPI text.

## 10. Security headers, CORS and caching

### 10.1 Security headers

Every response carries what `configureHttpApp` sets through `@fastify/helmet`:

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` (Swagger UI routes only get the plugin's policy, never in production) |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `no-referrer` |
| `X-Content-Type-Options` | `nosniff` |
| `Strict-Transport-Security` | helmet default |
| `X-Request-Id` | The request id, also in the problem body |

And, per this document, `Cache-Control` (section 10.2). `Content-Type` is always declared (`application/json`, `application/problem+json`). Errors set no `Set-Cookie`.

### 10.2 Caching of private data

- **Default for every `/api` response: `Cache-Control: no-store`.** Responses contain tenant data, and many contain S2 to S4 fields masked by clearance. `no-store` keeps them out of browser disk caches and any intermediary (ASVS, Standards §7).
- **Opt-in `Cache-Control: private, no-cache` with `ETag` and `Vary: Cookie, Authorization, Accept-Language`** is allowed per route, only for S1 reference data whose representation does not vary by clearance. The route declares `cache: 'revalidate'`; `If-None-Match` is then honoured with `304`.
- A route whose representation varies by the caller's masking **MUST** declare `no-store`.
- **`ETag` on writes is independent of caching.** A `no-store` response still carries its `ETag`, which `fetch` can read for `If-Match`.
- **Error responses** are `no-store`. Presigned redirects are `no-store`.
- **Shared caches and CDNs** never cache `/api`. The ingress is configured to bypass cache for the path (ADR-0012).

### 10.3 CORS and credentials under the BFF (ADR-0011)

- **There is no CORS.** The web app and the API share one origin, so the API registers **no CORS plugin** and sends **no `Access-Control-Allow-*` headers**, never `Access-Control-Allow-Credentials`. A cross-origin page cannot call it with credentials, and its preflight is never approved. A test asserts this today (`apps/api/test/app.test.ts:243`, "adds no Access-Control-Allow-* headers").
- **Browser calls** use the session cookie (`__Host-pm_sid`, `HttpOnly`, `Secure`, `SameSite=Strict`) and send the static header `X-PM-CSRF: 1` on every non-safe method. The API checks it with `Origin` and `Sec-Fetch-Site` (`CSRF_REJECTED`, ADR-0011 D4).
- **A read the person did not make** (a timer, or a network that came back) carries `X-PM-Background: 1`. It is authenticated and authorised like any other and does **not** extend the session's idle window (ADR-0011 D5), so an unattended page is signed out. A client can only shorten its own session with it.
- **Sign-in with the password again:** `GET /auth/login?fresh=1` asks the identity provider to authenticate the person even if it still remembers a session. The web app uses it after a session ended under an open page.
- **Mobile and integrations** send `Authorization: Bearer` and are not subject to the CSRF check.
- **If a cross-origin client is ever needed** (a partner portal), it is a new decision with its own origin allow-list per route class, never a wildcard, and never for cookie-authenticated routes.

## 11. Request correlation and observability

- The client sends `X-Request-Id` (1 to 128 characters of `[A-Za-z0-9._-]`); otherwise the server generates one. It is echoed on every response, logged on every line and in every problem body (`requestId`).
- Every error is logged once at the boundary with `code`, `status`, `requestId`, the tenant id and the cause chain. 4xx are `warn`, 5xx are `error` (the existing filter behaviour).
- RED metrics (rate, errors, duration) are labelled by `operationId`, status class and `code` for 4xx and 5xx, never by path with ids.
- Log lines contain identifiers, never payloads, tokens or personal data (Standards §5).

### 11.0 The `secretPath` route flag

Not built yet (2026-12-23): no flag, test or lint rule exists. The slice that adds the calendar feed, the first such route, builds them first.

A route whose URL path carries a secret (today the calendar feed, `GET /calendar-feeds/{token}.ics`, `docs/design/dashboards-and-reports.md` §11.5) is declared with the flag **`secretPath: true`** in its route options. For such a route the platform logs the **route template** (`/calendar-feeds/:token.ics`) and never the concrete path, in all of these places:

- the request serializer (the access and request log lines);
- the 404 handler and every other error filter, including the 404 for an unknown token;
- `securityEvent` (`apps/api/src/platform/logging/security-event.ts`);
- telemetry span names and attributes, and the `http.route` and `url.path` attributes.

The flag is read in one place, the request-log serializer, and every other sink takes the already-redacted value from it, so a module cannot forget it. **Test:** `secret-path.canary.test.ts` registers a route with the flag, fetches it with a canary token, and greps every sink (request log, error log, `securityEvent`, spans, the problem body) for the canary. A route without the flag that logs a path with a `:token` parameter fails a lint rule. **Residual risk:** edge proxies and platform logs keep raw URLs unless their own configuration redacts them (the observability ADR-0018 follow-up lists this).

### 11.1 One shared piece per job (leader ruling R8)

An endpoint uses the platform's shared piece and never a local copy:

| Job | Shared piece |
| --- | --- |
| Open blockers on a record | The `Blockers` port and register (PR #79) |
| Record numbers | `NumberingService.allocateNumber`, inside a transaction opened with `withScope` for that project (otherwise `SCOPE_MISMATCH`, 500, a caller bug) |
| Approval and review workflow | The ADR-0014 engine (PR #43) |
| Notifications | The ADR-0015 planner, never a direct send (PR #59) |
| Generated documents and exports | ADR-0017 document jobs with `commercialScope` (PR #60) |
| Idempotency | The one store of section 4 |

## 12. Worked examples

The types are proposed extensions of the real ones in `packages/contracts/src/routes.ts` and `problem.ts`. The `projects` table is the real one in `apps/api/src/platform/database/schema/projects.ts`; `rowVersion` is the column it needs (section 15).

### 12.1 A list endpoint

Contract (proposed shape; `defineRoute` and `problemDetailsSchema` exist today):

```ts
export const listProjectsRoute = defineRoute({
  operationId: 'listProjects',
  method: 'get',
  path: '/v1/projects',
  summary: 'List the projects the caller can see',
  tags: ['projects'],
  permission: 'project:view',
  list: {
    maxLimit: 200,
    defaultSort: ['name', 'id'],
    sort: ['name', 'createdAt'],
    filter: { name: ['eq'], createdAt: ['gte', 'lte'] },
  },
  responses: {
    200: { description: 'One page of projects.', schema: projectPageSchema },
  },
});
```

Exchange:

```http
GET /api/v1/projects?limit=2&sort=-createdAt&filter[createdAt.gte]=2026-01-01T00:00:00.000Z HTTP/1.1
Accept: application/json
Accept-Language: ar
X-Request-Id: 7c9e6679-7425-40de-944b-e07fc1f90ae7
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store
Content-Language: ar
Vary: Accept-Language
Link: </api/v1/projects?limit=2&sort=-createdAt&filter%5BcreatedAt.gte%5D=2026-01-01T00%3A00%3A00.000Z&cursor=eyJ2IjoxLC4uLn0.hmacSig>; rel="next"
X-Request-Id: 7c9e6679-7425-40de-944b-e07fc1f90ae7

{
  "data": [
    { "id": "5b1f2c3e-0d4a-4e8b-9c7d-1a2b3c4d5e6f", "name": "Marina Tower B", "createdAt": "2026-11-20T06:12:44.310Z", "rowVersion": 3 },
    { "id": "0a8d4f12-7e6b-4c35-8f19-2d3e4f5a6b7c", "name": "Creek Residences", "createdAt": "2026-10-02T09:01:10.007Z", "rowVersion": 1 }
  ],
  "page": { "limit": 2, "nextCursor": "eyJ2IjoxLC4uLn0.hmacSig" }
}
```

A tampered cursor:

```http
HTTP/1.1 400 Bad Request
Content-Type: application/problem+json

{
  "type": "urn:problem:validation-failed",
  "title": "فشل التحقق من الطلب",
  "status": 400,
  "detail": "الطلب لا يطابق عقد واجهة البرمجة.",
  "instance": "/api/v1/projects",
  "code": "VALIDATION_FAILED",
  "requestId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "errors": [ { "path": "cursor", "code": "CURSOR_INVALID", "message": "المؤشر غير صالح أو منتهي الصلاحية." } ]
}
```

### 12.2 A create endpoint with an idempotency key

```ts
export const createProjectRoute = defineRoute({
  operationId: 'createProject',
  method: 'post',
  path: '/v1/projects',
  summary: 'Create a project in the caller\'s tenant',
  tags: ['projects'],
  permission: 'project:create',
  idempotency: 'required',
  request: { body: createProjectSchema /* z.object({ name: z.string().trim().min(1).max(200) }).strict() */ },
  responses: { 201: { description: 'Created.', schema: projectSchema } },
  problems: ['VALIDATION_FAILED', 'FORBIDDEN', 'IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_IN_PROGRESS', 'IDEMPOTENCY_KEY_REUSED'],
});
```

```http
POST /api/v1/projects HTTP/1.1
Content-Type: application/json
Idempotency-Key: "11111111-1111-4111-8111-111111111111"
X-PM-CSRF: 1

{ "name": "Marina Tower B" }
```

```http
HTTP/1.1 201 Created
Location: /api/v1/projects/5b1f2c3e-0d4a-4e8b-9c7d-1a2b3c4d5e6f
ETag: "1"
Cache-Control: no-store
Content-Type: application/json

{ "id": "5b1f2c3e-0d4a-4e8b-9c7d-1a2b3c4d5e6f", "name": "Marina Tower B", "createdAt": "2026-12-07T08:30:00.123Z", "rowVersion": 1 }
```

The connection drops and the client retries with the **same** key:

```http
HTTP/1.1 201 Created
Idempotent-Replayed: true
Location: /api/v1/projects/5b1f2c3e-0d4a-4e8b-9c7d-1a2b3c4d5e6f
ETag: "1"
```

The same key with `{ "name": "Other" }`, or on another route, is `422 IDEMPOTENCY_KEY_REUSED`. A duplicate that waits longer than the lock timeout for the first request is `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After: 2`.

### 12.3 An update with `If-Match`

```http
PATCH /api/v1/projects/5b1f2c3e-0d4a-4e8b-9c7d-1a2b3c4d5e6f HTTP/1.1
Content-Type: application/json
If-Match: "1"
X-PM-CSRF: 1

{ "name": "Marina Tower B (Phase 2)" }
```

```http
HTTP/1.1 200 OK
ETag: "2"
Cache-Control: no-store
Content-Type: application/json

{ "id": "5b1f2c3e-0d4a-4e8b-9c7d-1a2b3c4d5e6f", "name": "Marina Tower B (Phase 2)", "createdAt": "2026-12-07T08:30:00.123Z", "rowVersion": 2 }
```

Someone else changed it first, so the same `If-Match: "1"` is now stale:

```http
HTTP/1.1 409 Conflict
Content-Type: application/problem+json

{
  "type": "urn:problem:stale-version",
  "title": "Out of date",
  "status": 409,
  "detail": "The record was changed by someone else. Reload it and try again.",
  "instance": "/api/v1/projects/5b1f2c3e-0d4a-4e8b-9c7d-1a2b3c4d5e6f",
  "code": "STALE_VERSION",
  "requestId": "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  "params": { "currentRowVersion": 2 }
}
```

An unknown key (`{ "tenantId": "..." }`) is `400 VALIDATION_FAILED` with `errors: [{ "path": "tenantId", "code": "UNKNOWN_KEY", ... }]`. A missing `If-Match` is `428 PRECONDITION_REQUIRED`. A project the caller cannot see is `404 NOT_FOUND`, identical to one that does not exist.

## 13. Checklist for a new endpoint

A reviewer rejects a module PR that cannot tick every line:

- [ ] Route defined once with `defineRoute`; the OpenAPI snapshot diff is in the PR (once section 9.3 is built).
- [ ] Project-scoped records are under `/v1/projects/{projectId}/...`; no tenant in the URL.
- [ ] `permission` declared; path ids resolve to `404` for missing and hidden; body ids to `422 REFERENCE_INVALID`.
- [ ] Strict request schemas; unknown keys are `400`.
- [ ] List: `limit` bound, keyset with `id` tiebreaker, sort and filter allow-lists, no masked fields as keys, no count unless computed by the visibility predicate.
- [ ] Create or command: `idempotency` declared (required for side effects); the key row commits in the same transaction.
- [ ] Update or delete of a versioned record: `If-Match` required, `ETag` returned, stale is `409 STALE_VERSION`.
- [ ] Every business-rule failure is a specific code with a status, an English and an Arabic title, and a test; no inline code strings.
- [ ] Slow or size-dependent work is a job with `202` and `Location` (section 8.2).
- [ ] Money is `...Minor` plus `currency`; rates are `...Bps`; instants are UTC `Z`; dates are Dubai `YYYY-MM-DD`; enums are lowercase snake_case.
- [ ] `Cache-Control` is `no-store` unless the route is S1 reference data declared `revalidate`.
- [ ] Contract test covers each declared status and each declared problem code.

## 14. Open questions for the leader

1. **Casing is settled** (ruling R1: camelCase on the wire, snake_case in the database). ADR-0015's `expected_version` is superseded by `If-Match` (R2).
2. **`STALE_VERSION` is 409** by ruling R2 and R3, which deviates from RFC 9110 §13.1.1 (section 5.3). Revisit only if a gateway or client library needs 412.
3. **Prefix handling: closed (leader ruling).** The API serves every route under `/api` itself through the Nest global prefix `api`, with no exclusions. The probes are `/api/health` and `/api/ready`, the OpenAPI document is `/api/openapi.json`, domain routes are `/api/v1/...` and auth is `/api/auth/*`. Every hop forwards the path unchanged, and a request without the prefix is a 404 (section 1.1).
4. **Fractional quantities** (section 7.4) as decimal strings with a unit code.
5. **Product defaults** in sections 2, 4, 8 (page size, key retention, rate limits, job retention) are starting values, all configurable.
6. **Cursor and rate-limit IETF drafts** are not RFCs; revisit when they are published.

## 15. Gaps: where the code differs

Each row is a difference on `main` at commit `448f37f` (which includes PR #78: the API core, the tenancy and project-structure modules, the policy service and the outbox). **No code was changed.** "Change" is what closes it. The code follow-ups belong to the leader. **Where this document and the code disagree, this document wins.**

### 15.1 Platform gaps

| # | Where | Today | Change needed |
| --- | --- | --- | --- |
| 1 | `packages/contracts/src/problem.ts:7-32` | `PROBLEM_CODES` has 14 codes (`BAD_REQUEST`, `VALIDATION_FAILED`, `REFERENCE_INVALID`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `STALE_VERSION`, `METHOD_NOT_ALLOWED`, `PAYLOAD_TOO_LARGE`, `URI_TOO_LONG`, `UNSUPPORTED_MEDIA_TYPE`, `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`), including `REFERENCE_INVALID` and `STALE_VERSION`. Missing: `PRECONDITION_REQUIRED`, `REQUEST_TIMEOUT`, `RATE_LIMITED`, the idempotency codes and every per-rule code of section 6.3 | Add them with statuses, in the same change as their first user, with a code-to-status table test |
| 2 | `packages/contracts/src/problem.ts:14-18` | The comment on `forbidden` says the policy service's denial "gets its own `POLICY_DENIED` code" | Reword: there is no `POLICY_DENIED`. A forbidden action on a visible object is `FORBIDDEN` |
| 3 | `packages/contracts/src/problem.ts:40-44` | A field error is `{ path, message }`, with no code | Add `code` (section 6.1) |
| 4 | `packages/contracts/src/problem.ts:51-60` | No `params` member and no registered extension members | Add optional `params` (scalar values only) and the registered `acr`, `maxAge` |
| 5 | `apps/api/src/platform/errors/request-validation.error.ts:19-27` | Field `message` is Zod's English text, echoed to the client, with no field code | Map each Zod issue to a field-error code and a catalogued, localised message |
| 6 | `apps/api/src/platform/http/map-exception.ts:23-38` | `TITLES` is English only | Move to a keyed EN and AR catalogue in `@pm/contracts` with a CI parity check. Select by `Accept-Language`, set `Content-Language` and `Vary` |
| 7 | `apps/api/src/platform/http/map-exception.ts:43-62` | `codeForStatus` has no 408, 409, 422, 428 or 429, and any other 4xx becomes `BAD_REQUEST` | Add the new codes. Prefer `DomainError` subclasses over status inference |
| 8 | `apps/api/src/platform/http/map-exception.ts:115-127` | Generic client details exist for 408 and 429, but no code maps to them | Resolved by gap 7 |
| 9 | `apps/api/src/platform/http/zod-validation.pipe.ts:11-22` | Validates only the value it is given. Strictness depends on each schema author | Convention and a test that every request schema is strict. Add query and param pipes fed from the route contract |
| 10 | `packages/contracts/src/routes.ts:19-27` | `RouteContract` has no `request` schemas, `problems`, `idempotency`, `concurrency`, `list`, `cache`, `limit` or `permission` | Extend the descriptor (section 9.1) |
| 11 | `packages/contracts/src/routes.ts:8-13` | `ResponseContract` has no response headers | Add `headers` (`ETag`, `Location`, `Retry-After`, `RateLimit`) |
| 12 | `packages/contracts/src/routes.ts:76` | `ALL_ROUTES` is a hand-kept array | Keep, and add a boot test that every registered Nest route has a contract and the reverse |
| 13 | `packages/contracts/src/openapi.ts:34-50` | An operation has `responses` only: no `parameters`, `requestBody`, `security` or response headers | Render the extended descriptor. Use `io: "input"` for requests |
| 14 | `packages/contracts/src/openapi.ts:53-67` | `components` has only `ProblemDetails`, and there are no `securitySchemes` or `servers` | Add a cookie scheme (`__Host-pm_sid`), a bearer scheme, the `/api` server and named reusable schemas |
| 15 | `packages/contracts/src/routes.ts:40-73` | The three routes (`/health`, `/ready`, `/openapi.json`) are declared relative to the `/api` server and no domain route under `/v1` exists yet in the contracts package | Closed for the prefix: the API serves everything under `/api` and the OpenAPI document declares `servers: [{ url: '/api' }]`. New domain routes use `/v1/...` in their contract |
| 16 | `apps/web/vite.config.ts:16-20` | Closed: the dev proxy no longer rewrites `/api` | None |
| 17 | `apps/web/src/api/client.ts:62` | Rejects any route with a path parameter. No query, body, `If-Match` or `Idempotency-Key` support | Add path, query and body support driven by `request`, an `ifMatch` option, one `Idempotency-Key` per logical operation reused on retry, and `X-PM-CSRF: 1` on non-safe methods |
| 18 | `apps/web/src/api/client.ts:93` | Sends `Accept` and `X-Request-Id` and a bearer token only. No `Accept-Language` | Send the active UI language. Under the BFF (ADR-0011) the browser sends no bearer token |
| 19 | `apps/web/src/api/client.ts:117-161` | Reads `ProblemDetails` without `params` or field codes | Follows from gaps 3 and 4. Expose `params` and field codes on `ApiError` |
| 20 | `apps/api/src/bootstrap/configure-http-app.ts:59-66` | Helmet is set. No code sets `Cache-Control` | Add an `onSend` hook that sets `Cache-Control: no-store` unless the route contract says `revalidate`, with a test |
| 21 | `apps/api/src/bootstrap/configure-http-app.ts:44-81` | No rate limiting, and no `RateLimit` or `Retry-After` on 429 | Add a rate-limit guard on Valkey with the classes of section 8.4 |
| 22 | `apps/api/src/platform/database/schema/projects.ts:16-38` | `projects` has no `row_version`, `updated_at`, `updated_by` or `created_by` (spec 01 §4.1), unlike the tenancy tables, which use `envelopeColumns()` | Add them through the same envelope, with the `row_version` name of gap 30 |
| 23 | `apps/api/src/platform/database/schema/` | No `idempotency_key` table | Add it with RLS, the primary key `(tenant_id, user_id, key)` (the tenant-scoped `users.id`, never the global identity), and the cleanup job of section 4.3 |
| 24 | `apps/api/src/platform/database/tenant-transaction.ts:29-43` | `withTenant` has no hook for the idempotency claim | Add `withTenantIdempotent`, or an interceptor that claims the key inside the same transaction under a bounded `lock_timeout` |
| 25 | `apps/api/src/` | No pagination, filter, sort, cursor or count helpers | Add a `platform/pagination` module (cursor sign and verify, keyset predicate builder with explicit `NULLS LAST`, allow-list parser) with property tests |
| 26 | `apps/api/src/` | No `Accept-Language` handling, no job module, no upload module | Add the language resolver, `jobs` (section 8.2) and the ADR-0007 upload endpoints (section 8.3), all under `/v1/projects/{projectId}/` |
| 27 | `apps/api/src/modules/health/health.controller.ts:26-31` | Not-ready returns the readiness body (a documented exception, section 6.7) | None |
| 28 | ADR-0015 D4 (PR #59) | `PUT /v1/me/notification-preferences` carries `expected_version` in the body | Use `If-Match` and the `ETag` (section 5.4) |
| 29 | ADR-0011 D10 and ADR-0015 | New codes are listed per ADR | Reconcile into section 6.3 when each merges, so the table stays the single catalogue. Each design (document control, tenant onboarding, signatures, progress, dashboards, forms, variations, blockers, chat, document generation) registers its own codes when it merges. ADR-0014's codes are added by PR #43 |

### 15.2 Contradictions found in the tenancy and project-structure code

Each row below is decided by a leader ruling. The ruling wins.

| # | Where | Today | Ruling and change needed |
| --- | --- | --- | --- |
| 30 | `apps/api/src/platform/database/schema/common.ts:16`, `packages/contracts/src/tenancy/index.ts:84` and `:119-131`, `apps/api/src/modules/tenancy/services/organisation.service.ts:67-86`, `apps/api/src/modules/tenancy/repositories/organisation.repository.ts:102-117`, `packages/contracts/src/problem.ts:23`, and the `*_version_positive` checks (`memberships.ts:55`, `organisations.ts:72`, `participants.ts:74`, `project-members.ts:55`, `users.ts:36`) | The column and the response field are `version`. The update body carries `expectedVersion`. The service and repository take `expectedVersion`. The `problem.ts` comment says "the caller's `version`" | **R2.** Rename the column to `row_version` with a forward migration (including the checks), return `rowVersion`, take the version from `If-Match`, rename the service argument to `expectedRowVersion`, remove `expectedVersion` from the body schema, return an `ETag` |
| 31 | `packages/contracts/src/problem.ts:22`, `apps/api/src/modules/tenancy/domain/tenancy.errors.ts:19-27`, `apps/api/src/modules/project-structure/project-structure.errors.ts:22-23` and `:32` | A generic `CONFLICT` (409) carries `DUPLICATE`, `ILLEGAL_TRANSITION`, `PARTICIPANT_NOT_ACTIVE`, `DUPLICATE_SIBLING_CODE`, `ROOT_EXISTS` and `HAS_CHILDREN` | **R3.** `CONFLICT` leaves the wire. Each rule gets its own top-level `422` code (`DUPLICATE_SIBLING_CODE`, `ROOT_EXISTS`, `HAS_CHILDREN`, and a code per duplicate, transition and inactive-participant rule). `409` stays for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS` only |
| 32 | `apps/api/src/modules/tenancy/domain/tenancy.errors.ts:4-14` and `:32-44`, `apps/api/src/modules/project-structure/project-structure.errors.ts:18-21` and `:24-31` | Rules are a `rule` string on the error, and `PARENT_CYCLE`, `NOT_IN_ORGANISATION`, `PARTY_TYPE_NOT_ALLOWED`, `INVITATION_INVALID`, `NESTING_NOT_ALLOWED`, `CYCLE` (to be named `PARENT_CYCLE`, as the tenancy rule is) and `DEPTH_EXCEEDED` reach the wire as `422 VALIDATION_FAILED` | **R3 and section 6.2.** `VALIDATION_FAILED` stays `400` with `errors[]` for schema, shape and size only. Each rule becomes its own top-level `422` code (`PARTY_TYPE_NOT_ALLOWED`, `PARENT_CYCLE`, `DEPTH_EXCEEDED`, `NOT_IN_ORGANISATION`, `INVITATION_INVALID`, `NESTING_NOT_ALLOWED`, `ROOT_EXISTS`) in `PROBLEM_CODES`, with EN and AR titles and tests. The module-local `rule` string goes away. The reasons `PROJECT_NOT_FOUND` and `NODE_NOT_FOUND` (`project-structure.errors.ts:15-16` and `:42-46`) stay internal: under R4 both reach the wire as `NOT_FOUND`, with a test that asserts it |
| 33 | `packages/contracts/src/tenancy/index.ts:138`, `:177`, `:198`, `:221`, `:252`, `:271` and `:49`, `packages/contracts/src/project-structure/schemas.ts:25-26` | Resource response schemas return `tenantId`. Timestamps accept any offset (`offset: true`) or any precision (`z.iso.datetime()`) | **Section 7.7 and 7.3.** Remove `tenantId` from every response schema. Serialise instants through one helper that emits UTC `Z` with exactly three fractional digits, and validate responses with it |
| 34 | `packages/contracts/src/problem.ts:14-18` | `POLICY_DENIED` is mentioned | Same as gap 2 |
