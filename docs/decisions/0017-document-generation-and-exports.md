# 0017. Document generation and exports

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session

## Context

The platform must produce files, not only screens. R1 needs transmittal sheets (spec 02), weekly meeting minutes (L-024, spec 03), standard reports and dashboard exports (U-10, spec 01 §9), the live progress report in government formats (U-16, L-025), and the audit report. R2 to R4 add interim payment certificates (IPCs), tax invoices and payroll documents (specs 05, 06, 07). Those later documents are formal records that people sign, file and dispute over.

Requirements that shape the design:

- **Bilingual.** Every output is English, Arabic or mixed, with correct right-to-left (RTL) layout and shaping. Digits may be Latin or Arabic-Indic by setting. Fonts must be embeddable and redistributable.
- **Safe.** Template content and user data are untrusted input to a browser engine. Threat T-20 (SSRF and local file reads through the converters) and T-30 (exports bypassing masking) in `docs/security/threat-model.md` apply, together with tests ST-10, ST-19 and ST-05. Spec 01 §9 says report generation is a background job with status and a download link, and large exports are not built in the request.
- **Evidential.** Controlled records must be archivable, tamper-evident and reproducible enough for a dispute (U-14, threat T-38).
- **Portable.** The demo runs on Render and Neon, and each client's production is portable (L-031, ADR-0012). The renderer must run as an ordinary container, with no vendor service and no outbound dependency.
- **Tenant-safe.** RLS on every tenant table. The audit log stores identifiers and hashes only. Money is integer minor units. Calendar dates are Asia/Dubai.

ADR-0004 already names Gotenberg for "bilingual PDF generation and Office conversion" and the dev stack already runs it (`infra/docker/docker-compose.yml`, pinned to 9.12.0 by digest). That line chose a component, not a design. It left open how templates are built, how the renderer is isolated, how PDFs are archived and hashed, how spreadsheets are exported safely, and how jobs run. Without this ADR, each module would invent its own renderer calls and the first Arabic bug would be fixed six times.

Related: ADR-0005 (access control and sensitivity classes), ADR-0006 (rule packs select regulated formats), ADR-0007 (attachments pipeline stores the output), ADR-0012 (portable hosting), ADR-0013 (event outbox).

## Decision

One `documents` sub-feature, **document generation**, produces every PDF, XLSX and CSV the platform emits. Modules never call a renderer, a PDF tool or a spreadsheet library themselves. They ask for a **document job** by template id. PDFs are rendered from platform-owned HTML templates by **Gotenberg 9** (Chromium) running in a locked-down, network-isolated instance. Spreadsheets are written by a streaming writer behind the same job. Everything runs as an asynchronous, idempotent outbox job and lands in the attachments pipeline.

### D1. Renderer: Gotenberg 9 behind a `DocumentRenderer` port

- **Chosen: Gotenberg 9.x** (MIT licence), using the Chromium HTML-to-PDF route and its PDF stages. The domain code depends on a `DocumentRenderer` port, so the engine can be replaced without touching templates' data contracts.
- **Templates are code, not tenant data.** A template is a typed function from validated data to a static HTML and CSS bundle, written in TypeScript with server-side React rendering (`renderToStaticMarkup`) so every value is escaped by default. Tenants can change *parameters* (logo, colours, letterhead text, default language and digits). They can never supply HTML, CSS, scripts or URLs. This removes template-content SSRF as a class of bug, and it matches threat-model control T-20 (2).
- **Everything the page needs is uploaded with the request.** The worker sends `index.html`, the CSS, fonts and images as files in one multipart request. The page references them by relative name only. Chromium needs no network at all.
- **Two Gotenberg instances from one pinned image, different flags.**
  - *Render instance* (this ADR): Chromium and PDF stages only, LibreOffice routes disabled, no egress.
  - *Convert instance* (ADR-0007, untrusted uploaded Office files): LibreOffice with macros off. A hostile upload can never share a browser, a temp directory or a process with report rendering.
- **Hardening of the render instance.** All variable names below are from the Gotenberg 9 configuration page and "Secure your deployment" and "Restrict outbound requests" pages (see Sources). A CI test (slice S1) asserts the full set so a refactor cannot silently drop one.

| Concern | Setting | Why |
| --- | --- | --- |
| No page network | `CHROMIUM_ALLOW_LIST=^file:///tmp/` | An allow list is exclusive, and uploaded files load from `file:///tmp/`. Every `http(s)` request fails |
| No file reads outside the request | keep Chromium's default deny list `^file:(?!//\/tmp/).*` | Gotenberg warns to keep it when a list is set |
| Defence in depth | `CHROMIUM_DENY_PRIVATE_IPS=true`, `PDF_DENY_PRIVATE_IPS=true`, `PDF_DENY_PUBLIC_IPS=true` | Private ranges and the metadata address are refused even if the allow list is ever widened by mistake |
| No scripts | `CHROMIUM_DISABLE_JAVASCRIPT=true` | Charts are drawn as SVG by our code. The page cannot call out or compute anything |
| No fetch-by-URL or webhooks | `API_DISABLE_DOWNLOAD_FROM=true`, `WEBHOOK_DISABLE=true` | The worker is the only caller and passes bytes. Webhooks let a caller pick any URL |
| No Office route here | `LIBREOFFICE_DISABLE_ROUTES=true` | Smaller attack surface |
| Caller authentication | `API_ENABLE_BASIC_AUTH=true` with the user name and password supplied through the key, secret and session-store port (ADR-0011), never from plain environment files in client production (OIDC bearer is the alternative), plus `API_TLS_CERT_FILE` and `API_TLS_KEY_FILE` where the network is not trusted | Gotenberg asks for no authentication by default |
| Debug off | leave `--api-enable-debug-route` unset | `/debug` reveals every flag value |
| Bounded size, time, queue, memory | see the limits table below | A runaway page fails alone, not the host |
| Isolation not weakened | none of `--chromium-proxy-server`, `--chromium-shared-browser-context`, `--chromium-disable-web-security`, `--chromium-allow-file-access-from-files`, `--chromium-ignore-certificate-errors` is set. The test fails if any is | Gotenberg documents each as giving up a protection |

- **Network isolation.** The render instance is reachable only from the worker (network policy in Kubernetes and OpenShift, a private service on Render). It has no route to Postgres, Valkey, Keycloak, object storage, the metadata address or the internet. The Gotenberg flags above are the primary control, and the network rule is a second, independent one. On the Render demo the second layer is **UNVERIFIED** (see Open questions), which is acceptable because the demo holds synthetic data only (ADR-0012).
- **Resource limits** (initial values for a 2 GB, 1 vCPU task, to be tuned by the S1 load test).

| Limit | Setting | Initial value |
| --- | --- | --- |
| Request time | `API_TIMEOUT` (queue included) | 60 s, raised to 180 s on a separately routed "large report" instance only |
| Request size | `API_BODY_LIMIT` | 100 MB |
| Queue | `CHROMIUM_MAX_QUEUE_SIZE` | 20, so a busy instance answers 429 and sheds load |
| Concurrency | `CHROMIUM_MAX_CONCURRENCY` | 3 |
| Memory | `CHROMIUM_MAX_MEMORY` and `GOMEMLIMIT`, kept under the container limit | 800 MB for Chromium on a 2 GB task, as Gotenberg's own example |
| Restart | `CHROMIUM_RESTART_AFTER` | 100 conversions (the default) |
| Start | `CHROMIUM_AUTO_START=true` | no cold first request |

- **Container.** Run as the image's unprivileged user, drop all capabilities, no privilege escalation, CPU and memory limits equal to requests. A read-only root file system with a writable `/tmp` is the goal; whether Chromium and the image run that way, and under OpenShift's arbitrary-UID restricted profile, is verified in S1 (**UNVERIFIED** until then).
- **Fonts** are baked into a thin derived image (`FROM` the pinned Gotenberg digest, add the font files, refresh the font cache) *and* uploaded with each request. The upload makes a template's output independent of the host. The system copy is needed because Chromium header and footer templates render outside the main page and may not see its `@font-face` rules (**UNVERIFIED**, tested in S1).
- **Page furniture.** Page numbers, document number, language-correct footers: use Gotenberg's header and footer files (documented feature, with page-number and total-pages placeholders). Chromium has supported CSS `@page` margin boxes since version 131 (Chrome blog). Switching to them is an implementation choice for S2 once the pinned Chromium version is confirmed to support them. It needs no new ADR.

### D2. Arabic, bidirectional text, digits and fonts

- **Shaping and bidi are the engine's job, proven by tests.** Chromium lays out text and handles Arabic joining and bidirectional ordering. This ADR does not assert how; the **golden tests in S2 are the evidence** (join forms, lam-alef, tashkeel, parentheses and numbers inside RTL text, English names inside Arabic sentences and the reverse).
- **Markup rules every template follows** (enforced by a template lint in S2):
  - `lang` and `dir` on the root, set from the document locale. Section-level `lang` and `dir` for mixed blocks.
  - CSS logical properties only (`margin-inline-start`, `text-align: start`). No `left` or `right`, matching the web app (ADR-0004).
  - Every machine token (document numbers, TRN, IBAN, Emirates ID, email, URL, hashes, ISO dates) is wrapped in `<bdi dir="ltr">`, so it is never reordered inside an Arabic sentence.
  - User-supplied names and free text are wrapped in `<bdi>` so the browser decides direction from content.
  - Tables mirror in RTL by `dir`, not by duplicating templates. One template, two locales.
- **Digits are a setting, not a template.** A tenant setting `documentDigits` is `latn` (default) or `arab`, overridable per template and per job. Formatting uses ICU through `Intl.NumberFormat` with a numbering-system extension, for example `ar-AE-u-nu-arab`. Checked in Node v22.23.5: `ar-AE` formats with Latin digits by default, while `ar-SA` and `ar-EG` default to Arabic-Indic digits, so "Arabic" alone does not decide the digit set and we must store the choice explicitly. Identifiers and tokens always stay Latin (above). Money is formatted from integer minor units with the currency's minor-unit exponent, never from floats. Dates are Gregorian calendar dates in Asia/Dubai, and timestamps show Asia/Dubai time with the offset. Hijri dates are out of scope until a client asks (open question).
- **Fonts** (all unmodified files, licence text shipped with them). Embedding in a PDF is expressly allowed by the SIL Open Font License 1.1 (OFL FAQ 1.11), and the OFL permits bundling and redistribution with software but not selling the fonts alone.

| Role | Font | Licence (source) | Notes |
| --- | --- | --- | --- |
| Latin body and headings | Noto Sans | OFL 1.1 (`google/fonts` `ofl/notosans/OFL.txt`) | Matches the Arabic design |
| Arabic body and headings | Noto Sans Arabic | OFL 1.1 (`google/fonts` `ofl/notosansarabic/OFL.txt`) | **Default pair** |
| Formal Arabic (legal letters, certificates), optional | Amiri | OFL 1.1 (`google/fonts` `ofl/amiri/OFL.txt`) | Traditional Naskh style |
| Alternatives, not bundled | Noto Naskh Arabic (OFL 1.1), IBM Plex Sans Arabic (OFL 1.1, Reserved Font Name "Plex"), Cairo (OFL 1.1) | the same repository and `IBM/plex` | Only if a client brand requires. Never modify a Reserved-Font-Name font. Do not subset or convert it ourselves |

**Amendment (2026-12-22, L-063).** Documents use the same typefaces as the app, so that print and screen match. The default pair is IBM Plex Sans for Latin and Alexandria for Arabic, both OFL 1.1. Noto Sans and Noto Sans Arabic stay bundled as the fallback for missing glyphs, and Amiri stays the optional formal face. This replaces the default pair in the table above. The font files stay unmodified: "Plex" is a Reserved Font Name.

Fonts are pinned by SHA-256 in the repo, their licence files live next to them in `third_party/fonts/`, and a CI check fails if a font file lacks its licence file. Chromium subsets the fonts it embeds in the PDF.

Status, 2026-12-23: the fonts and their licence files are in `packages/doc-templates/fonts/`, not in `third_party/fonts/`.

- **Missing glyphs are detected, not discovered by a customer.** Before rendering, a check compares every code point in the data against the bundled fonts' coverage. A gap logs `DOCGEN_GLYPH_MISSING` at `warn` with the job and field name, never the text, and the template's font stack falls back to the second bundled font.

### D3. Archival, integrity and signatures

- **Two output classes.**
  - *Controlled records*: minutes, transmittals, certified progress reports, IPC certificates, tax invoices, anything that is signed or sent to an authority. These are archival PDFs.
  - *Working exports*: dashboards, ball-in-court lists, ad-hoc reports. Plain PDF or spreadsheet, no archival profile.
- **PDF/A-2u is the archival profile for controlled records.** PDF/A-2 (ISO 19005-2) is the PDF 1.7 based part. Level `u` guarantees a Unicode mapping for all text, which matters for Arabic: without it, copied or searched Arabic text can come out as presentation forms or glyph codes. Level `b` would only guarantee how it looks. Level `a` needs a tagged structure and is not worth its cost for all records. The conversion is Gotenberg's `remediate` stage, always the **last** stage (Gotenberg 9 documents that stages after PDF/A conversion can break conformance). A record that must also be accessible can add PDF/UA-1 on request, since Gotenberg pairs PDF/A-2 with PDF/UA-1. Whether a client or authority actually requires PDF/A or PDF/UA is **UNVERIFIED** (government-compliance GOV list).
- **Every controlled PDF is validated before it is stored.** The worker calls the validate route for the target profile and checks the remediation response headers (`Gotenberg-Remediation-Residual` and `Gotenberg-Remediation-Rolled-Back` must be 0). A non-compliant result fails the job with `DOCGEN_PDFA_NONCOMPLIANT`. It is never stored as "PDF/A" with a hope. In CI, golden outputs are additionally checked with veraPDF (dual licensed GPLv3+ and MPLv2+, so it is used as a CI tool only and never shipped).
- **Deterministic inputs, authoritative bytes.** Byte-identical re-rendering is *not* promised, because PDF engines embed dates and identifiers, and we have not shown otherwise (**UNVERIFIED**; S3 measures it, and if two renders match byte for byte we add that as a regression test). What we guarantee instead:
  - Each job stores a **render snapshot**: the canonical JSON of the validated input data, template id and version, locale, digit setting, font file hashes and the renderer image digest. Controlled records are always rendered from a snapshot taken in one transaction, so a certified report cannot drift.
  - A re-render from the snapshot must be visually and textually identical (golden test), and the original stored file stays the evidence.
  - We set the PDF creation date, producer and title explicitly (`set-metadata` stage) from the job, never from the clock of the renderer.
- **SHA-256 of every generated file** is computed by the worker over the final bytes, stored on the document job row and as the content address of the document version (ADR-0007), and written to the audit log with identifiers only: job id, tenant, project, record, template id and version, format, size, SHA-256, renderer image digest. No content and no personal data. Hashed fields are canonicalised as in the audit-log design (lowercase UUIDs, whole milliseconds). Controlled records go to object storage with object lock (ADR-0012), so a stored file cannot be replaced (threat T-21).
- **Verification.** `POST /v1/projects/{projectId}/document-verifications` takes a file or a hash and answers whether a stored generated document of that project has that SHA-256, linking to the record only if the caller may view it. When the caller cannot view the record, including a hidden CON record, the answer is the **same not-found answer** as for a hash nobody generated, so verification cannot reveal that a hidden file exists. It is rate-limited and reveals nothing to anonymous callers (L-033). A missing hash and a hidden one return the **same status, headers and body, at the same cost** (same lookups, then the visibility check, with no early return on a miss), and a test compares their timing distribution.
- **Signatures (U-14).**
  - *R1, record-level*: a signature is a `signature_event` row (spec 01 §5.1, threat T-38). The signed document is rendered **after** the last required signature event and shows each signer, role, timestamp and the record verification code. Any later change is a new version, never an edit.
  - *File-level, later*: cryptographic PAdES signing and RFC 3161 timestamps, with UAE PASS in R4. Gotenberg 9 has `sign` and `timestamp` routes. We do **not** use them for production because they require the signing key in every request to the renderer and outbound access to a timestamp authority from a service we keep egress-free. File sealing will be its own step in the worker, with keys behind the key-management port (ADR-0012), designed in the signing ADR. This ADR only reserves the seam: a sealed file is a **new** version that records the SHA-256 of the unsealed file it came from. The legal effect of each signature type in the UAE is **UNVERIFIED** and goes to counsel.

### D4. Spreadsheets and CSV

- **One `ExportWriter` module** is the only way to produce CSV or XLSX (threat T-30, control 1). It uses the same query, serialiser and masking as the API.
- **XLSX library: ExcelJS 4.4.0** (MIT), using its streaming `WorkbookWriter`, behind a `SpreadsheetWriter` port. Reasons: it is the candidate with a documented row-by-row streaming writer, a permissive licence and a small dependency set. The risk is maintenance: the last release on npm is 2023-10-19. We pin the exact version, keep the library behind the port, and list it in "Revisit when".
- **CSV: `csv-stringify` 6.9.0** (MIT, no dependencies, streaming). Format follows RFC 4180: comma, CRLF, double-quote quoting. Output is UTF-8 **with** a byte-order mark so Excel reads Arabic correctly. A `delimiter` option exists for locales whose spreadsheet expects `;`. No `sep=` hint line.
- **Injection defence** (OWASP "CSV Injection"). It applies to CSV *and* to XLSX text cells, because a spreadsheet can be re-saved as CSV.
  1. Any **string** cell whose first character is `=`, `+`, `-`, `@`, tab, carriage return or line feed, or a full-width variant (`＝ ＋ － ＠`), is prefixed with a single quote. OWASP warns that Excel can undo quote-based fixes after a save and re-open, so the prefix is the baseline and not the only measure.
  2. Typed **numeric, date and boolean** values are written as typed cells (XLSX) or formatted by us (CSV) and are exempt, so a negative amount stays a number. Only values that arrive as strings are neutralised.
  3. XLSX string cells are always written as strings, never as formulas. Formulas exist only where a template defines them in code (for example a column total), never from data.
  4. Quoting follows RFC 4180, and every field (headers included) goes through the same function, so an attacker cannot start a new cell by embedding a separator or quote.
  5. A test corpus of OWASP payloads (including `=HYPERLINK`, `@SUM`, DDE strings, tab and newline starts, full-width forms) must come out inert in both formats.
- **Large exports stream and are bounded.**
  - Rows are read in **keyset-paged batches**, each in its own short read-only transaction in the tenant context. There is no long cursor held while uploading, which respects the standards rule against network calls inside a transaction. The writer's output is piped to an S3 multipart upload, so memory stays flat.
  - Export is therefore *not* a point-in-time snapshot unless the report type says so. Types that need one (certified or financial) read from a snapshot persisted in one transaction, as in D3.
  - Limits per job: 1,000,000 rows (XLSX has a hard sheet limit of 1,048,576 rows, so over the cap the user is told to narrow the filter), 100 MB output, a wall-clock limit. Money cells hold the exact decimal of the integer minor units, totals are computed in integers on the server and amounts beyond double precision are rejected, so no float error reaches a certified number.
  - Arabic locale sheets use a right-to-left worksheet view and Arabic headers. ExcelJS exposes the view option (**confirm in S5**).

### D5. Templates: versioned, bilingual, reviewed, tested

- **Layout.** Shared package `packages/doc-templates` (pure: data in, HTML and CSS out, no I/O, per Standards §2) holds the base layout, design tokens, number, date and money formatters, the font manifest and each template at `templates/<template-id>/v<N>/`. Each template has a manifest with: id, integer version, supported locales, page size and orientation, archival profile, `audience`, `commercialScope` and, for `contract` templates, `moneyFreeVariant` (D7), maximum sensitivity class, required permission, the Zod schema of its input data, and (for regulated formats) the rule-pack id and effective date range (ADR-0006).
- **Bilingual by construction.** All strings come from `en` and `ar` message catalogues next to the template. A test fails if a key is missing in either, or if an Arabic string contains Latin letters other than allow-listed tokens (to catch untranslated copies).
- **Immutable versions.** A published `vN` never changes. A fix is `vN+1`. Each generated document records the template id and version, so an old minute re-renders exactly as it was. Regulated government formats get one version per verified format revision with an effective date. Until a format is verified the report profile shows "template pending" (L-025) and uses the generic report template.
- **Who may change what.**
  - Template code and catalogues: platform engineers, by pull request with review and CODEOWNERS on `packages/doc-templates`. They release by deploy.
  - Tenant parameters (logo, colours, letterhead lines, default language and digits, footer text): the tenant admin, through a new permission resource proposed for the spec 01 catalogue as `report_template` with `view`, `edit` and `preview` (a spec change recorded in the follow-ups, not made here). Inputs are validated: colours as hex, logos as PNG or JPEG only (**SVG is refused** because it can carry references and scripts), re-encoded server-side to strip metadata, size and pixel limits, text length limits and escaped on output.
  - Tenant-authored layouts (the forms builder, U-07) are a later, separate decision. If they come, they use a declarative block schema rendered by our templates, never tenant HTML.
- **Preview.** `POST` a preview job with sample data or a draft record. The result is watermarked "PREVIEW", never stored as a record, expires after 15 minutes, uses the same renderer and counts against the same quotas.
- **Tests** (Standards §6).
  1. Unit: data to HTML, with the template lint rules from D2.
  2. Golden HTML: the generated HTML for fixed fixtures is snapshot-compared (deterministic).
  3. Golden PDF: text extraction through Gotenberg's text route compared to a stored expectation (this catches shaping and ordering regressions in Arabic).
  4. Visual diff: pages rasterised through Gotenberg's `render` route at a fixed resolution and compared with `pixelmatch` (ISC) at a stated tolerance. Failures upload the diff image as a CI artifact. Updating a golden file is a deliberate, reviewed change that says why.
  5. Conformance: PDF/A validation of every controlled-record fixture.
  6. Audience test: see D7.
  Golden tests run against the real pinned render image (Testcontainers, CI only, as this container has no Docker).

### D6. Process: asynchronous, idempotent, bounded

- **Routes** (all project routes sit under `/v1/projects/{projectId}/...`, and ids that decide visibility are path ids, so a hidden one answers `404 NOT_FOUND`):
  - project jobs: `POST /v1/projects/{projectId}/document-templates/{templateId}/jobs`, `GET` and `DELETE` (cancel) `/v1/projects/{projectId}/document-jobs/{jobId}`, and `.../document-templates/{templateId}/previews` for previews;
  - contract-scoped jobs: the same shapes under `/v1/projects/{projectId}/contracts/{contractId}/...`, so a non-member gets `404` for the contract;
  - tenant-level jobs (the audit report, the access review and, from R3, payroll lists, which live in the organisation's own tenant): `/v1/tenant/document-templates/{templateId}/jobs` and `/v1/tenant/document-jobs/{jobId}`. A template declares `scope: project | tenant`.
- **Request.** The `POST` body carries parameters, locale, format and, for record outputs, a `recordId` (a body id: a hidden one answers `422 REFERENCE_INVALID`). It needs an `Idempotency-Key`, kept in the platform idempotency store (tenant, user, key, and a fingerprint of the method, route template and body hash). It authorises, checks quotas, and in one transaction inserts the job row and an outbox event `document.generation.requested` (thin: ids and status only, ADR-0013). It answers `202` with a `Location` for the job. `GET` returns status, progress, error code and, when done, the document link. `DELETE` cancels a queued or running job.
- **Worker.** The relay puts the event on a BullMQ queue. The consumer is idempotent and runs in a tenant transaction for reads and status writes. Network calls to the renderer and storage happen *outside* any transaction.
  1. *Claim*: status `queued` to `assembling`, or acknowledge if already finished.
  2. *Assemble*: build the input data through the API serialiser and policy under the identity defined by D7, then validate it with the template's Zod schema and take the render snapshot.
  3. *Render*: call the render instance, then stages (`set-metadata`, `remediate`) and validate.
  4. *Hash and store*: SHA-256, then upload through the attachments pipeline (ADR-0007) with `origin = generated`. Because storage is content-addressed, repeating this step after a crash is safe.
  5. *Finish*: status `succeeded`, audit event, outbox event `document.generated`.

  **Events of a contract job are CON.** `document.generation.requested` and `document.generated` for a contract job carry the `contract_id` and are declared CON in the event registry. The envelope stays thin (ids and status only, no amounts or file names) and only `contract_party`-scoped consumers read it: the document worker, which binds the stored requester's participant, and the notifier. The "document ready" notification (ADR-0015) goes only to the requester, through a commercial notification type with `recipientsFrom: contract_party`, and is stored in `notification_con` (PR #59). Events of project and tenant jobs, and of a money-free variant, carry no `contract_id` and are not CON.

- **States and progress.** `queued`, `assembling`, `rendering`, `storing`, `succeeded`, `failed`, `cancelled`, plus a monotonic `progress` percentage for multi-section reports and exports. R1 clients poll the job (with `ETag`). Push delivery is a later web decision.
- **Retries.** Retry only transient failures (renderer 503 or 429, connection reset, storage 5xx): up to 3 attempts with exponential backoff and jitter and a total deadline (Standards §4). Never retry a template or validation error, a 4xx from the renderer, a PDF/A failure or a policy denial. Exhausted jobs go to a dead-letter queue and surface as `failed` with a stable code. A sweeper marks jobs stuck in a non-terminal state past their lease as `failed` with `DOCGEN_STALLED` and alerts.
- **Quotas per tenant** (admission control in the database at claim time, since BullMQ's built-in per-group fairness is a paid feature and we do not depend on it). Initial defaults, configurable per plan, tuned after the S4 load test:

| Quota | Default |
| --- | --- |
| Concurrent running jobs per tenant | 2 |
| Queued jobs per tenant | 50 |
| Jobs requested per user per hour (rate limit on the endpoint) | 30 |
| Rendered pages per tenant per day | 5,000 |
| Pages per document, output size | 50 pages (amended below), 100 MB |
| Rows per export | 1,000,000 |

**Amendment (2026-12-22): 50 pages a document, not 500.** Measured with the transmittal sheet on 4 cores, rendering costs about 0.2 s a page on an idle machine and up to 0.85 s on a loaded one, and a padded 200-page sheet passed the 60 s deadline. A template estimates its pages from its data, and the renderer refuses an estimate over the limit before rendering (`DOCGEN_EXPORT_TOO_LARGE`, "Issue it in parts"). The page count of the finished file is checked against the same limit. Raise it only with a measurement on the production host, or with a longer deadline for the template that needs it.

A job over a limit fails fast with `DOCGEN_QUOTA_EXCEEDED` and the limit that was hit. Over the concurrency cap, the job is re-queued with a delay, never dropped.

- **Scheduled reports (U-10)** create the same jobs. The owner's permissions and each recipient's access are re-checked **at run time** (threat T-16), and a recipient who lost access is skipped and logged.
- **Retention.** Personal exports expire (7 days by default) and are purged by the attachments retention rules. Record outputs follow the record's retention and legal hold (ADR-0007).

### D7. Access and sensitivity: a generated file never exceeds what its viewer could fetch

Exports are the easiest place to leak (T-30). Two kinds of output, declared in each template manifest:

- **`audience: record`**. A canonical output attached to a record (minutes, transmittal, certified progress report, IPC certificate). Data is assembled under the **baseline view**: the lowest role the policy allows to view that record, with that party's scope. Everything in the file is therefore visible to every user who can see the record, and the file is stored as an attachment under the record's permissions. Templates may include only fields up to their declared maximum class (S0 to S2). S3 and S4 never appear in a record output.
- **`audience: requester`**. A personal export (dashboards, lists, audit report, payroll lists). Data is assembled under the **requester's** view with masking (S01 R-4), stored visible to the requester only, and expires. Anything S4 needs `export` plus a justification, and is logged (spec 01 §3.5). Sharing a personal export to others is a separate action that re-checks each recipient.

**Commercial scope (L-039, ADR-0005 Amendment 4).** Every template manifest declares `commercialScope: none | contract`. Under Amendment 4 a commercial record is two rows written in one transaction (the split pattern, Amendment 4b): a **WSH row** with time, status and evidence and no money column, and a **CON row** with the cost and a `contract_id`. A subcontract IPC is therefore a CON row, and a consultant or the client reads only its WSH row (and gets `404` for the CON row, Amendment 4c). This ADR follows that split for files.

| Template | Data it reads | Attaches to | Who may request it | Holds a CON id |
| --- | --- | --- | --- | --- |
| `commercialScope: contract` (full file) | WSH, TEN, GRT, PRV and CON rows of **one** contract | The **CON record**. It inherits CON visibility, so only participants with a `contract_party` row on that contract can see the file | A participant that is a `contract_party` on that contract and holds the export permission (for example `ipc:export`) | Yes, in the job and the attachment link only |
| The money-free **variant** of that template (`moneyFreeVariant` in the manifest, a separate template id and version labelled "commercial values omitted") | WSH, TEN, GRT and PRV rows only | The **WSH row** only | Any viewer of the WSH row who holds the export permission, consultants and the client included | **No.** The variant, its job row and its file name never carry a CON id |
| `commercialScope: none` | WSH, TEN, GRT and PRV rows only | The record (a WSH record through the WSH attachment link, a **GRT record through the attachments `grt_` sibling**, never the TEN table), or the requester (`audience`) | Anyone who may view the record and holds the permission | No |

- **Request outcomes** (HTTP statuses, see the error catalogue in D8). A caller who is not a `contract_party` and asks for a contract-scoped output gets `404 NOT_FOUND`, because the CON record is hidden from them, which matches the path-id rule. The same body is returned for an unknown template id, so templates cannot be enumerated. A caller who can see the record but may not use the template (the permission is missing, or the template is not open to their party class) gets `403 FORBIDDEN`. A consultant who wants a document for a subcontract IPC asks for the variant on the WSH row. That is a different template, not a refusal of the full file. If a `contract` template declares no variant, nobody outside the CON scope can obtain a file for that record, which fails closed. We prefer the variant to a bare refusal because the consultant's and client's real need is quantities and status, and a refusal would push them to ask for screenshots. We never mask a CON file in place, because a masking mistake would be a leak.
- **Binding.** The worker runs every transaction of a job (reads, status writes, snapshot) with `app.tenant_id`, `app.project_id`, `app.party_org_id` and **`app.participant_id`** set from the **requester's** participant for requester jobs, and from the schedule owner's participant for scheduled jobs. The CON predicate needs `app.participant_id`. The values come from the job row's stored requester, never from a request body. Scheduled reports re-check membership at run time (T-16). A participant that has left the contract sees no CON rows, so the job fails with `NOT_FOUND` semantics and the failure is logged.
- **Table classes** (Amendment 4 registry). One class per table, `contract_id` is never nullable with a conditional policy, and no policy contains `OR`, so the job and its snapshot are split by class. The fitness test of Amendment 4 section 8 applies to each.

| Table | Class | Holds |
| --- | --- | --- |
| `document_job` | **PRV** (`owner_org_id` is the requester's organisation) | Every project-scoped job that is not contract-scoped: personal exports, record outputs of `none` templates (including those whose subject is a GRT record) and money-free variants. **The row holds ids and status only: never rendered content, titles or names derived from record content.** The file of an output on a WSH record attaches through the WSH attachment link (ADR-0007), and on a GRT record through the attachments `grt_` sibling |
| `contract_document_job` | **CON** (`contract_id NOT NULL`, restrictive policy as in Amendment 4) plus the requester policy | Jobs of `contract` templates. Requester jobs add the requester predicate as a second restrictive policy |
| `tenant_document_job` | **TEN** | Tenant-level jobs (`scope: tenant`). Access to a job is the requester's, decided by the policy service |
| `document_render_snapshot` | PRV | Input data of personal exports and of record outputs whose subject is a WSH record |
| `grt_document_render_snapshot` | **GRT**: the parent record's grant policy, contract-free | Input data of any job whose subject is a **GRT record** (for example a transmittal). The table carries the grant policy, and the worker binds `app.party_org_id` of the requester's organisation so its reads and writes pass that policy. One table never mixes WSH-subject and GRT-subject rows (ruling R9-GRT) |
| `contract_document_render_snapshot`, `tenant_document_render_snapshot` | The class of the matching job table | The input data of a contract job and of a tenant-level job. Every snapshot table is readable by the worker role only |

  Readers that need more than one class (the quota check, an admin overview) use a `security_invoker` view over `UNION ALL` of the tables, so each underlying policy still applies to the caller. The view never holds a CON id for a caller outside the contract, because the CON table returns no row to them.

- **Jobs on a GRT subject.** The output is assembled under the **lowest grantee view** of that record, with the grant check keyed on the **organisation** (`app.party_org_id` and the record's grant rows), not on the job's `commercialScope`, because `none` templates still read GRT records. The file attaches to the GRT record through the attachments `grt_` sibling. Events and routes about such a job carry ids only, and notices go to the grantees through the ADR-0015 planner, never to everyone who can see the project. For a GRT-subject job the requester must be a grantee **at request time**, or the request is `404 NOT_FOUND`. A non-grantee who asks for the job or the file of a GRT subject gets `404 NOT_FOUND`, the same answer as for an id that does not exist.
- **What routes echo.** `GET` and list routes return status, progress, error code, template id and version, format and the document link, filtered by the same predicates as the job table. They never return the snapshot, parameters that came from CON data, or file names derived from CON data. File names use the template id, the WSH record reference and the date only. A list never reveals that a hidden contract job exists.
- **Derived data (Amendment 4a).** A dashboard total, export or scheduled report over CON rows is built by running the `contract` loader **once per contract** the viewer is a party to, then combining. It is never read from a pre-aggregated cross-contract table. `ExportWriter` applies the same rule to CSV and XLSX, and money columns of a contract the viewer is not on are omitted, not blanked.
- **`commercialScope: none` is a self-declaration, so it is enforced, not trusted (B3).**
  1. *Loader registry.* Every data loader registers the tables it reads. A build-time fitness test resolves each table's class from the Amendment 4 registry and fails if a `none` template's loaders include a CON table. `contract` loaders must take a `contractId` argument and filter by it.
  2. *Runtime belt.* A `none` job runs with `app.participant_id` **unset**, so the CON predicate matches nothing even if a loader is wrong. Whether any WSH, GRT or PRV policy also needs that variable is checked in S4 (UNVERIFIED until then).
  3. *Canary.* A test seeds CON rows with a distinctive amount, renders every `none` template and exports, and asserts the amount is absent from the PDF text and every CSV and XLSX cell.

This depends on the CON policy in ADR-0005 Amendment 4 (PR #62, not yet on main). Until it lands, S4 and S6 ship no `contract` template.

The audience test in S2 renders every `record` template with the baseline view and a richer view and asserts the field sets are equal. It also renders a subcontract IPC fixture for a consultant viewer and a client viewer outside the CON scope. It asserts the consultant and client get `404 NOT_FOUND` for the full file, that their variant on the WSH row contains no money values in PDF, CSV or XLSX (text extraction for PDF, cell scan for spreadsheets), and that no CON id appears in the variant's job, link or file name. A scheduled or re-generated job never widens its audience. This design interacts with the party model and joint ventures (ADR-0005 Amendments 3 and 4), so the leader's security review must cover D7 before S4 starts.

**Amendment (2026-12-22): no worker database role for now.** The job worker logs in as `pm_app`, so "readable by the worker role only" above is not yet true. A record subject's snapshot (`grt_document_render_snapshot`) instead has three limits: its GRT policy gives the rows to grantees only, who may see everything on the generated file; no route returns a snapshot; and an architecture test keeps the table inside the jobs module. A worker role is decided again before a snapshot holds anything its grantees may not see, or before a PRV, TEN or CON snapshot table is built. Design: `docs/design/document-jobs.md`.

### D8. Observability and operations

- **Logs** (structured, no payloads): job id, tenant id, project id, template id and version, format, attempt, per-stage durations, bytes, page count, SHA-256, renderer image digest and the Gotenberg trace id. We send `Gotenberg-Trace` with the job's correlation id and also propagate `traceparent`, both documented request headers, so a failed render is one search in the logs. Never log HTML, data, file names that contain user text, or fonts' text.
- **Metrics (RED)**: jobs by template and outcome, duration histogram by stage, queue depth, retry counts, renderer 429, 503 and timeouts, quota rejections. **No tenant label on metrics** (cardinality). Tenant breakdowns come from logs and traces. Gotenberg 9's docs list no Prometheus route in the pages reviewed, so we do not depend on one. We measure from the worker, and the render instance's health route (`/health`) feeds readiness (**UNVERIFIED** for 9.14.0, S1 checks).
- **Tracing**: one OpenTelemetry span per stage.
- **Alerts**: renderer unhealthy, queue age over target, failure rate by template, `DOCGEN_STALLED`, `DOCGEN_PDFA_NONCOMPLIANT` (any occurrence pages an engineer).
- **Error catalogue.** Stable codes, returned as RFC 9457 problem types. `DOCGEN_*` codes are added to `@pm/contracts`, one stable top-level `422` code per business rule. Access failures use the platform's generic codes.

| Code | HTTP status | When |
| --- | --- | --- |
| `NOT_FOUND` | 404 | Project, record, contract, job or template not visible to the caller, including a contract-scoped output requested by a non-member |
| `FORBIDDEN` | 403 | The record is visible but the permission is missing or the template is not open to the caller's party |
| `DOCGEN_INPUT_INVALID` | 422 | Parameters fail the template's schema |
| `DOCGEN_EXPORT_TOO_LARGE` | 422 | The estimated or actual rows, pages or bytes exceed the limit |
| `REFERENCE_INVALID` | 422 | A `recordId` in the body is missing or hidden (platform code, body-id rule) |
| `DOCGEN_QUOTA_EXCEEDED` | 429 at request time, or job `failed` | A **rate limit**, not a business rule: a request rate, queue depth or daily budget that resets over time. It sends `Retry-After` and names the limit |
| `DOCGEN_RENDERER_UNAVAILABLE` | job `failed` | Renderer 503 or 429 after the retries |
| `DOCGEN_RENDER_TIMEOUT` | job `failed` | The render exceeded its time limit |
| `DOCGEN_PDFA_NONCOMPLIANT` | job `failed` | Validation failed after remediation |
| `DOCGEN_STORE_FAILED` | job `failed` | Storage failed after the retries |
| `DOCGEN_STALLED` | job `failed` | The sweeper found a job past its lease |
| `DOCGEN_SCOPE_VIOLATION` | job `failed` | The invariant check found data outside the template's declared class (a defect, pages an engineer) |
| `DOCGEN_CANCELLED` | job `cancelled` | The requester cancelled |
| `DOCGEN_GLYPH_MISSING` | warning only | A code point has no glyph in the bundled fonts |

**Amendment (2026-12-22): a missing glyph or lost text fails the render.** This replaces "warning only" for `DOCGEN_GLYPH_MISSING` in the table above, and in D2 the warning and the fall-back to a second font for a character no bundled font has.

- `DOCGEN_GLYPH_MISSING` (job `failed`): a character in the data has no glyph in any bundled font. The error names the field and the code point, never the person's text.
- `DOCGEN_CONTENT_LOST` (job `failed`): the file the renderer returned lacks text of the page, draws a missing-glyph box, or uses a font the page did not ask for.
- **Reason:** a warning let a document be issued with text overlapped or absent, drawn from a font that is not ours. An issued record cannot be corrected silently, so none is better than a wrong one.
- The bundled Noto faces stay as the fallback within our own fonts. The renderer image's fonts are hidden, but for one symbols-only face that Chromium needs to print at all.
- The renderer has no network access in production, enforced by the network (`docs/design/release-and-client-copies.md` §5).

A failed job is returned by `GET` with `200` and its error code. The statuses above for `failed` describe the job state, not the HTTP status.

- **Reproduce a failure**: the job row, the template id and version, the renderer image digest and the logs locate the failing stage. Reproduce it locally from a **synthetic fixture** built for that template (never a production snapshot, which is S1 to S4 data under its own class and is readable by the worker role only). A snapshot is read in production only through the audited worker path.

### Threat summary (Standards §7, STRIDE)

| Threat | Control in this ADR | Test |
| --- | --- | --- |
| SSRF, metadata-address read, local file read through the renderer (T-20) | Platform-owned templates, uploaded assets only, allow list `^file:///tmp/`, private-IP deny, scripts off, egress-free instance, no download-from or webhooks (D1) | ST-19 extended: `http://169.254.169.254/`, loopback, link-local, IPv6 forms, redirects, `file:///etc/passwd` all fail in a rendered page |
| Cross-tenant bleed in the renderer | No shared browser context (Gotenberg default off, asserted), no state kept between requests, per-request files in `/tmp` | S1 test renders two tenants' fixtures in sequence and checks no leakage in cookies, storage or cache |
| Commercial-in-confidence leak: a consultant or client receives subcontract money in a file, a list or a file name (L-039) | Split-pattern attachment rules, CON binding with `app.participant_id`, per-contract loaders, loader registry fitness test, unset participant for `none` jobs (D7) | Canary amount test, audience test, no CON id in variant artefacts |
| Masking bypass in exports (T-30) | `ExportWriter` is the only path, audience rules, server-side masking (D4, D7) | ST-05, ST-15, audience test |
| CSV or formula injection | D4 rules and the payload corpus | S5 corpus test in both formats |
| HTML or CSS injection through data or tenant parameters | React escaping, hex-only colours, raster-only logos, no tenant HTML | Template lint, fuzz of parameters |
| Tampered or swapped output (T-21) | SHA-256 in the audit log, content-addressed versions, object lock, new version for any change (D3) | Verification endpoint test |
| Denial of service by huge or many jobs | Queue, concurrency, size, time and memory limits, per-tenant quotas (D1, D6) | S4 load test |
| Supply chain: renderer image, fonts, spreadsheet libraries (T-34) | Image pinned by digest, fonts pinned by SHA-256 with licence files, exact versions behind ports, image scan (CI) | CI checks |
| Information in logs (T-29) | IDs and hashes only | Log redaction test |

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| **Gotenberg 9 (chosen)** | MIT licence. Already in the dev stack and in ADR-0004. Chromium gives HTML and CSS layout with RTL. Built-in outbound filtering, queue, timeout and memory limits, PDF/A remediation and validation, rasterising for tests. Stateless, so it scales by adding containers | An extra service. Needs hardening because it is open by default. Chromium PDF output is not byte-deterministic (**UNVERIFIED**). A Gotenberg major version changed route names in 9, so upgrades need care | |
| Headless Chromium driven directly (Playwright or Puppeteer) | Full control over the browser | We would rebuild queueing, timeouts, memory limits, restart policy, outbound filtering and the PDF/A step that Gotenberg already ships and documents, with security-critical code of our own | More code to own for the same engine |
| JavaScript PDF libraries (pdfmake, PDFKit, pdf-lib, `@react-pdf/renderer`) | No separate service, programmatic output | Arabic shaping and bidirectional layout would need separate shaping and bidi code per library, and mixed EN and AR tables are where it breaks. The claim that each lacks complete support is **UNVERIFIED** here and not tested in this ADR | Highest risk for the requirement we cannot compromise on |
| WeasyPrint (Python, HTML and CSS to PDF) | Print-oriented CSS, good text layout via a text-shaping stack, PDF/A variants | A second language and runtime beyond ADR-0004's single-language rule. Its licence and Arabic quality were not verified in this ADR (**UNVERIFIED**) | Adds a stack for no proven gain |
| Typst or LaTeX | High typographic quality | A new template language that AI workers and the team do not share with the web app. Arabic support and ecosystem fit unverified (**UNVERIFIED**) | We reuse React, i18n and design tokens instead |
| LibreOffice or DOCX templates | Tenants could edit Word templates | Macro and external-link risks, slow conversion, fidelity differences, and tenant-authored documents defeat controlled templates | Kept only for converting uploaded Office files (ADR-0007), in the separate convert instance |
| Browser print (`window.print`) | Free | Not archival, not scheduled, not asynchronous, differs per device | Cannot meet the requirements |
| Commercial engines (PrinceXML and similar) | Mature | Per-server licence cost and a licence audit for every client deployment (L-031) | Not justified before a measured gap |
| File sealing inside Gotenberg (`sign`, `timestamp`) now | Already available | Private key in each request, outbound access to a timestamp authority from the renderer | Deferred to a sealing step with keys behind the key-management port |
| SheetJS Community Edition for XLSX | Apache-2.0, broad format support | The npm package is `xlsx` 0.18.5 (published 2022-03-24). SheetJS documents newer builds (0.20.3) only through its own CDN tarball, so the version npm gives us is old, and we would depend on a CDN URL in the supply chain. No documented row-streaming writer in this review | ExcelJS has a documented streaming writer and ordinary npm distribution |
| `write-excel-file` (MIT, 4.1.8) | Active, small, stream output | It takes the whole data array, so it is not row-by-row streaming in this review (**UNVERIFIED**) | Large exports must stay flat in memory |
| Rendering charts with client-side JavaScript in the page | Reuse chart libraries | Needs scripts enabled in the renderer and timing waits | We draw SVG charts from data in code and keep scripts off |

## Consequences

- **Positive:** one reviewed path for every output, with Arabic, security and archival decided once. Safe by default: the browser engine sees only files we generated. Reproducible evidence: snapshot, template version, image digest and SHA-256 on every controlled record. Large exports stay bounded. Adding a template is a pull request with a known test recipe.
- **Negative:**
  - A hardened extra container to run per environment, and a second one for conversion.
  - Golden and visual tests need Docker, so they run in CI only, and updating goldens is a review burden.
  - ExcelJS is lightly maintained, and Gotenberg is a sponsor-funded open-source project: both sit behind ports and are pinned, which limits but does not remove the risk.
  - Tenants cannot author their own layouts in R1.
  - Byte-identical re-rendering is not promised.
  - Rendering with scripts disabled means every chart is custom SVG code.
- **Follow-ups:**
  - Leader security review of D7 (audience model and commercial scope) against ADR-0005 Amendment 4 (CON policy, L-039) before S4.
  - Add the `report_template` permission resource (`view`, `edit`, `preview`) to spec 01 §3.3 and regenerate the catalogue, in the PR that builds S7.
  - ADR-0007: add `origin = generated` to the pipeline and decide whether generated files are scanned.
  - A signing ADR (file-level PAdES, timestamp authority, UAE PASS, R4) that uses the `sealed from <sha256>` seam.
  - A finance ADR for e-invoice formats (the PDF/A-3 attachment option in Gotenberg exists for embedded XML; the UAE format is **UNVERIFIED**).
  - Threat model: add rows for the document-job queue and verification endpoint, and extend ST-19 to rendered pages.
  - Harden the dev compose Gotenberg service to the D1 flags in S1. Today it runs with the open defaults, which is fine for local use but must not be copied.
- **Revisit when:** a client requires PDF/UA, Hijri dates or a different digit rule; golden tests show Arabic defects Chromium cannot fix; ExcelJS is abandoned or a vulnerability goes unpatched; Gotenberg's licence or project health changes; a measured render time or cost exceeds budget (consider a larger instance, or the separate large-report instance); or tenants need their own layouts (U-07).

## Required spec changes

Recorded here, made in separate PRs by the leader or the owning workers (this PR edits no spec).

1. Spec 01 section 3.3: the `report_template` resource (`view`, `edit`, `preview`), and the `export` permissions the D7 table relies on for contract-scoped templates.
2. Spec 01 section 4 and the ADR-0005 Amendment 4 registry: the seven job and snapshot tables with the classes in D7 (PRV, CON, TEN, GRT), and the CON event registry entries for contract jobs.
3. `@pm/contracts`: the `DOCGEN_*` codes and the status table in D8, one stable top-level `422` code per business rule, plus the generic `NOT_FOUND` and `FORBIDDEN` for access failures.
4. Spec 05 (IPCs, variations) and spec 03 (delay events): each record type that uses the split pattern names its full CON template and its money-free WSH variant.
5. The CON policy itself (ADR-0005 Amendment 4, PR #62) before any `contract` template ships.
6. ADR-0007: `origin = generated`, and an attachment link to a CON record inherits CON visibility.

## Implementation plan

PR-sized slices, each with tests and a short note in the PR. Depends on: the outbox implementation (ADR-0013) for S4, and attachments storage slice 1 (ADR-0007) for S4. S1 to S3 and S5 can start now. Pin all versions at implementation time from the official sources, never from this document.

| Slice | Scope | Acceptance |
| --- | --- | --- |
| S1. Renderer service | Derived image with fonts and licences, hardened compose config for the render instance, config-assertion test (all D1 flags present, no weakening flag), SSRF tests, cross-tenant test, load test to set limits. Spikes recorded in the PR: header and footer with scripts off, fonts in headers, `/health` and metrics, read-only root file system and OpenShift arbitrary UID, byte determinism | Tests green in CI. Every **UNVERIFIED** in D1 closed or still marked |
| S2. Template foundation | `packages/doc-templates`: base layout, tokens, i18n catalogues, formatters (digits, money from minor units, Asia/Dubai dates), lint rules, golden harness (HTML, text, raster), first template: transmittal sheet | Arabic golden set passes. Audience test exists, including the CON money case from D7 |
| S3. Renderer adapter and archival | `DocumentRenderer` port and Gotenberg adapter, stages, PDF/A-2u remediate and validate, SHA-256, explicit metadata, timeouts and typed errors | Conformance test on fixtures. Typed errors mapped to codes |
| S4. Document jobs | The three job tables and four snapshot tables (including `grt_document_render_snapshot`) with RLS, the `security_invoker` view, API routes of D6 with `Idempotency-Key`, outbox event, BullMQ worker, states, progress, retries, dead-letter, sweeper, per-tenant quotas, audit events, storage through the attachments pipeline | Cross-tenant test, a non-grantee 404 test for the job and the file of a GRT subject, retry and poison tests, load test, audit event test. Depends on the CON policy before any `contract` template ships |
| S5. ExportWriter | CSV and XLSX streaming writers behind a port, injection defence and payload corpus, large-export memory test, row and size limits | Corpus inert in both formats. Memory stays flat at the row cap. CON money columns omitted for out-of-scope viewers |
| S6. R1 record outputs | Minutes and meeting pack (spec 03), transmittals and review sheets (spec 02), audit report (spec 01) | Each has golden tests in EN, AR and mixed |
| S7. Template administration | Tenant parameters, logo handling, preview endpoint, `report_template` permission | Parameter validation tests. Preview expiry test |
| S8. Progress report | Generic live progress report with S-curve SVG charts. Government format profiles only after the formats are verified (L-025) | Shows "template pending" until a format is verified |
| S9. Later | IPC and invoices (R2, R4), file sealing (R4), PDF/UA on request, scheduled reports | Separate briefs and ADRs where noted |

## Verification status

All facts below were read from the sources listed on 2026-12-07 unless marked.

### Verified

- Gotenberg is MIT licensed (repository `LICENSE`). Version 9 uses one PDF engine ("litho") and a `stages` list, and PDF/A is applied by a final `remediate` stage (Gotenberg 9 docs, "Upgrade from 8.x" and "Make a PDF conform").
- The flags and environment variables in D1: from the 9.x Configuration, Secure, Restrict outbound requests, Limit resources and Run in production pages. The chromium shared browser context default is off. The default Chromium deny list is `^file:(?!//\/tmp/).*`.
- Gotenberg 9 has `validate`, `sign`, `timestamp`, `render` (page images) and text extraction routes, and the request headers `Gotenberg-Trace`, `traceparent` and `Gotenberg-Output-Filename` (9.x docs pages).
- Fonts are OFL 1.1: Noto Sans, Noto Sans Arabic, Noto Naskh Arabic, Amiri, Cairo, Alexandria (`google/fonts` OFL files) and IBM Plex (`IBM/plex` licence, Reserved Font Name "Plex"). The OFL permits embedding in documents, and bundling with software but not selling the font alone (OFL FAQ).
- Libraries: ExcelJS 4.4.0 MIT, last published 2023-10-19, has a streaming `WorkbookWriter` in its README. `write-excel-file` 4.1.8 MIT. SheetJS `xlsx` 0.18.5 on npm is Apache-2.0, published 2022-03-24, and its docs direct users to a CDN tarball for 0.20.3. `csv-stringify` 6.9.0 MIT. `pixelmatch` 8.0.0 ISC. veraPDF is dual licensed GPLv3+ and MPLv2+ (npm registry and repository `README`).
- CSV injection guidance and the characters to neutralise, including the Excel re-save caveat (OWASP "CSV Injection"). CSV quoting (RFC 4180).
- Node v22.23.5 ICU: `ar-AE` defaults to Latin digits, `ar-SA` and `ar-EG` to Arabic-Indic (run locally).
- Chrome 131 added `@page` margin boxes (Chrome 131 beta blog).

### Unverified (to be closed by the named slice or by counsel)

- That Chromium's engine shapes and orders Arabic correctly in our templates. No source was cited, and the S2 golden tests are the evidence.
- Header and footer rendering with scripts disabled, and fonts in headers (S1).
- Byte-identical re-rendering (S3).
- The pinned Gotenberg minor (9.14.0 in the dev stack) behaves as the 9.x docs describe, including `/health`, read-only root file system and OpenShift's arbitrary UID (S1).
- Egress control on Render's private services (S1, ADR-0012).
- ExcelJS right-to-left worksheet view and its memory use under the row cap (S5).
- Third-party claims in the alternatives table marked UNVERIFIED (JavaScript PDF libraries, WeasyPrint, Typst).
- UAE legal effect of each signature type, and whether any client requires PDF/A or PDF/UA (counsel and the government-compliance follow-ups).
- The UAE e-invoice format.

### Open questions

1. Owner (business): do clients want Hijri dates in documents, and which digit set do UAE government clients expect on certified reports? Default is Gregorian dates and Latin digits, per tenant setting.
2. Leader: is the baseline-view rule for `audience: record` (D7) acceptable with the party-scope and joint-venture model in ADR-0005's amendments?
3. Leader: is PDF/A-2u the right archival level for every controlled record, or should IPCs and invoices wait for the finance ADR (PDF/A-3 for embedded XML)?

## Sources

- Gotenberg: `https://github.com/gotenberg/gotenberg` (licence); docs under `https://gotenberg.dev/docs/` — `configuration`, `operate/secure`, `operate/outbound`, `operate/limits`, `operate/production`, `chromium/convert-html`, `pdf/remediate`, `pdf/validate`, `pdf/sign`, `pdf/timestamp`, `reference/headers`, `getting-started/upgrade`.
- SIL Open Font License FAQ: `https://openfontlicense.org/ofl-faq/`. Font licence files: `https://github.com/google/fonts/tree/main/ofl` (`notosans`, `notosansarabic`, `amiri`, `cairo`), `https://github.com/IBM/plex`.
- OWASP CSV Injection: `https://owasp.org/www-community/attacks/CSV_Injection`. RFC 4180: `https://www.rfc-editor.org/rfc/rfc4180.html`.
- npm registry entries for `exceljs`, `xlsx`, `write-excel-file`, `csv-stringify`, `pixelmatch`; SheetJS installation page `https://docs.sheetjs.com/docs/getting-started/installation/nodejs/`; veraPDF `https://github.com/veraPDF/veraPDF-library`.
- Chrome 131 beta notes: `https://developer.chrome.com/blog/chrome-131-beta`.
- Project documents: ADR-0004, 0005, 0006, 0007, 0012 and 0013 (summarised in the leader brief), `docs/security/threat-model.md` (T-16, T-20, T-21, T-29, T-30, T-34, T-38; ST-05, ST-10, ST-15, ST-19), `docs/product/modules/01-platform-core.md` §9 and R-4, `docs/product/UPGRADES.md` (U-10, U-14, U-16), `docs/product/research/government-progress-reporting.md` (L-025).
