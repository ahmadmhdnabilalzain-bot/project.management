# API conventions

The single reference every API module follows. If a module needs to break a rule here, it records why in its PR and, when the exception is lasting, in an ADR. The quality bar is [ENGINEERING_STANDARDS.md](../ENGINEERING_STANDARDS.md) §4, §5 and §9. The stack is in [ADR-0004](../decisions/0004-technology-stack-modular-monolith.md) and tenancy in [ADR-0005](../decisions/0005-multi-tenancy-access-control-and-data-residency.md).

**Status of this document.** It describes the target contract. Section 15 ("Gaps") lists, with `file:line`, where the code on `main` differs and what change closes each gap. Nothing here changed code.

## 0. How to read this

- **MUST** and **SHOULD** carry the meaning defined at the top of [ENGINEERING_STANDARDS.md](../ENGINEERING_STANDARDS.md).
- "Leader ruling" marks a rule the tech lead fixed before this document. It is not open for module authors.
- "Proposed" marks a choice this document makes where no ruling, spec or ADR exists. The PR description lists each one so the leader can overturn it.
- **UNVERIFIED** marks a fact about an external specification that could not be checked against the primary text in this session.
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
| IETF `draft-ietf-httpapi-idempotency-key-header` | `Idempotency-Key` request header (section 4) | **Internet-Draft, not an RFC.** The header name and the idea are stable across revisions. The exact revision number and the draft's wording of the error statuses are **UNVERIFIED** here, so this document fixes the behaviour itself and cites the draft only as the origin |
| IETF `draft-ietf-httpapi-ratelimit-headers` | `RateLimit` and `RateLimit-Policy` fields (section 8.4) | **Internet-Draft, not an RFC.** Field syntax changed between revisions and the current one is **UNVERIFIED**. Clients must rely on `Retry-After`, which is normative |
| OpenAPI 3.1.0 | The published contract (section 9) | Specification |
| JSON Schema 2020-12 | The schema dialect of OpenAPI 3.1 | Specification |

## 1. Resources, URLs and versions

### 1.1 Public URL shape

- **Single origin.** The web app and the API share one origin in every environment (ADR-0011). The API lives under `/api`.
- **Version in the path.** Domain routes are `/api/v1/...` (Standards §9). Examples below drop the `/api` prefix and write `/v1/...`.
- **Unversioned surfaces.** Operations probes (`/health`, `/ready`, `/openapi.json`) and the browser-only session endpoints (`/api/auth/*`, ADR-0011) are outside `/v1`. They are not part of the public data contract and may change with their own release notes. Probes keep their own bodies (section 6.7).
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
| Operation that spans no resource | `POST` to a noun that names the job | `POST /v1/projects/{projectId}/report-exports` |

Rules:

1. **Project-scoped records are addressed only through the project path.** `/v1/projects/{projectId}/rfis/{rfiId}` is the one URL for an RFI. A record whose project differs from `{projectId}` is a miss: `404 NOT_FOUND`, the same as a record that does not exist. This gives the policy service its project context from the URL. **Every project-owned resource sits under `/v1/projects/{projectId}`, with no exceptions** (leader ruling). Workflow decisions, for example, are `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions`, not a top-level `/v1/workflow/...` route.
2. **Tenant-level resources** (organisations, users, templates, jobs) sit directly under `/v1`.
3. **"Me" resources** (`/v1/me/...`) are the caller's own data.
4. **Verbs only for commands.** A command is a `POST` whose result is a state change that is not a field edit (`submit`, `approve`, `acknowledge`). Plain edits are `PATCH`. Do not invent `/getRfi` or `/updateRfi`.
5. **Methods.** `GET` and `HEAD` never change state. `POST` creates or runs a command. `PATCH` is partial update (section 5.1). `PUT` replaces a singleton that has no identity of its own (for example `PUT /v1/me/notification-preferences`). `DELETE` removes or archives.
6. **Idempotent by method.** `GET`, `PUT` and `DELETE` are idempotent by RFC 9110 §9.2.2 and are safe to retry. `POST` and `PATCH` are not, so section 4 and section 5 apply.
7. **Soft delete.** `DELETE` of a record under retention archives it (spec 01 R-50) and returns `204`. A second `DELETE` returns `404 NOT_FOUND`: an archived record is hidden, and clients treat that `404` as success for a retried delete.

### 1.3 Versioning policy

- **Additive changes stay in `/v1`:** a new endpoint, a new optional request field, a new response field, a new optional query parameter, a new problem code, and a new value of a response enum. Clients **MUST** ignore unknown response fields and **MUST** tolerate unknown values of a response enum (section 7.5).
- **Breaking changes need `/v2`:** removing or renaming a field, endpoint or enum value, making an optional request field required, narrowing an accepted range, changing a status or a code for an existing condition, or changing a field's meaning or unit.
- **Both versions run side by side.** A deprecated endpoint answers with `Deprecation` (RFC 9745) and, once a removal date is fixed, `Sunset` (RFC 8594), and links to its replacement with `Link: <...>; rel="successor-version"` (RFC 5829). The minimum notice before removal is 6 months (product default (configurable), spec 01 U-13). Mobile apps in the field make this window a real requirement.
- **A changelog** entry accompanies every contract change (spec 01 U-13). The generated OpenAPI snapshot diff (section 9.3) is the evidence.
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
| Null sort keys | `NULLS LAST` for ascending and for descending, fixed for every resource, so the order does not depend on direction |
| Response | An envelope: `{ "data": [...], "page": { "limit": 50, "nextCursor": "..." \| null } }` |
| `Link` | The next page is also given as `Link: <...?cursor=...>; rel="next"` (RFC 8288), omitted on the last page. Backward paging is not supported. A client that needs to go back keeps its own stack of cursors |
| Empty last page | A page may be empty only when `nextCursor` is `null` |
| Stability | A row inserted or changed during paging may appear or be skipped, but no row that exists for the whole traversal is repeated or skipped. This is the keyset guarantee and the reason for the total order |

### 2.2 The cursor

The cursor is **opaque to clients and signed by the server**:

- **Content.** `base64url(JSON)` of: format version `v`, the sort specification, the last row's sort-key values and `id`, a hash of the active filters, the tenant id, an expiry, and a key id. A server-side HMAC-SHA-256 over that payload follows it.
- **Why signed.** A client cannot forge a position, change the sort or filters mid-traversal, or feed type-confused values into the keyset comparison. It also binds the cursor to the tenant and to the filter set, so a cursor from one list is refused on another.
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

Retrying a `POST` after a timeout, a dropped connection or an offline replay must not create a second record or run a command twice. **Leader addendum:** this covers chat sends and the mobile offline queue as well as form submissions.

### 4.1 The header

`Idempotency-Key: "<value>"`. The value is a Structured Field String (RFC 9651), so it is quoted. Clients send a fresh UUIDv4 per logical operation and reuse it for every retry of that operation. Constraints: 8 to 64 characters from `[A-Za-z0-9._~-]`, else `400 IDEMPOTENCY_KEY_INVALID`.

### 4.2 Where it applies

- **Required** on every `POST` that creates a record or runs a command with a side effect. The route contract declares `idempotency: 'required'`. A missing key is `400 IDEMPOTENCY_KEY_REQUIRED`. Routes the contract marks `required` include creates, commands (`submit`, `approve`), bulk actions, job starts, upload starts, chat sends.
- **Optional** on `POST` routes that are naturally idempotent (a lookup done with `POST` for a large query body).
- **Not used** on `GET`, `HEAD`, `PUT` and `DELETE`: idempotent by method. `PATCH` is protected by `If-Match` (section 5), which also stops a double application.
- **A key sent to a route that does not declare idempotency is ignored** and never stored. The route contract is the authority, so the server does not guess.

### 4.3 Storage and scope

- **Table `idempotency_key`**, tenant-owned with RLS like every table (ADR-0005). Primary key `(tenant_id, principal_id, key)`.
- **Scope is the tenant and the authenticated principal.** Two users, or one user in two tenants, may use the same key text without colliding, and one user can never replay or learn about another's key.
- **Columns.** `request_fingerprint` (SHA-256 of the method, the route template, the path parameters and the canonicalised body), `state` (`in_progress` or `completed`), `response_status`, `response_headers` (an allow-list: `Location`, `ETag`, `Content-Type`), `response_body` (up to 64 KiB, product default (configurable)), `created_at`, `expires_at`.
- **Same transaction as the write.** The key row is inserted by `INSERT ... ON CONFLICT DO NOTHING` as the first statement of the request's tenant transaction, and the completed response is written in that same transaction. So the key row and the business change commit or roll back together. There is no "the work happened but the key was lost" case, and no stored result for a failed attempt.
- **What is stored.** Only responses of committed work: `2xx` and the deterministic `4xx` the handler raised after the key was claimed (for example a `409` or `422` rule failure). Never `5xx`, and never failures that happen before the key is claimed (`400`, `401`, `403`, `404`, `412`, `428`): the retry re-evaluates them with current state.
- **Retention.** 7 days (product default (configurable)), long enough for a field crew's offline queue to flush after a weekend. A cleanup job deletes expired rows. Responses are S-class data held in the tenant's own database and are covered by the tenant's retention and erasure rules (ADR-0005).

### 4.4 Behaviour

| Case | Response |
| --- | --- |
| First use of a key | Run the request. Return the normal response |
| Same key, same fingerprint, work completed | **Replay**: the stored status, body and allow-listed headers, plus `Idempotent-Replayed: true`. `X-Request-Id` is the new request's id |
| Same key, same fingerprint, first request still running | `409` `IDEMPOTENCY_IN_PROGRESS` with `Retry-After: 2`. The client retries |
| Same key, different method, route, path parameters or body | `422` `IDEMPOTENCY_KEY_REUSED`. The body is not executed |
| Key expired | Treated as new. Clients that can replay older than 7 days use a client-generated id (section 4.5) |
| The first attempt rolled back (crash, deadlock, `5xx`) | No row exists, so the retry is a first use |

A replay re-checks **nothing**: the stored result is returned as it was. The caller's identity and tenant are part of the key's scope, so it cannot be replayed by anyone else. After a replay of a `201`, the `Location` still points to the created record, even if it has since been archived.

### 4.5 Chat sends and offline queues

- A chat message or an offline-created record carries a **client-generated id** in the body (`clientId`, a UUID) as well as the header. A unique constraint `(tenant_id, client_id)` on the target table makes the create idempotent for ever, beyond the 7-day key window, and gives the mobile sync engine a stable local identity.
- **Why `(tenant_id, client_id)` and not `client_id` alone.** A global unique index would let tenant A discover that tenant B holds an id by getting a unique-violation. The composite keeps ids tenant-private (ADR-0005; hidden is indistinguishable from missing).
- A create that repeats a `clientId` with an **identical** body returns the existing record (`200` with the same representation, `Idempotent-Replayed: true`). With a **different** body it is `409 ALREADY_EXISTS`.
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
- **Missing `If-Match`** stays `428 PRECONDITION_REQUIRED` (RFC 6585), because that is a client bug and not a conflict.
- The problem body carries `params.currentRowVersion`, so the client can detect a no-op race without another request. The caller already passed the visibility and permission checks (section 6.5), so this reveals nothing they could not read.

### 5.4 Body-carried versions

A single-record write **uses `If-Match`, not a body field**. ADR-0015 shows `expected_version` in a body for `PUT /v1/me/notification-preferences`; that should become `If-Match` with the singleton's `ETag` (listed in the Gaps). The one place a version travels in a body is a **bulk item** (section 8.1), where there is no per-item header; the item carries `ifMatch` (the quoted ETag) and its result reports `409 STALE_VERSION` for that item.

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
| `instance` | string | The request path without the query string |
| `code` | string | The stable `SCREAMING_SNAKE_CASE` code of section 6.3. **The only member clients branch on** |
| `requestId` | string | Equals the `X-Request-Id` response header (Standards §5) |
| `errors` | array | Present only for `VALIDATION_FAILED`: `{ path, code, message }` per failing field |
| `params` | object | Optional. Machine-readable, rule-specific values, for example `{ "currentRowVersion": 8 }` or `{ "openCount": 3 }`. Values are strings, numbers or booleans; keys are camelCase; **no free text, no hidden ids, no personal data**. Never localised |
| Registered extensions | | `acr` and `maxAge` on `STEP_UP_REQUIRED` (ADR-0011). A new extension member is added to `problemDetailsSchema` first |

Field errors: `path` is the dot-separated path in the request (`items.3.quantity`, `""` for the whole body, `cursor` or `filter[status]` for query parts). `code` is a stable field-level code (`REQUIRED`, `TOO_SMALL`, `TOO_BIG`, `INVALID_FORMAT`, `INVALID_ENUM_VALUE`, `UNKNOWN_KEY`, `INVALID_TYPE`, `CURSOR_INVALID`), mapped from the Zod issue code so clients can localise and highlight without parsing `message`. `message` is localised and safe.

### 6.2 Business-rule failures: one specific code per rule

**Question from the leader's addendum:** one generic 422 code with a `rule` field, or a specific code per rule? **Decision: a specific code per rule.**

- The catalogue is the contract. Standards §5 asks for "a stable error-code catalog" where "the same condition always yields the same code". A generic code plus a free `rule` string moves the catalogue into strings nobody lints.
- Clients, tests and the OpenAPI document branch and list by `code`. A route declares the codes it can return, so the contract test fails when a rule emits an undeclared code.
- It matches the accepted `MANDATORY_CLASS_LOCKED` (ADR-0015) and the leader's `PARTY_TYPE_NOT_ALLOWED`.

**The pattern, for every module:**

1. A rule that rejects an otherwise well-formed request, because of business logic that does **not** depend on a concurrent change, is **`422`** with its own code. Examples: `PARTY_TYPE_NOT_ALLOWED`, `MANDATORY_CLASS_LOCKED`, and the document-control resubmission gate `RESUBMISSION_ACTIONS_OPEN` (a revision cannot be submitted while comment actions are open, with `params.openCount`).
2. A rule that fails because of the **current state of the target** is **`409`** with its own code: `HAS_CHILDREN`, `ALREADY_EXISTS`, `INVALID_STATE_TRANSITION` (the command is not allowed from the record's current state, with `params.currentState` and `params.command`).
3. A reference in the **body** to a record that is missing or hidden is **`422 REFERENCE_INVALID`** (leader ruling; a *query-string* id that scopes a read is a `404`, section 6.5), with the field error naming the path. Hidden and missing are indistinguishable (section 6.5).
4. The code name is a noun phrase for the violated rule, not for the HTTP status. Codes are added to `PROBLEM_CODES` in the same change as the module, with a status, an English and an Arabic title, and a test (ADR-0011 D10 sets the same rule). **A code is never reused for a different condition and never inlined as a string.**
5. **There is no generic `BUSINESS_RULE_VIOLATION` code with a `rule` member** (leader ruling). Each rule has its own top-level `code`, defined in `@pm/contracts`: `MANDATORY_CLASS_LOCKED`, `RESUBMISSION_ACTIONS_OPEN`, `PRICING_NOT_AVAILABLE`, `PARTY_TYPE_NOT_ALLOWED`. `params` carries values, never the rule's identity.
6. Business-rule codes are **module-owned** but listed in section 6.3, so a clash is found at review.

### 6.3 The code table

"Main" means present in `PROBLEM_CODES` on `main`. "ADR-0011" and "ADR-0015" are accepted or proposed there and not yet on `main`. "Proposed" is added by this document and the owning PR adds it.

| Code | Status | Meaning | Source |
| --- | --- | --- | --- |
| `BAD_REQUEST` | 400 | Request could not be understood and no specific code fits. Avoid in new code | Main |
| `VALIDATION_FAILED` | 400 | Schema, shape, size, unknown key or query-parameter failure. Carries `errors[]` | Main |
| `IDEMPOTENCY_KEY_REQUIRED` | 400 | A required `Idempotency-Key` is missing | Proposed |
| `IDEMPOTENCY_KEY_INVALID` | 400 | The key is malformed | Proposed |
| `TENANT_CONTEXT_MISMATCH` | 400 | A tenant asserted in the request differs from the session's | ADR-0011 |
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
| `IDEMPOTENCY_IN_PROGRESS` | 409 | The first request with this key is still running | Proposed |
| `ALREADY_EXISTS` | 409 | A uniqueness rule within the caller's own scope is violated (a repeated `clientId` with a different body, a duplicate code) | Proposed |
| `HAS_CHILDREN` | 409 | The record has children and cannot be archived (spec 01 R-50) | Spec 01 |
| `INVALID_STATE_TRANSITION` | 409 | The command is not allowed from the record's current state | Proposed |
| `UPLOAD_INCOMPLETE` | 409 | `complete` was called but the object is not in storage | Proposed (ADR-0007 module) |
| `STALE_VERSION` | 409 | `If-Match` does not match the current `rowVersion` (section 5.3) | Spec 01 R-5 |
| `PAYLOAD_TOO_LARGE` | 413 | Body over the limit | Main |
| `URI_TOO_LONG` | 414 | | Main |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | | Main |
| `REFERENCE_INVALID` | 422 | A body reference is missing or hidden | Spec 01 R-46 |
| `IDEMPOTENCY_KEY_REUSED` | 422 | The key was used with a different request | Proposed |
| `MANDATORY_CLASS_LOCKED` | 422 | A request tries to disable a locked notification channel | ADR-0015, accepted |
| `RESUBMISSION_ACTIONS_OPEN` | 422 | A revision cannot be submitted while comment actions are open. `params.openCount` | Proposed (spec 02 gate) |
| `PRICING_NOT_AVAILABLE` | 422 | Pricing is not available for the requested item or context | Leader's example; owned by the commercial module |
| `PARTY_TYPE_NOT_ALLOWED` | 422 | The organisation's party type may not take this role or action | Leader's example; owned by the tenancy module |
| `UPLOAD_CONTENT_MISMATCH` | 422 | Stored object size, hash or sniffed type differs from what was declared | Proposed (ADR-0007 module) |
| `PRECONDITION_REQUIRED` | 428 | `If-Match` missing on a versioned write | Proposed |
| `RATE_LIMITED` | 429 | Too many requests. `Retry-After` is set | ADR-0011 |
| `INTERNAL_ERROR` | 500 | Unexpected failure. Generic detail, quote `requestId` | Main |
| `SERVICE_UNAVAILABLE` | 503 | A dependency is down | Main |
| `SESSION_STORE_UNAVAILABLE`, `SESSION_KEY_UNAVAILABLE`, `IDENTITY_PROVIDER_UNAVAILABLE`, `LOGIN_BUSY` | 503 | Session infrastructure failures | ADR-0011 |

Further module codes follow the pattern of section 6.2. The login redirect vocabulary of ADR-0011 D1 (`LOGIN_FAILED_CODES`) is **not** Problem Details and is not in this table.

### 6.4 What a client must do per status

| Status | Client action |
| --- | --- |
| 400 | Fix the request. Do not retry unchanged |
| 401 | Re-authenticate (`SESSION_EXPIRED`) or step up (`STEP_UP_REQUIRED`), then retry |
| 403 | Show "not permitted". Do not retry |
| 404 | The thing is not there for this caller. Do not retry |
| 409 | The action is not possible now. `STALE_VERSION`: refetch, merge, retry with the new `ETag`. `IDEMPOTENCY_IN_PROGRESS`: retry after `Retry-After`. Others: refresh state |
| 422 | Fix the input or the reference |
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
7. **Body shape:** `400 VALIDATION_FAILED`.
8. **Idempotency claim:** `400`, `409 IDEMPOTENCY_IN_PROGRESS`, `422 IDEMPOTENCY_KEY_REUSED`, or a replay.
9. **Preconditions:** `428`, then `409 STALE_VERSION`.
10. **References in the body:** `422 REFERENCE_INVALID`.
11. **Rules and state:** `422` and `409` rule codes.

Why 403 before `STALE_VERSION`: a caller who may not act must not learn the current version. Why 404 for hidden objects before anything else: it is the only check that must not depend on the caller's permissions.

A **body** reference that is hidden is `422 REFERENCE_INVALID`, never `404` and never `403`, so a write cannot be used to probe for ids. The same applies to a list of ids in a bulk action: one bad id fails the whole request with no hint about which are visible beyond the path of the first (ADR-0015 for acknowledge).

### 6.6 No internal detail

- `detail` and `errors[].message` come from a fixed catalogue keyed by `code`, never from a thrown error's `message`. Framework errors map to fixed wording (as `FASTIFY_CLIENT_FAILURES` does today).
- Stack traces, SQL, constraint names, table names, file paths, library versions and other tenants' data are never in a response. They are in the log with the `requestId` and the `cause` chain (Standards §4, §5).
- A database unique-violation is translated by the repository into `ALREADY_EXISTS` or a rule code, never surfaced raw.

### 6.7 Exceptions

Operational probes return their own small bodies: `/health` and `/ready` return `{ "status": ... }`, and a not-ready `/ready` is `503` with the readiness body, not a problem. Everything else is Problem Details.

## 7. Data conventions

### 7.1 Naming and casing (proposed)

JSON member names and query parameter names are **camelCase** (`createdAt`, `rowVersion`). The existing wire contract already uses camelCase (`requestId`), and TypeScript clients need no renaming. Database columns stay `snake_case` and the repository maps them. Specs write the stored names (`row_version`, `amount_minor`); the wire name is the camelCase of it (`rowVersion`, `amountMinor`). **This is a proposal**: ADR-0015 writes `expected_version` and the leader should confirm camelCase before a second module ships.

### 7.2 Ids

- **Format.** A UUID in lowercase canonical text (`018f3a9e-...`), generated by the server (`gen_random_uuid()`, UUIDv4). Parsed with `z.uuid()`. A malformed id in a path is `400 VALIDATION_FAILED`.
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
- **Server-owned fields** (`id`, `tenantId`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy`, `rowVersion`) are never accepted in a request, and `tenantId` is **not returned** unless a platform resource needs it (the client never needs its own tenant id to call the API).

## 8. Bulk operations, long-running work, files and rate limits

### 8.1 Bulk operations

Bulk exists only where a spec allows it (spec 01 §5.2 allows acknowledge and delegate). It is a **collection-level command** with an array in the body.

- `POST /v1/<collection>/<action>` with `{ "items": [ ... ] }`. At most **100** items (product default (configurable)); more is `400 VALIDATION_FAILED`. `Idempotency-Key` is required.
- **Atomic by default.** All items succeed or none are applied, in one transaction. Any failure returns one problem (`422 REFERENCE_INVALID` for a bad reference, with `errors[].path = "items.3.id"`, for example). A caller must not be able to tell hidden ids from missing ones, so the problem names the first failing path only and not the set.
- **Partial mode** is opt-in per route (`bulk: 'partial'` in the contract), used only where partial success is the point (an import row set). It returns `200` with `{ "results": [ { "index": 0, "status": 201, "resource": {...} }, { "index": 1, "status": 422, "problem": {...} } ] }`. Each `problem` is a full Problem Details object. `207 Multi-Status` is **not** used (it is a WebDAV status with XML expectations).
- A bulk item that edits a versioned record carries `ifMatch` (section 5.4).
- **Larger or slower than the bound** is not a bulk call: it is a job (section 8.2).

### 8.2 Long-running work: one async pattern

**Leader addendum:** large uploads and long operations (drawing sets, AI hints) follow one pattern. **A request that cannot finish within the API budget starts a job and returns `202`.** The budget is the p95 target of 300 ms (Standards §11); anything that can exceed about 2 seconds, or whose duration depends on input size, is a job. Imports, exports, report generation, drawing-set processing, AI hint generation and bulk work over the cap all use it.

**1. Start.** `POST` the operation (with `Idempotency-Key`). The handler validates, checks permissions, **enqueues** the work (BullMQ, ADR-0004, through the outbox so the enqueue commits with the request's data) and returns:

```http
HTTP/1.1 202 Accepted
Location: /api/v1/jobs/018f3a9e-6c0e-7b1d-9a52-3f1d0c2b7a10
Retry-After: 2
Content-Type: application/json
X-Request-Id: ...

{ "id": "018f3a9e-6c0e-7b1d-9a52-3f1d0c2b7a10", "kind": "drawing_set_process", "status": "queued", ... }
```

**2. Poll.** `GET /v1/jobs/{jobId}` returns the job resource. The job's own failure is **data**, so a failed job is still `200`:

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

**3. Cancel.** `POST /v1/jobs/{jobId}/cancel` returns `202` and is idempotent. A job already terminal returns `409 INVALID_STATE_TRANSITION`.

Rules:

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
3. **Complete.** `POST /v1/uploads/{uploadId}/complete` (idempotent). The server checks the object exists (`409 UPLOAD_INCOMPLETE` if not), that size and hash match (`422 UPLOAD_CONTENT_MISMATCH`) and sniffs the content type (never trusting the extension, ADR-0007), then creates the document version. Scanning, preview and extraction run as jobs; the response is `201` with the document in `processingStatus: "pending"`, or `202` with a job when the work is large (section 8.2).
4. **Download.** `GET /v1/projects/{projectId}/documents/{documentId}/versions/{n}/content` is authorised by the policy service and answers **`303 See Other`** with `Location:` a presigned `GET` URL valid for 5 minutes (product default (configurable)) and `Cache-Control: no-store`. The `Authorization` header is not forwarded to a different origin by browsers, which is what is wanted.
5. **Never** a public bucket URL, never a long-lived URL stored in a record, and never an anonymous drawing view (L-033).

### 8.4 Rate-limit headers

- **Keys.** Per authenticated principal within the tenant, and per client IP for unauthenticated routes. State is in Valkey (ADR-0004). Limit classes are declared per route: `read`, `write`, `expensive` (exports, AI, search with `q`) and `auth` (ADR-0011).
- **Product defaults (configurable, proposed):** `read` 300 per minute, `write` 120 per minute, `expensive` 10 per minute per principal.
- **On every limited response:** `RateLimit-Policy: "read";q=300;w=60` and `RateLimit: "read";r=212;t=41` (the IETF draft; **UNVERIFIED** revision, section 0.1).
- **On `429`:** `Retry-After: <seconds>` (RFC 9110 §10.2.3, normative) and Problem Details `RATE_LIMITED`. Clients and the web client back off on `Retry-After`.
- **Limits never reveal other users' usage.** The numbers are the caller's own.
- Per-tenant API keys with their own quotas are an R-later feature (spec 01 U-13) and use the same fields.

## 9. OpenAPI

### 9.1 Single source

**The Zod contracts in `@pm/contracts` are the source of truth.** A route is one `RouteContract` (`defineRoute`), registered on the server from the descriptor and rendered into OpenAPI 3.1 from the same descriptor, so the live route, the validation and the document cannot drift. `GET /openapi.json` serves it, and `/docs` serves Swagger UI outside production.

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
- **Mobile and integrations** send `Authorization: Bearer` and are not subject to the CSRF check.
- **If a cross-origin client is ever needed** (a partner portal), it is a new decision with its own origin allow-list per route class, never a wildcard, and never for cookie-authenticated routes.

## 11. Request correlation and observability

- The client sends `X-Request-Id` (1 to 128 characters of `[A-Za-z0-9._-]`); otherwise the server generates one. It is echoed on every response, logged on every line and in every problem body (`requestId`).
- Every error is logged once at the boundary with `code`, `status`, `requestId`, the tenant id and the cause chain. 4xx are `warn`, 5xx are `error` (the existing filter behaviour).
- RED metrics (rate, errors, duration) are labelled by `operationId`, status class and `code` for 4xx and 5xx, never by path with ids.
- Log lines contain identifiers, never payloads, tokens or personal data (Standards §5).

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
  problems: ['VALIDATION_FAILED', 'FORBIDDEN', 'IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_IN_PROGRESS', 'IDEMPOTENCY_KEY_REUSED', 'ALREADY_EXISTS'],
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

The same key with `{ "name": "Other" }` is `422 IDEMPOTENCY_KEY_REUSED`. A second request while the first is in flight is `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After: 2`.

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

- [ ] Route defined once with `defineRoute`; the OpenAPI snapshot diff is in the PR.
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

1. **Casing.** camelCase on the wire (section 7.1) versus the `snake_case` that ADR-0015 writes. Proposed: camelCase.
2. **`STALE_VERSION` is 409** by ruling, which deviates from RFC 9110 §13.1.1 (section 5.3). No spec change is needed. Revisit only if a gateway or client library needs 412.
3. **Prefix handling.** ADR-0011 says an ALB routes `/api/*` to the API (no rewrite), while the Vite dev proxy strips `/api` (`apps/web/vite.config.ts:16-20`). Section 1.1 assumes the API serves paths as the public sees them (`/api/v1/...`, with `/health` and `/ready` at the root for probes). That needs ADR-0011 or ADR-0012 to confirm and the dev proxy to stop rewriting.
4. **Fractional quantities** (section 7.4) as decimal strings with a unit code.
5. **Product defaults** in sections 2, 4, 8 (page size, key retention, rate limits, job retention) are starting values, all configurable.
6. **Cursor and rate-limit IETF drafts** are not RFCs; revisit when they are published.

## 15. Gaps: where the code differs

Each row is a difference on `main` at the time of writing. **No code was changed.** "Change" is what closes it, and the order is the suggested implementation order.

| # | Where | Today | Change needed |
| --- | --- | --- | --- |
| 1 | `packages/contracts/src/problem.ts:7-25` | 11 codes only. `REFERENCE_INVALID`, `STALE_VERSION`, `PRECONDITION_REQUIRED`, `ALREADY_EXISTS`, `HAS_CHILDREN`, `INVALID_STATE_TRANSITION`, `REQUEST_TIMEOUT`, the idempotency codes, `RATE_LIMITED` and the codes of section 6.3 are missing | Add them with statuses, in the same change as their first user. Add a code-to-status table test |
| 2 | `packages/contracts/src/problem.ts:12-17` | The comment on `forbidden` says the policy service's denial "gets its own `POLICY_DENIED` code" | Reword: there is no `POLICY_DENIED`; a forbidden action on a visible object is `FORBIDDEN` |
| 3 | `packages/contracts/src/problem.ts:34-38` | A field error is `{ path, message }`, with no code | Add `code` (section 6.1) |
| 4 | `packages/contracts/src/problem.ts:45-54` | No `params` member; extension members are not registered | Add optional `params` (scalar values only) and the registered `acr`, `maxAge` |
| 5 | `apps/api/src/platform/errors/request-validation.error.ts:19-27` | Field `message` is Zod's English text, echoed to the client, and no field code | Map each Zod issue to a field-error code and a catalogued, localised message |
| 6 | `apps/api/src/platform/http/map-exception.ts:23-35` | `TITLES` is English only | Move to a keyed EN and AR catalogue in `@pm/contracts`, with a CI parity check; select by `Accept-Language`; set `Content-Language` and `Vary` |
| 7 | `apps/api/src/platform/http/map-exception.ts:40-61` | `codeForStatus` has no 408, 409, 422, 428 or 429; any other 4xx becomes `BAD_REQUEST` | Add the new codes. Prefer `DomainError` subclasses over status inference |
| 8 | `apps/api/src/platform/http/map-exception.ts:112-124` | Generic client details exist for 429 and 408 but no code maps to them | Resolved by gap 7 |
| 9 | `apps/api/src/platform/http/zod-validation.pipe.ts:11-22` | Validates only the value it is given; strictness depends on each schema author | Add `strictObject` conventions and a lint or test that every request schema is strict; add `QueryPipe` and `ParamPipe` helpers fed from the route contract |
| 10 | `packages/contracts/src/routes.ts:19-27` | `RouteContract` has no `request` schemas, `problems`, `idempotency`, `concurrency`, `list`, `cache`, `limit` or `permission` | Extend the descriptor (section 9.1) |
| 11 | `packages/contracts/src/routes.ts:8-13` | `ResponseContract` has no response headers | Add `headers` (`ETag`, `Location`, `Retry-After`, `RateLimit`) |
| 12 | `packages/contracts/src/routes.ts:76` | `ALL_ROUTES` is a hand-kept array | Keep, but add a boot test that every registered Nest route has a contract and the reverse |
| 13 | `packages/contracts/src/openapi.ts:34-50` | An operation has `responses` only: no `parameters`, `requestBody`, `security` or response headers | Render the extended descriptor. Use `io: "input"` for requests |
| 14 | `packages/contracts/src/openapi.ts:53-67` | `components` has only `ProblemDetails`; no `securitySchemes`, no `servers` | Add a cookie scheme (`__Host-pm_sid`), a bearer scheme, the `/api` server, and reusable named schemas |
| 15 | `packages/contracts/src/routes.ts:40-73` | Paths have no version segment and no `/api` prefix | Probes stay unversioned. Domain routes use `/v1/...`; settle the prefix mechanism (question 3) |
| 16 | `apps/web/vite.config.ts:16-20` | The dev proxy strips `/api` | Stop rewriting once the API serves the `/api` prefix (question 3) |
| 17 | `apps/web/src/api/client.ts:62-68` | Rejects any route with a path parameter. No query, body, `If-Match` or `Idempotency-Key` support | Add path, query and body support driven by `request`, an `ifMatch` option, an automatic `Idempotency-Key` per logical operation reused on retry, and `X-PM-CSRF: 1` on non-safe methods |
| 18 | `apps/web/src/api/client.ts:93-94` | Sends `Accept` and `X-Request-Id` and a bearer token only. No `Accept-Language` | Send the active UI language. Under the BFF (ADR-0011) the bearer token goes away for the browser |
| 19 | `apps/web/src/api/client.ts:117-161` | Reads `ProblemDetails` without `params` or field codes | Follows from gaps 3 and 4; expose `params` and field codes on `ApiError` |
| 20 | `apps/api/src/bootstrap/configure-http-app.ts:59-66` | Helmet is set; no code sets `Cache-Control` | Add an `onSend` hook that sets `Cache-Control: no-store` unless the route contract says `revalidate`; add a test |
| 21 | `apps/api/src/bootstrap/configure-http-app.ts:44-81` | No rate limiting and no `RateLimit` or `Retry-After` on 429 | Add a rate-limit guard on Valkey with the classes of section 8.4 |
| 22 | `apps/api/src/platform/database/schema/projects.ts:7-26` | `projects` has no `row_version`, `updated_at`, `updated_by` or `created_by` (spec 01 §4.1) | Add them with a trigger that increments `row_version` by 1 on update, in a forward-only migration |
| 23 | `apps/api/src/platform/database/schema/` | No `idempotency_key` table | Add it with RLS, the primary key and the cleanup job of section 4.3 |
| 24 | `apps/api/src/platform/database/tenant-transaction.ts:29-43` | `withTenant` has no hook for the idempotency claim | Add `withTenantIdempotent`, or an interceptor that claims the key inside the same transaction |
| 25 | `apps/api/src/` | No pagination, filter, sort, cursor or count helpers | Add a `platform/pagination` module (cursor sign and verify, keyset predicate builder, allow-list parser) with property tests |
| 26 | `apps/api/src/` | No `Accept-Language` handling, no job module, no upload module | Add the language resolver, `jobs` (section 8.2) and the ADR-0007 upload endpoints (section 8.3) |
| 27 | `apps/api/src/modules/health/health.controller.ts:22-27` | Not-ready returns the readiness body (a documented exception, section 6.7) | None. Kept as is |
| 28 | ADR-0015 D4 (PR #59) | `PUT /v1/me/notification-preferences` carries `expected_version` in the body | Use `If-Match` and the `ETag` (section 5.4) |
| 29 | ADR-0011 D10 and ADR-0015 | New codes are listed per ADR | Reconcile into section 6.3 when each merges, so the table stays the single catalogue |

Where this document and the code disagree, the code on `main` is the current behaviour and this document is the target. A PR that closes a gap updates the "Gaps" row it closes in the same change.
