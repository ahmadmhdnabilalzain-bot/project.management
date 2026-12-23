# Design: Forms builder (U-07)

- **Status:** Draft, written by a worker session for the leader. Implementers follow it slice by slice (section 9).
- **Spec:** `docs/product/modules/01-platform-core.md` §8.7 (forms builder), §3.3 (`form_template`, `form_submission` permissions), §4.2 (`form_template`, `form_submission` entities), AC-45, OFF-1 to OFF-8. Where this design and the spec differ, section 8.5 lists the spec edits needed. Until they land, this design is the intended behaviour.
- **Decisions it builds on:** ADR-0004 (modular monolith, React/Vite web, Expo mobile with offline in R2), ADR-0005 and its Amendments 1 to 3 in PR #42 (tenant-scoped rows, table classes TEN, WSH, GRT and PRV; the CON class and Amendment 4 are cited by design 02 and were not available to this session), ADR-0007 (attachments), ADR-0013 (outbox, signed thin events and the shared RFC 8785 canonicaliser), ADR-0014 (approval and workflow engine, PR #43, proposed), ADR-0016 (search, on a draft branch).
- **Ledger:** L-016 (attachments on every record), L-023 (every party is first class), L-026 (RBAC plus ABAC), L-041 (everything about a project lives in the app; the leader's addendum adds that a submitted form is a record, can be routed through the approval engine, takes attachments, works offline with queued submission and idempotency, and feeds role dashboards), L-042 (scope ends at handover: no resident, occupant or facilities-management forms; forms are filled by R1 login parties only) and L-043 (the host of a project is the consultant or the project owner, and contractors and other parties are guests). L-041 to L-044 are in `docs/LEDGER.md`. The leader's addendum on forms came by message and is the source for the offline and dashboard requirements.
- **Not covered:** the builder's visual layout (it follows spec 01 §8.7 and the web frame), the signature image and stamp format (the digital-signatures design owns it), the engine internals (ADR-0014), the report and dashboard engine (spec 01 §9), the offline sync technology (the R2 spike ADR).

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. Decisions at a glance

| ID | Decision | Why | Section |
| --- | --- | --- | --- |
| FD-1 | A form is **data**, not code. Definitions are JSON in our own small DSL, with a `schema` number, validated by a Zod schema when saved and again when published. Nothing in a definition is ever executed as JavaScript. | Tenants author definitions. Anything executable would be a remote-code path in a public, multi-tenant product. | 2.4 |
| FD-2 | Published versions are **immutable** and pinned by every submission. A fix is a new version. Draft versions live in a separate mutable table. | AC-45, spec 01 §8.7, evidence value of old submissions. | 2.3 |
| FD-3 | Conditions and computed values use one **in-house expression language** (a Pratt parser and a tree-walking interpreter, zero runtime dependencies, no `eval`). It has no property access, no assignment, no loops and no host objects, and every run has step, depth and size budgets. | The grammar is tiny, the sandbox is true by construction, and a library would add a supply-chain and prototype-pollution surface to a security-critical feature (section 2.5.7). | 2.5 |
| FD-4 | Validation lives in one pure TypeScript package, `@pm/forms`, used unchanged by the API, the web app and the R2 mobile app. A definition **compiles to Zod leaf schemas plus a deterministic resolve pass**. JSON Schema is a derived export, never the source. | One validator (Zod is already the repo's), no code generation at runtime, and cross-field rules JSON Schema cannot express. | 3 |
| FD-5 | Submissions store `answers` as **JSONB**, pinned to a definition version, plus a **derived, rebuildable index table** with typed columns for reporting and filtering. No DDL per form. | Definitions change without migrations, reports stay fast, and the index can be rebuilt from the immutable answers. | 4 |
| FD-6 | Every submit creates an **immutable revision**. A returned form opens revision n+1, which equals the engine's cycle n+1 (ADR-0014 D3). | Matches the engine's append-only cycles and the WIR `-R1` convention. | 4.2, 6.2 |
| FD-7 | Two integration shapes: **embedded** (a host record such as a WIR owns slots) and **standalone** (the submission is itself the record, optionally routed through ADR-0014). | WIR and PTW checklists belong to their own state machines. A weekly housekeeping inspection stands alone. | 6.2 |
| FD-8 | Numbers and dates have **canonical wire forms**: decimal strings for numbers, `YYYY-MM-DD` for civil dates, UTC instants for date-times shown in Asia/Dubai. Percentages are basis points. Money is out of R1. | Exact arithmetic, stable hashes and signatures, leader rulings on units. | 3.3 |
| FD-9 | Offline is designed in from R1: client-generated ids, `Idempotency-Key` on every command, field-level draft merge (OFF-6), immutable definition versions that cache forever. | L-041, OFF-1 to OFF-8, so R2 adds transport, not a redesign. | 5.3 |
| FD-10 | R1 forms hold **S0 and S1 data only**. Fields of class S2 to S4 are rejected at publish. | Field encryption, masking and view logging for personal or commercial data need an ADR first (spec 01 §3.5). | 2.6, 7 |

## 1. Use cases and the R1 subset

### 1.1 Use cases from the specs

| ID | Use case | Spec reference | Shape | Release |
| --- | --- | --- | --- | --- |
| FU-1 | **WIR and MIR checklists.** Instantiated from the ITP template. Each item is Yes, No or N/A, N/A needs a reason, a mandatory item cannot stay unanswered, photos, a geotagged photo for pour cards and waterproofing, and signatures from both parties. | 04 BP-6.2.1, BP-6.2.2, §4.1 (`itp_template` checklist items, `wir.checklist result`), R-7, R-9, R-52, AC-6, §13.2 question 1 | Embedded, two slots: `requester` and `inspector` | R1 |
| FU-2 | **Test forms.** The pour card (mix, slump, temperature, a repeating list of truck tickets), flood tests, MEP pressure tests, compaction (FDT) layers, welding NDT. One generic test record type with test-specific forms. | 04 BP-6.3.1 to BP-6.3.4, R-10, §4.1 (`lab_test`, `cube_set`) | Embedded in `lab_test` or the pour card | R1 (BP-6.3.x are marked "proposed" in the spec) |
| FU-3 | **Permit to work.** Type-specific hazards, controls, prerequisites, gas-test readings with units, rescue plan, isolation, and the daily renewal re-check. | 04 §5.5, R-24 to R-28, §4.1 (`ptw`, `ptw_renewal`) | Embedded, one slot per permit and one per renewal | R1 |
| FU-4 | **HSE checklists and observation extras.** Weekly housekeeping, scaffold and plant pre-start checklists, extra questions on an observation category, a toolbox-talk topic checklist. The foreman raises the form for the crew. | 04 BP-7.1.x to BP-7.3.1, R-32, R-35, §3.1 | Standalone, or embedded in `hse_observation` and `tbt` | R1 |
| FU-5 | **Digitise any remaining paper form** (the stated purpose of U-07), for example a daily material delivery check, a site induction acknowledgement sheet for a visitor, or a subcontractor mobilisation checklist. | UPGRADES U-07 | Standalone | R1 |
| FU-6 | **Handover and close-out checklists** (L-042 leaves open whether close-out after the taking-over certificate stays in scope, so only the pre-handover checklists are assumed). The completion checklist before a Taking-Over Certificate request, O&M and training evidence, and testing and commissioning checklists. | 04 §5.8, R-45, R-49, BP-15.1.1, §4.1 (`tc_checklist`, `closeout_item`) | Embedded in `toc`, `closeout_item` and `tc_system` | **R4** (the form engine is ready earlier, the owning records ship in R4) |
| FU-7 | **Form results feed role dashboards** (pass and fail rate per checklist item, open versus closed, turnaround). | L-041, U-10, spec 01 §9, spec 04 §9 | Reporting port (section 4.4) | R1 |
| FU-8 | **Finance period-close checklist.** An internal checklist with a creator-is-not-approver rule. | 07 §4 (`period_close`, close checklist) | Standalone with a workflow step carrying a maker-checker constraint | R4 |

L-042 to L-044 end the product's scope at handover, so there is no resident, occupant or facilities-management form. Spec 04's DLP helpdesk ticket and spec 05's buyer handover checklist are outside this design. The buyer prerequisites checklist is rule-pack data (spec 05 §6.8), not a form.

### 1.2 What R1 builds

R1 delivers "basic" forms (spec 01 §8.7) plus two items the specs need earlier than the spec says:

- **Field types:** text, number with unit, date and date-time, choice (single and multiple) with English and Arabic labels, check (Yes, No, N/A with optional note and photos), attachment (photo or file), signature (U-14 basic), location (LBS node with an optional drawing pin), and info (static text). Sections and **repeating sections**. Required flags.
- **Logic:** `visibleWhen`, `requiredWhen` and cross-field `rules` through the expression language. This is "conditional logic", which spec 01 §8.7 lists under R2. Spec 04 R-7 ("N/A needs a reason") and §13.2 question 1 need it in R1, and one engine costs less than two. See section 8.5 and question FQ-1.
- **Computed fields** (read-only values from other answers, for example a total or a pass flag). Same engine, same budgets. Spec 01 §8.7 also lists them under R2. They ship in the same slice as conditions (FS-2) and are switched on for R1 only if the leader confirms FQ-1. If not, the evaluator still ships and the definition lint rejects `computed` until R2. There is no half-enabled feature flag in either case.
- **Workflow:** a standalone submission can route through ADR-0014. An embedded form follows its host.
- **Platform:** versioning, project overrides, publish, retire, revoke, audit, search, export, reporting port, idempotent create and submit, and the field-level draft merge that makes R2 offline possible.

### 1.3 Deferred

| Item | When |
| --- | --- |
| Tables (grid sections), scoring, scheduled forms (recurring assignment), nested repeaters, reusable option sets, `money` field, data from other records (lookups), organisation-private templates (PRV table), a visual drag-and-drop layout editor beyond a list editor | R2 (spec 01 §8.7 "advanced") |
| Fields of class S2 to S4 (encryption, masking, view logging) | After an ADR |
| Offline mobile transport and local store | R2, after the sync spike ADR |
| PDF printing of a submission | With the document-generation service. Forms supplies a typed render model (section 6.5) |

### 1.4 Non-goals

The forms builder does **not** replace typed records that other specs own: the DSR, minutes of meeting, NCR, incident, TOC, IPC and payroll records keep their own tables and state machines. A host record may embed a form for its configurable part only. This keeps money, personal data and cross-module rules out of the generic engine.

## 2. Definition model

### 2.1 Where the code lives

| Piece | Location | Notes |
| --- | --- | --- |
| DSL schema, limits, definition lint, expression engine, compile, resolve, canonicalise and hash | **`packages/forms`** (`@pm/forms`) | Pure TypeScript. The only runtime dependency is `zod` (already at 4.6.7 in `packages/contracts` and `apps/web`). No Node built-ins, no DOM, no I/O. A dependency-cruiser rule and ESLint (`no-eval`, `no-new-func`, `no-implied-eval`) keep it that way. Importable by the API, the web app and the Expo app. |
| HTTP request and response shapes | `packages/contracts/src/forms/` | Imports types from `@pm/forms`. Registered in the OpenAPI document like the existing routes. |
| API module | `apps/api/src/modules/platform/forms/` | Layers as in Standards §2: transport, application, domain, infrastructure. The domain layer imports `@pm/forms` and nothing from NestJS or Drizzle. Schema files go in `apps/api/src/platform/database/schema/forms/`. |
| Web feature | `apps/web/src/features/forms/` | Renderer, builder, and the lazy-loaded signature pad. |

### 2.2 Entities

| Entity | Purpose | Table class (ADR-0005 Amendment 2) |
| --- | --- | --- |
| `form_definition` | The logical form: the organisation that owns it (`owner_org_id`) and whether that is the host (`owner_is_host`), stable `key`, kind, origin (`system` or `tenant`), `row_version`. It has no status: versions have | TEN |
| `form_version_draft` | A mutable working copy of one definition, with `row_version` | TEN |
| `form_version` | An immutable published definition document. Scope is tenant-wide or one project (an override) | TEN, with a **registry exception**: override rows carry a `project_id` and are readable by SQL from every project of the host tenant, and the policy service alone limits them by project and party (see FQ-5) |
| `form_version_counter` | Gap-free version numbers per definition and scope | TEN |
| `form_submission` | The submission header and the mutable draft answers. For a form with `commercialScope: none` | GRT |
| `form_submission_revision` | One immutable submitted revision | GRT (child of `form_submission`) |
| `form_answer_index` | Derived typed rows for reporting, rebuildable | GRT (child of `form_submission`) |
| `con_form_submission`, `con_form_submission_revision`, `con_form_answer_index` | The same three tables for a form with `commercialScope: contract` (section 2.4.7). Identical columns plus `contract_id` | CON (ADR-0005 Amendment 4, PR #62) |

Attachments are not a forms table. They are `attachment_link` rows owned by ADR-0007, and for a `contract` form `con_attachment_link` rows with `contract_id NOT NULL` (section 2.4.6). Signatures are `signature_event` rows owned by U-14, and for a `contract` form `con_signature_*` rows (section 2.4.5). **One class per table (ruling R9):** CON-derived rows always live in sibling tables, never in a table with a nullable `contract_id` and a conditional policy. The idempotency store is the single platform store of `docs/api/conventions.md` (PR #71), section 5.3.

Every table has `tenant_id` as the first column of each unique index and each foreign key, composite foreign keys, `ENABLE` plus `FORCE ROW LEVEL SECURITY`, and the common envelope of design 02 §2.1 (`id`, audit columns, `row_version`), with these exceptions: a version has no `row_version` and no update columns (it cannot change), and the counter is only its scope and next number. The fitness tests for RLS and the registry apply unchanged.

### 2.3 Versions, scope, publish, retire

**Lifecycle of a version:**

```mermaid
stateDiagram-v2
    [*] --> Draft: create or clone
    Draft --> Published: publish (lint passes)
    Published --> Retired: retire
    Published --> Revoked: revoke (unsafe)
    Retired --> Revoked: revoke
    Retired --> [*]
    Revoked --> [*]
```

| State | New submissions | Existing drafts | Submit of a draft pinned to it | Notes |
| --- | --- | --- | --- | --- |
| Draft | no | n/a | no | Lives in `form_version_draft`, mutable, never referenced by a submission |
| Published | yes | continue | yes | Immutable |
| Retired | no (hidden from pickers) | continue | yes, for the **retirement grace** (product default (configurable): 30 days, at least the 7 days of OFF-1), then `422 FORM_VERSION_RETIRED` | Replaced by a newer version |
| Revoked | no | cannot submit | no, `422 FORM_VERSION_REVOKED` | For a version that is wrong in a way that matters (a missing safety item). A reason is mandatory. The user can **rebase** the draft onto the current version (section 4.5) |

**Immutability is enforced in three places.** The application never updates a published row. The application role has `INSERT` and `SELECT` on `form_version` and `UPDATE` only on the status columns, by a column grant. A trigger rejects a row that is not born `published`, any `UPDATE` that changes a column other than `status`, `retired_at`, `retired_by`, `revoked_at`, `revoked_by` and `status_reason`, any status change other than published to retired or revoked and retired to revoked, and every `DELETE` and `TRUNCATE`. It holds for the schema owner too. `UPDATE` of a published definition returns `422 FORM_VERSION_IMMUTABLE` (AC-45).

**No `SECURITY DEFINER` function changes the status** (changed in M18-3a). The column grant and the trigger give the same limits, with no new database role to create in every installation and no definer to audit. So **the database checks no permission**: who may publish, retire or revoke, and whose template it is, is decided by the service alone. The database holds tenant isolation and immutability, and stamps the retirement and revocation times itself.

**Version numbers** are gap-free per definition and scope, taken under the row lock of `form_version_counter` in the publishing transaction, the same pattern as design 02 §2.2.

**Scope and resolution.** A published version has `scope`: `tenant` (all projects of the host tenant) or `project` (one project, an **override**). The version used by a project is the most specific published, non-retired version for `(definition key, project)`: the highest project override, otherwise the highest tenant version. This is the resolution order ADR-0014 D3 uses for workflow templates, so tenants learn one rule. The resolved version is **pinned when a submission is created** and never moves.

**Override means full replacement**, never a patch. An override is a complete definition with `derived_from_version_id`. Merge semantics (what happens when the tenant version later changes) would make a published override depend on mutable context. If the tenant version changes, the project sees "newer tenant version available" and the project admin chooses to clone it again.

**System seeds.** The product ships definitions (a generic WIR checklist per discipline, PTW checklists per type, a housekeeping inspection) as code. A seeding job copies them into each tenant as `origin = system` versions, owned by the host organisation and idempotent on `(tenant, key, seed version)`, so there is no global table (Amendment 1). A tenant edits a system form by cloning it into a tenant version. A later seed version appears as "update available" and is never merged automatically (question FQ-4).

`SystemFormSeeder` does the copy. It ships the standalone site checklists (housekeeping, scaffold, plant pre-start); the WIR, MIR and permit checklists follow their host record types (M18-5a). It works like this:

- It refuses an organisation that is not the host of the tenant.
- Each shipped form carries a **seed version**, stored in `form_version.seed_version`. A document becomes the next version only under a seed version higher than any the definition holds, so an older build adds nothing. A change to a shipped document goes with a higher number, and a test pins the two together.
- A document that was a version once is not published again, even under a higher seed version. Going back to earlier wording needs a document that differs from it.
- A definition that has versions but none published (all retired or revoked) was withdrawn by the tenant. It gets no new version, and the run reports its key.
- A key the tenant already uses for its own form is left alone and reported.
- A system definition has no draft, so the template routes cannot edit it.

The wording of the shipped checklists claims no conformity with any authority's code. **A safety professional and a native Arabic reader have still to confirm the content.**

**Who owns and manages a template.** A definition belongs to an organisation (`owner_org_id`), the creator's, and `owner_is_host` records whether that is the host. Only people of the owning organisation manage it: the permission grants carry A2 per string (spec 01), so a host administrator manages the host's templates and no one else's, a main contractor's project manager and a consultant's document controller their own. The host's templates serve every project. Another organisation's are usable only in projects where it takes part (an active `participants` row), by its own people and the host's. On the template routes a company reaches its own library only, the host included, and another company's template is answered as missing; everyone else's use of a form goes through a project, where the host's forms and, for the host, those of every participant are listed and read. A key is unique per tenant, so choosing one would tell the chooser whether another organisation uses it: **only the host chooses a key**. For any other organisation the server makes it (`org.` and 32 random hex digits, replacing whatever was sent), and the organisation chooses the title. `form_template` roles are tenant-scoped here, because a definition belongs to no project. The template routes without a project act for one company (RULINGS 15), so a company manages its library as its organisation administrator, and the host also as its tenant administrator. A project role does not count there: one project's seat must not change a library that every project of the company uses.

**Who may do what** (catalogue names from spec 01 §3.3, additions in section 8.4): `form_template:create` and `edit` change drafts, `form_template:publish` publishes, `form_template:retire` retires and revokes. A definition marked `critical: true` (the seeded WIR and PTW forms) needs a publisher who is **not the last editor** of the draft, enforced server-side with `422 SEGREGATION_OF_DUTIES` (the code ADR-0014 introduces, which that ADR gives as 409: under ruling R3 it is a business rule and so 422, an alignment ADR-0014 needs). Every state change is audited.

Saving the content a draft already has is no edit: the last editor and the row version stay. A project lists for new work only the templates of organisations that are active in it; an issued version stays readable through the project once its owner has taken part, also when that owner was since suspended or removed. The publish checks report at most 200 issues and count the rest.

### 2.4 The definition document

A definition is one JSON document, at most 256 KiB, with this shape. The example is trimmed.

```json
{
  "schema": 1,
  "key": "quality.wir.rebar",
  "title": { "en": "Reinforcement inspection", "ar": "فحص حديد التسليح" },
  "kind": "checklist",
  "critical": true,
  "commercialScope": "none",
  "bind": { "mode": "embedded", "host": "wir", "slots": ["requester", "inspector"] },
  "audience": { "parties": ["contractor", "subcontractor", "consultant"] },
  "facts": ["overall_result"],
  "sections": [
    {
      "key": "general",
      "title": { "en": "General", "ar": "عام" },
      "fields": [
        { "key": "location", "type": "location", "label": { "en": "Location", "ar": "الموقع" },
          "required": true, "primaryLocation": true },
        { "key": "cover_ok", "type": "check", "label": { "en": "Concrete cover as per drawing", "ar": "الغطاء الخرساني حسب المخطط" },
          "required": true, "note": "required_on_fail", "photos": { "max": 5 }, "naRequiresReason": true,
          "reportable": true, "passValue": "yes" },
        { "key": "bar_dia_mm", "type": "number", "label": { "en": "Bar diameter", "ar": "قطر الحديد" },
          "unit": "mm", "scale": 0, "min": "6", "max": "40", "requiredWhen": "cover_ok == 'yes'" }
      ]
    },
    {
      "key": "lap_tests",
      "title": { "en": "Lap length checks", "ar": "فحوص طول الوصلة" },
      "repeat": { "min": 0, "max": 50, "rowLabelField": "member_ref" },
      "fields": [
        { "key": "member_ref", "type": "text", "label": { "en": "Member", "ar": "العنصر" }, "maxLength": 40, "required": true },
        { "key": "lap_mm", "type": "number", "label": { "en": "Lap length", "ar": "طول الوصلة" }, "unit": "mm", "scale": 0 }
      ]
    },
    {
      "key": "result",
      "title": { "en": "Result", "ar": "النتيجة" },
      "fields": [
        { "key": "total_lap_mm", "type": "computed", "result": "number", "scale": 0,
          "expr": "sum(lap_tests.lap_mm)", "label": { "en": "Total lap length", "ar": "إجمالي طول الوصلات" } },
        { "key": "overall_result", "type": "choice", "label": { "en": "Overall result", "ar": "النتيجة العامة" },
          "options": [
            { "key": "approved", "label": { "en": "Approved", "ar": "مقبول" } },
            { "key": "rejected", "label": { "en": "Rejected", "ar": "مرفوض" } }
          ], "required": true, "fact": true, "reportable": true },
        { "key": "inspector_signature", "type": "signature", "label": { "en": "Inspector", "ar": "المفتش" },
          "methods": ["drawn", "typed"], "signerPermission": "wir:inspect", "required": true }
      ],
      "rules": [
        { "expr": "overall_result != 'approved' || cover_ok != 'no'",
          "message": { "en": "Approved is not allowed while an item failed", "ar": "لا يجوز القبول مع وجود بند غير مطابق" } }
      ]
    }
  ]
}
```

#### 2.4.1 Identity, keys and bilingual text

- `key` of a definition: `^[a-z][a-z0-9_.]{0,63}$`. Section and field keys: `^[a-z][a-z0-9_]{0,63}$`, **unique across the whole definition**, because expressions use field keys bare.
- Reserved words are rejected as keys: `true`, `false`, `and`, `or`, `not`, `in`, every function name of section 2.5.3, and `__proto__`, `constructor`, `prototype`. (The evaluator would never resolve them to a host object anyway, section 2.5.7.)
- **A field key is its identity across versions.** A later version may add, hide or relabel fields, but a key must keep its type (and for choices, an option key keeps its meaning). A changed type needs a new key. Publish compares against every earlier version of the same definition, including retired ones, and project overrides must also satisfy the lineage of the tenant definition. Reports then aggregate by key across versions (section 4.3).
- **Every user-visible text is `{ "en": "...", "ar": "..." }` and both are mandatory.** Publish fails when one is missing or blank. There is no silent fallback from Arabic to English (Standards §1). Labels are at most 200 characters, help text at most 1,000, plain text with line breaks only. They are never parsed as Markdown or HTML (section 7).
- **JSON property names in definitions, answers and API bodies are camelCase** (`visibleWhen`, `rowId`, `lbsNodeId`), matching `@pm/contracts`. Field, section, option and definition **keys are data** chosen by authors and keep the lower_snake pattern above. Database columns are snake_case.
- Option keys follow the field key pattern, are unique within the field, and are never reused. A removed option is marked `retired: true`: it stays valid for old submissions and disappears from pickers.

#### 2.4.2 Field types

All fields share: `key`, `type`, `label`, optional `help`, `required` (boolean) or `requiredWhen` (expression), optional `visibleWhen`, `reportable` (default false for text, true for the others), `searchable` (default false), `sensitivity` (`S0` or `S1`, default `S1`), `fact` (default false, section 6.3), `primaryLocation` (location fields only, at most one per definition).

| Type | Attributes | Answer (wire form) | Notes |
| --- | --- | --- | --- |
| `text` | `multiline`, `maxLength` (default 500, at most 10,000), `format`: `plain` or `identifier` | string | `identifier` allows letters, digits and `. _ / -`. **No custom regular expressions** (section 7). Leading and trailing whitespace is trimmed, and control characters except line breaks are rejected. |
| `number` | `scale` (0 to 6), `min`, `max` (decimal strings), `unit` from the platform unit catalogue | decimal string such as `"12.50"` | Units are keys (`mm`, `m`, `m2`, `m3`, `kg`, `t`, `mpa`, `c`, `bp`, `pct_points` and so on) with English and Arabic names from the i18n catalogue. `bp` means **basis points**: stored as an integer, shown as a percentage (leader ruling). A number has no currency. |
| `date` | `min`, `max` (civil dates), `notFuture` | `YYYY-MM-DD` | A civil date in the site's time zone, Asia/Dubai, with no time zone conversion. |
| `datetime` | `min`, `max` (instants), `notFuture` | UTC instant `YYYY-MM-DDTHH:mm:ss.sssZ`, whole milliseconds | Displayed and entered in Asia/Dubai. `notFuture` is checked **on the server only**, against the server's receive time plus a 5-minute skew allowance, because a device clock is untrusted. |
| `choice` | `options[]`, `multiple`, `minSelected`, `maxSelected` (at most 100 options) | option key, or a sorted array of option keys when `multiple` | `allowOther` free text is R2. |
| `check` | `allowNa`, `naRequiresReason`, `passValue` (`yes` or `no`, default `yes`), `note`: `off`, `optional`, `required_on_fail`, `required_on_na`, `photos`: `{ "max": 0..10 }` | `{ "value": "yes" or "no" or "na", "note"?: string, "photos"?: [attachment ids] }` | The WIR line item (spec 04 R-7: N/A needs a reason). `passValue` makes pass rate and failure counts well defined for reports, and for the NCR draft from a checklist failure that spec 04 §11 lists as an AI opportunity. |
| `attachment` | `accept`: `image` or `any`, `min`, `max` (at most 20), `requireGeotag` | array of `document_version` ids | Photos, files, drawings. Geotag evidence (U-18, spec 04 R-9) is read from the document's processing metadata (event E-04 carries `exif_*`). |
| `signature` | `methods`: `drawn` and `typed`, `signerPermission`, `signerParty` | `{ "signatureEventId": uuid }` | U-14 basic. The platform signature service creates the event. The signer is the current user, and must hold `signerPermission`. Section 2.4.5. |
| `location` | `minDepth` (an LBS depth), `allowPin` | `{ "lbsNodeId": uuid, "drawingPinId"?: uuid }` | Mirrors `location_ref` (spec 01 §4.2). Both ids are validated as visible to the caller (section 3.2). |
| `computed` | `result`: `number`, `text`, `boolean`, `date`; `scale`; `expr` | the same wire form as its result type, **written by the server** | Read-only. Section 2.5.5. |
| `info` | none besides `label` and `help` | none | Instruction text. Not stored, not indexed. |

**Sections** have `key`, `title`, optional `visibleWhen`, optional `rules` (cross-field validations, each an expression that must be true plus a bilingual message), and optional `repeat` (`min`, `max` at most 200, `rowLabelField`). One level of repetition only (nested repeaters are R2). A repeating section's answer is an array of rows, each `{ "rowId": uuid, ...field answers }`. **`rowId` is generated by the client** so that two devices editing the same list merge by row (section 5.3). Rows are ordered by array position.

#### 2.4.3 Binding and audience

`bind` is either `{ "mode": "standalone", "workflowTemplateKey"?: string }` or `{ "mode": "embedded", "host": record type, "slots": [...] }`. `audience.parties` is a ceiling: only these party types may fill the form (the policy service enforces the party ceiling, ADR-0014 D6 and spec 01 §3). The policy decision still applies on top. `facts` lists field keys exposed to the workflow (section 6.3). `commercialScope` is described in section 2.4.7.

#### 2.4.4 Answers document

A revision's `answers` is `{ "schema": 1, "values": { "<field key>": <answer>, ... } }`. `values` is **strict**: an unknown key is a validation error, and so is a value for a field that `visibleWhen` hides (section 3.2). Computed fields are written by the server and included, so reports and hashes see them.

#### 2.4.5 Signatures

A `signature` field holds a `signatureEventId`. Signing follows the **challenge-and-commit model** of the digital-signatures design (PR #72): the signatures module owns the challenge, the step-up and the evidence, and the record's module only supplies the subject through `SignableRecordPort.load(recordRef, expectedVersion, actor)`. Spec 01 R-25 says a signature binds user, record, document hash, time and method, and that editing the record afterwards invalidates it. Forms applies that as follows, with the **submit-time snapshot** as the signed subject and not a separate draft hash:

1. **Lock.** `POST /v1/projects/{projectId}/form-submissions/{id}/lock` (with `If-Match`) validates the draft in mode `submit` except for the signature fields, then **locks the draft**: `PATCH` returns `422 FORM_SUBMISSION_LOCKED` until it is unlocked. The lock records the `rowVersion` it froze.
2. **Load.** The signatures module creates a challenge and calls `SignableRecordPort.load(recordRef, expectedVersion, actor)` on the locked draft. Forms returns the **canonical snapshot** that submit would store as the revision (the pinned version id, the values without signature fields, computed values included, the attachment manifest of `documentVersionId` and SHA-256 pairs, the DSL and engine versions) and its digest, `snapshot_sha256 = SHA-256(JCS(snapshot))` (RFC 8785, section 3.3). A `rowVersion` that differs from `expectedVersion` is `409 STALE_VERSION`. If any field in the snapshot is masked for the signer the challenge is refused (R1 forms hold S0 and S1 data only, so this cannot happen).
3. **Step-up and commit.** The user completes the step-up and commits the mark with an `Idempotency-Key`. The result is a signature event that is **unbound** until a record action consumes it. The client puts its id in the signature field of the locked draft, which the lock permits for signature fields only.
4. **Submit consumes.** Submit re-builds the snapshot from the locked draft and checks that each signature's subject digest equals `snapshot_sha256`, that its signer held `signerPermission` and the party ceiling, and that no event is reused. Then it creates the immutable revision whose stored `answers` are **exactly the signed snapshot** plus the signature ids, and marks the signatures bound. Any mismatch is `422 FORM_SIGNATURE_STALE`.
5. **Unlock.** `POST .../unlock` discards the lock. Unbound signatures on that draft are withdrawn through the signatures module (they expire after 30 minutes in any case, PR #72) and the signature answers are cleared. This is deterministic and shown to the user in a confirmation, never silent.

**Contract forms.** For a `con_form_submission` the signature evidence is stored in the `con_signature_*` sibling tables that PR #72 is splitting out of its evidence tables (class CON, `contract_id NOT NULL`), so a signature on a contract form is never a row of a non-CON table. Forms returns the `contractId` from `SignableRecordPort.load` and the signatures module picks the sibling tables from it (request FR-7).

A signature is therefore always over what was stored, because the stored revision is built from the snapshot that was signed. Keyboard users cannot draw: the typed method (the user's name, confirmed) is the accessible alternative that WCAG 2.2 SC 2.5.7 requires wherever a drag or path gesture is the only path, so a form that allows `drawn` must also allow `typed`. The definition lint enforces it. **There is no offline signing in R1.** A signature needed at sync time needs a fresh step-up online (section 5.3).

#### 2.4.6 Attachments

Photos and files are attached through the ADR-0007 pipeline: a presigned upload, then `confirm`, then malware scan, then `document.ready` (E-04). The attachment link is `attachment_link(record_type = 'form_submission', record_id, document_version_id, role = 'form_field', slot = '<field key>' or '<field key>/<rowId>')`. ADR-0007 and spec 01 define `attachment_link` with `role` only, so **request FR-2 asks for a nullable `slot` column** (the other option, packing the slot into `role`, would break the role vocabulary). Forms validates on every save that each referenced `document_version` is linked to this submission with that slot, is visible to the caller and, at submit, is `ready` (clean). A reference that does not exist or that the caller may not see returns `422 REFERENCE_INVALID`, never a hint which of the two it was.

**Contract forms (ruling R9).** Files attached to a `con_form_submission` are CON-derived, so their links are **`con_attachment_link` rows with `contract_id NOT NULL`**, a CON sibling of `attachment_link` (requests FR-2 and FR-11), never rows of the polymorphic `attachment_link`. The forms module picks the table from the submission's table, and the same `slot` and revision lock apply. A consultant who is not a member of the contract cannot read the links, and cannot learn that a file exists.

#### 2.4.7 Commercial scope (money, L-039)

Money is contract-scoped: the consultant and the client must not see the main contractor's subcontract prices (L-039), and anything derived from a contract-scoped (CON) record is itself CON (leader ruling R7). A definition therefore declares **`commercialScope: none | contract`**, default `none`, the same word ADR-0017 uses for document jobs.

- **`none`** (the default, and every seeded form): the form carries no amounts. Its submissions, revisions and index rows are GRT. The lint rejects money units and money-named fields (section 2.6, item 10) as a best effort backed by the author's declaration. Free text can still hold a price, so notes on a `none` form are treated like any other WSH or GRT text (a leak by the author, not by the platform).
- **`contract`**: the form needs a **contract reference**. The submission is created with a `contractId` (a body id, validated: missing or hidden is `422 REFERENCE_INVALID`). It is written to the **CON sibling tables** (`con_form_submission` and its children, section 2.2) with `contract_id`, under the `contract_party` policy of ADR-0005 Amendment 4. A user sees it only if they are a member of that contract.
- **Everything derived from a contract form is CON:** its revisions, its answer-index rows, its search entries, its events and its notifications. Until the CON policy lands, a `contract` form is **kept out of search and out of aggregates** (fail closed, as ADR-0016 does for CON records), and **FE-1 and FE-2 for it are CON events** that carry no amounts and are delivered only to contract-scoped consumers. A WSH or GRT row or event never carries a CON id or an amount, at most a `hasCost` flag.
- **Embedded forms inherit the host record's class.** A form embedded in a CON host record is stored in the CON tables with the host's `contractId`. The definition's own `commercialScope` must match the host's class, and registering a host (`registerFormHost`) fails at startup if a `contract` form is allowed on a WSH or GRT host or the reverse.
- No R1 seeded form is `contract`. The first one is expected with spec 05 in R2, so R1 ships the attribute, the CON tables and the guards (as design 02 does for priced content), and one test form.

### 2.5 The expression language

#### 2.5.1 Name and scope

The evaluator is **`@pm/forms/expr`: an in-house Pratt parser and a tree-walking interpreter, with no runtime dependencies.** It is used for `visibleWhen`, `requiredWhen`, `rules` and `computed.expr`. It is not a general scripting language: an expression is one pure expression, and a definition cannot define functions, variables or loops.

#### 2.5.2 Grammar

```text
expr     := or
or       := and ( ("||" | "or") and )*
and      := eq ( ("&&" | "and") eq )*
eq       := rel ( ("==" | "!=") rel )*
rel      := add ( ("<" | "<=" | ">" | ">=" | "in") add )*
add      := mul ( ("+" | "-") mul )*
mul      := unary ( ("*" | "/" | "%") unary )*
unary    := ("!" | "not" | "-") unary | primary
primary  := number | 'string' | true | false | list | call | ref | "(" expr ")"
list     := "[" ( expr ( "," expr )* )? "]"
call     := name "(" ( expr ( "," expr )* )? ")"
ref      := fieldkey | repeatkey "." fieldkey        (one projection level)
```

There is **no** property access beyond the one projection `rows.field`, no indexing, no assignment, no increment, no template strings, no arrow functions, no regular expressions, no exponent operator, no `this`, no global names and no way to name a function that is not in the whitelist.

#### 2.5.3 Functions (a closed whitelist)

| Function | Meaning |
| --- | --- |
| `abs(x)`, `min(a, b, ...)`, `max(a, b, ...)`, `round(x, digits)` | Arithmetic. `digits` is 0 to 6 |
| `sum(list)`, `count(list)`, `avg(list)` | Over a projection such as `lap_tests.lap_mm`. `sum` skips unanswered rows |
| `count_where(field_or_projection, 'value')` | Count of answers equal to a value. For a `check` it counts the `value` |
| `is_answered(x)` | True when the field has a value (an empty list is unanswered) |
| `coalesce(a, b, ...)`, `if(cond, a, b)` | First answered value, and a conditional. `if` evaluates only the chosen branch |
| `len(x)`, `contains(text, part)` | Length of text or a list, and plain substring search (not a pattern) |
| `date_diff_days(a, b)`, `add_days(date, n)` | Civil-date arithmetic. There is **no** `now`, `today` or random function, so an expression is deterministic |

#### 2.5.4 Semantics

- **Values** are numbers (IEEE doubles, always finite), strings, booleans, civil dates, lists of those, and `null` for "unanswered". Nothing else exists, in particular no objects and no functions.
- **Null propagation:** arithmetic on `null` gives `null`. Comparisons with `null` are false, including `!=`. `&&`, `||` and `!` treat `null` as false. A `null` `requiredWhen` or `visibleWhen` means false. A `null` computed result means "unanswered". The rule is documented once and tested with vectors.
- **Errors fail closed.** Division or modulo by zero gives `null`, never `Infinity`. A type mismatch such as `'a' - 1` is an error at **publish** (the type checker runs over the definition) and, if it somehow occurs at run time, yields `EXPR_TYPE` and the submission is rejected with `VALIDATION_FAILED`. An unknown field or function is a publish error.
- **Numbers** are doubles inside the evaluator and are **rounded to the target field's scale** when a computed value is written (half away from zero on the double, product default). `round(x, d)` works on the binary double, not on the decimal text, so `round(1.005, 2)` gives `1` (that is `1.00`): the double nearest to 1.005 is slightly below it. This is documented in the builder's function help and pinned by a vector. Exact decimal rounding needs the R2 decimal arithmetic (question FQ-6). R1 expressions do not handle money. Exact decimal arithmetic would be needed for that, and it is an R2 decision tied to a `money` type (question FQ-6).
- **Deterministic and total:** the same definition and answers give the same result on the server, the web and the phone. It cannot read the clock, the locale or the environment.

#### 2.5.5 Computed fields and ordering

Computed fields and conditions form a dependency graph over field keys. Publish **rejects cycles** (a computed field that depends on itself, directly or through others) and orders evaluation topologically. A computed field is recalculated on every save and on submit. A client-sent value for a computed field is ignored and replaced, and the response returns the stored value. The submitted answers therefore contain the server's value, and a modified client cannot spoof it.

#### 2.5.6 Budgets

| Budget | Product default (configurable) |
| --- | --- |
| Expression length | 500 characters |
| AST nodes per expression | 200 |
| Nesting depth | 16 |
| Interpreter steps per evaluation | 10,000 |
| List literal or projection length | 1,000 |
| String length produced | 1,000 characters |
| Total evaluation time per resolve pass | measured in the slice, with a hard step ceiling per pass of 1,000,000 |

Exceeding a budget is an error (`EXPR_TOO_LONG`, `EXPR_TOO_COMPLEX`, `EXPR_TOO_DEEP`, `EXPR_BUDGET`), never a truncation.

#### 2.5.7 Proof that it is sandboxed

The claim is "no input can run host code, reach a host object, or consume unbounded resources". It rests on construction, on checks at publish, on runtime budgets and on tests.

**By construction.**

1. There is no `eval`, `new Function`, `vm`, dynamic `import()` or `require` anywhere in `@pm/forms`. ESLint (`no-eval`, `no-new-func`, `no-implied-eval`) and a unit test that scans the package source enforce it.
2. The only values are primitives and arrays of primitives. No object that originates in a definition or in answers ever becomes a value the interpreter hands to host code.
3. **Name lookup never touches a JavaScript object.** Field values live in a `Map` built from the definition's own keys. Function names resolve through a frozen, null-prototype table and an `Object.hasOwn` check. So `constructor`, `__proto__`, `toString` and `hasOwnProperty` are ordinary unknown names and fail with `EXPR_UNKNOWN_REF` or `EXPR_UNKNOWN_FN`.
4. The grammar has no member access, so `a.constructor.constructor('return process')()` cannot even be parsed.
5. The interpreter calls only closures from the whitelist, and passes them only evaluated primitive arguments.

**At publish.** Every expression is parsed, type-checked, budget-checked and dependency-ordered (section 2.6). Malformed or over-budget expressions never reach a published version, so a tenant cannot store a bomb.

**At run time.** A step counter, a depth cap and size caps apply to every evaluation, including on the server for answers a client sent.

**Tested.** The proof of concept for this design (not committed, its suite becomes FS-2's) ran in this container on Node v22.23.5 with zod 4.6.7 and fast-check 4.11.0: 9 of 9 tests passed. It implements the grammar, the null semantics, the budgets and these functions: `abs`, `min`, `max`, `round`, `sum`, `count`, `is_answered`, `coalesce`, `if`, `len` and `contains`. `avg`, `count_where` and the date functions, and the `date` type, are specified here and tested in FS-2.

- **Hostile corpus (37 inputs):** `constructor`, `__proto__`, `a.constructor`, `constructor.constructor("return process")()`, `this`, `globalThis`, `process.exit(1)`, `require('fs')`, `import('fs')`, an IIFE, an arrow function, `toString()`, `hasOwnProperty('a')`, `a['b']`, a template string, assignment, `a++`, `a ** 99999999`, `1e999`, a 2,000-character string, 5,000 nested parentheses, 5,000 chained minus signs, a 1,000-term sum, nested `if` calls, lone surrogates and bidi controls, an unterminated string, and calls to `min()` and `sum()` with no arguments. Every one either returned a primitive or failed with an `ExprError`. None raised a host error, and none touched a canary property planted on `Object.prototype` or created a global.
- **Fuzz:** 50,000 random strings and token sequences (fast-check, fixed seeds). Never a non-`ExprError`, never a hang.
- **Property:** the same input gives the same output.
- **Budgets:** depth, node count and length limits each fire with the expected code.
- **Performance:** a resolve pass over 499 conditional expressions took 0.21 ms in Node in this container. A phone runtime will be slower and is measured in FS-2 and again in R2 (section 5.3). The budget to hold is 5 ms p95 for a 500-field form on a mid-range phone.

**Why in-house and not a library.** The grammar is about 150 lines, we need bilingual error messages with positions, budgets, our own `date` and projection types, and zero new supply-chain surface for the feature that executes tenant-authored logic on a public repo's product.

| Option | Version checked on npm, 2026-12-07 | Assessment |
| --- | --- | --- |
| In-house Pratt parser and interpreter (**chosen**) | n/a | We own its bugs, so it ships with the corpus, fuzz and conformance vectors above. Revisit if the grammar grows beyond this table. |
| `expr-eval` | 2.0.2, last published 2022-06-17 | **Rejected.** `npm audit` on 2026-12-07 reports a critical advisory set with no fix: prototype pollution (GHSA-8gw3-rxh4-v6jx), unrestricted functions passed to `evaluate` (GHSA-jc85-fpwf-qm7x) and code execution (GHSA-q9v2-7m5w-4693). |
| `jsep` (parser only) | 1.6.0, MIT | A sound parser, but we would still write and secure the interpreter and the whitelist, and its plugin system widens the surface. It saves little. |
| `@marcbachmann/cel-js` (Common Expression Language) | 8.0.0, MIT, zero dependencies, about 227 KB unpacked | Credible: CEL is a specified, non-Turing-complete language (<https://cel.dev/overview/cel-overview>). Its strict int and double typing and map and message model suit service policies more than form designers, a small maintainer base is a risk for a security-critical path, and we would still need civil-date and projection support. Reconsider if the language needs to grow. |
| `json-logic-js` | 2.0.5 | Stores logic as JSON, but it is hard to read in a builder, has no types, and `var` paths walk arbitrary objects. |

### 2.6 Publish-time lint

Publishing runs these checks, and every failure is reported with a path and a code (`FORM_DEFINITION_INVALID`):

1. The document parses against the DSL schema for its `schema` number, within the limits table (section 2.7).
2. Keys: pattern, uniqueness across the definition, no reserved word, lineage rules of section 2.4.1.
3. Every label and message has English and Arabic text.
4. Every expression: parse, type check, budget check, references exist, projections refer to repeating sections, no cycles.
5. `bind`, `audience.parties` and `facts` are valid. A fact refers to a `choice`, `check`, `number` or `date` field. **A free-text field can never be a fact** (section 6.3).
6. `signerPermission` and `workflowTemplateKey` exist (a permission in the spec 01 §3.3 catalogue, a template key registered with the engine). Startup registration fails on a missing permission, as ADR-0014 D1 does.
7. A `signature` field that allows `drawn` also allows `typed` (SC 2.5.7).
8. `sensitivity` is `S0` or `S1` (FD-10). A `computed` field is rejected until its release is enabled (section 1.2).
9. At most one `primaryLocation`, and every `requireGeotag` attachment field is `accept: image`.
10. `commercialScope` is `none` or `contract`. A `contract` form carries a contract reference (section 2.4.7). On a `none` form the lint **rejects money units** (any unit of the money family, and `money` itself in R2) and **fields whose key or label looks like money** (for example `price`, `amount`, `cost`, `rate`, `ipc`, `variation`, in English or Arabic). This is best effort: it backs the author's declaration and cannot prove it.
11. Labels, messages, option names and defaults contain no bidirectional override or isolate characters (section 3.3).

### 2.7 Limits

All values are product defaults (configurable) held in the config module and validated at startup (Standards §3). None is a legal figure.

| Limit | Value |
| --- | --- |
| Definition document | 256 KiB, 500 fields in total, 50 sections, 1 level of repetition |
| Options per choice field | 100 |
| Label, help text, message | 200, 1,000, 300 characters |
| Draft saves per definition per user | 30 per minute (autosave is debounced on the client) |
| Published versions per definition | 500 |
| Answers document per revision | 512 KiB, which is also below the 1 MiB request body limit |
| Rows per repeating section, total rows per submission | 200, 1,000 |
| Text answer | 10,000 characters |
| Attachments per field, per submission | 20, 200 (the document pipeline keeps its own file-size limits) |
| Expression budgets | section 2.5.6 |

Over-limit input is `400 VALIDATION_FAILED` with the limit named in the field error, or `413 PAYLOAD_TOO_LARGE` for the body.

## 3. Validation shared by server and web

### 3.1 Decision: compile our DSL to Zod leaves plus a resolve pass

Options compared:

| Option | For | Against | Verdict |
| --- | --- | --- | --- |
| **A. Our DSL, compiled at load time to Zod leaf schemas plus a deterministic `resolve` pass** | One validator already in both apps. No code generation. Handles visibility, required-when, computed and cross-field rules in one place. Same code on server, web and phone. `z.toJSONSchema()` exports JSON Schema for documentation and later public API (U-13). | We maintain the DSL schema and the resolve pass. | **Chosen** |
| B. JSON Schema as the stored definition, validated with Ajv | Standard format, tooling. | Ajv compiles schemas to code at run time with `new Function`, which a strict content-security policy forbids and which is a code-generation path fed by tenants. JSON Schema cannot express computed fields or bilingual labels, so we would add vocabulary and keep two systems. Ajv 8.20.0 (npm) is otherwise fine. | Rejected |
| C. Zod schemas serialised as definitions | Zod everywhere. | There is no stable serialisation of arbitrary Zod schemas. `z.fromJSONSchema` exists in 4.6.7 but is a JSON Schema reader, so it inherits B's limits. | Rejected |
| D. Server validates, web only renders | Smallest web code. | Contradicts offline (R2) and loses instant feedback. Two behaviours would drift. | Rejected |

**Zod and eval.** Zod 4.6.7 can use `new Function` to speed up object parsing, and it probes whether that is allowed. Its `allowsEval` check is skipped when `z.config({ jitless: true })` is set, so strict-CSP pages do not report a violation (verified in `node_modules/zod/v4/core/util.js`). `@pm/forms` therefore calls `z.config({ jitless: true })` in the web and mobile entry points, and the server may leave the fast path on. The proof of concept ran with `jitless: true`. **The Hermes engine used by React Native is not verified** here and is tested in the R2 spike (section 5.3). Zod docs: <https://zod.dev/json-schema>.

### 3.2 The pipeline

`compile(definition)` returns a `CompiledForm`, memoised by `version_id` (immutable, so the cache never invalidates). Then two pure functions run:

```text
resolve(compiled, values)  ->  { visible: Set<key>, required: Set<key>, computed: Map<key, value>, issues: Issue[] }
validate(compiled, values, mode, refs) -> { ok, values, issues }      mode = 'draft' | 'submit'
```

1. **Strict structure (Zod):** `values` must be an object whose keys are exactly known field keys. Each present value is parsed by its leaf schema (type, range, scale, length, option keys, array bounds, row ids as UUIDs). Unknown keys fail.
2. **Resolve:** compute visibility, then required flags, then computed values in dependency order, then evaluate `rules`.
3. **Hidden values:** a non-empty value for a hidden field is an error (`FIELD_HIDDEN`). The client clears hidden values itself when it hides a field, so a mismatch means a bug or tampering. Nothing is silently dropped.
4. **Mode `draft`:** steps 1 and 3 and the `rules` that do not depend on missing data. Required is not enforced, so a partial form saves.
5. **Mode `submit`:** everything, including required fields, `minRows`, signature freshness and referenced documents being `ready`.
6. **References** (`lbsNodeId`, `drawingPinId`, attachment ids, `signatureEventId`) are checked by the **server only**, through ports, because they need the caller's visibility. The shared package defines their shape and the server adds the lookup (the client may pre-check shape).

**Error mapping** (leader rulings R3 and R4, Standards §4 and §9). **409 is only for the concurrent-change family** (`STALE_VERSION`, `STEP_NOT_OPEN`, `IDEMPOTENCY_IN_PROGRESS`). Every other business rule is `422` with its own stable top-level code:

| Condition | Status and code |
| --- | --- |
| Body fails the structure or a field rule (type, range, length, unknown key, hidden value, missing required at submit, rule violation, limit exceeded) | `400 VALIDATION_FAILED`, with `errors[]` |
| A reference in the body is missing **or** hidden from the caller (`lbsNodeId`, `drawingPinId`, attachment, signature event, host record) | `422 REFERENCE_INVALID`, one code, no distinction between missing and hidden |
| Stale signature (`snapshot_sha256` changed) | `422 FORM_SIGNATURE_STALE` |
| Version retired past grace, revoked, or not published | `422 FORM_VERSION_RETIRED`, `422 FORM_VERSION_REVOKED`, `422 FORM_VERSION_NOT_PUBLISHED` |
| Optimistic check failure (`If-Match` does not match `row_version`, including a field-level draft conflict) | `409 STALE_VERSION`. A field conflict adds a `conflicts[]` extension member with, per key, the server value and the client value |
| Illegal state (edit of a submitted revision, locked draft, host slot locked) | `422 FORM_SUBMISSION_LOCKED` |
| An id in the **path** (or a query string that scopes a read) is missing or hidden | `404 NOT_FOUND`, with no form-specific `*_NOT_FOUND` code (R4) |
| The caller sees the record but lacks the permission | `403 FORBIDDEN` |

Each `errors[]` entry has `path`, `message` and, as **request FR-6** asks, a machine `code` so the web can attach a localised message. Paths use row ids, not positions: `values.lap_tests.<rowId>.lap_mm`, so a reorder does not move the error. Server messages are safe and contain no internals (Standards §4).

### 3.3 Canonical forms

| Kind | Rule |
| --- | --- |
| Numbers | A decimal string matching `^-?[0-9]{1,15}(\.[0-9]{1,6})?$`, at most `scale` decimals, no exponent, no leading `+`, no `-0`. The client accepts Arabic-Indic digits and the Arabic decimal separator when typing and converts them to ASCII before sending, because the web default is Latin digits in both languages (`apps/web/src/i18n/format.ts`). Strings, not JSON numbers, avoid float error (`1.005` times 1000 is not an integer in a double) and make hashes stable. |
| Basis points | `unit: bp`, `scale: 0`, an integer string. 12.5 percent is `"1250"`. |
| Dates | `date` is `YYYY-MM-DD` and is never shifted by a time zone. `datetime` is a UTC instant, whole milliseconds. Rendering and entry use Asia/Dubai, which has no daylight saving. |
| Strings | NFC-normalised, trimmed, no control characters except line breaks, and **no bidirectional override or isolate characters** (U+202A to U+202E and U+2066 to U+2069) in labels, messages and answers. A label that needs mixed-direction text relies on `dir="auto"` and `<bdi>` in the renderer, never on embedded controls. A string with one is `400 VALIDATION_FAILED` (`BIDI_CONTROL`). Plain right-to-left letters and the implicit marks LRM, RLM and ALM stay allowed. |
| Hashing | `snapshot_sha256` and `answers_hash` are SHA-256 over the JSON Canonicalization Scheme, RFC 8785 (<https://www.rfc-editor.org/rfc/rfc8785>): sorted keys, no insignificant whitespace. Because numbers are strings, there is no number-formatting ambiguity. ADR-0013 D3 already fixes one shared canonicaliser in `packages/contracts` with a test vector. `@pm/forms` must not import `packages/contracts` (contracts imports forms types), so the canonicaliser is **passed in** to the hashing function, and the forms conformance vectors include the ADR-0013 vector to prove both agree (request FR-6). |

### 3.4 Shared conformance vectors

`@pm/forms` ships a directory of JSON vectors: a definition, answers, and the expected `resolve` and `validate` result, including every hostile and edge case above. The API, the web app and (in R2) the mobile app **run the same vectors in their own test suites**. A divergence between client and server is then a failing test, not a production incident.

## 4. Submissions storage

### 4.1 Options

| Option | For | Against | Verdict |
| --- | --- | --- | --- |
| Typed columns per form (DDL when a form changes) | Fast queries, strong typing. | Tenants edit forms daily. DDL per edit is unsafe on a shared database, breaks expand and contract (Standards §8) and multiplies migrations per client deployment (L-031). | Rejected |
| **JSONB `answers` with a schema version, plus a derived typed index table** (chosen) | No DDL per form. Immutable answers are the single source of truth. The index serves reporting and filtering with ordinary btree indexes and planner statistics. It can be rebuilt. | Writes a second set of rows on submit. | **Chosen** |
| JSONB only, GIN-indexed | Simple. | GIN does not serve ranges, sorts or aggregates. ADR-0016 measured GIN indexes going unused under forced RLS for non-leakproof operators (its findings F8 to F10, for text search and trigram). **Whether `jsonb @>` behaves the same is not verified here** and is measured in FS-4. | Rejected as the reporting path. JSONB stays the storage. |
| EAV only (no JSONB) | Queryable. | Re-assembling a form for display and hashing is awkward, and an index is not the legal record. | Rejected |

PostgreSQL documents the JSONB type and its indexing trade-offs at <https://www.postgresql.org/docs/16/datatype-json.html>.

### 4.2 Tables

**`form_submission`** (class GRT, one row per logical submission):

| Column | Notes |
| --- | --- |
| `id`, `tenant_id`, `project_id`, `owner_org_id`, envelope columns | `owner_org_id` is the filling organisation. Composite foreign keys start with `tenant_id` |
| `definition_id`, `version_id` | The pinned version. Composite foreign key `(tenant_id, version_id)` |
| `host_type`, `host_id`, `slot` | All null (standalone) or all set (embedded). `CHECK` for that. Unique `(tenant_id, host_type, host_id, slot)` for embedded |
| `client_id` | The client-chosen UUID of a create (offline devices generate it). **Unique per `(tenant_id, created_by, client_id)`**, never a primary key, so a client-chosen value that equals a hidden row of another user cannot collide with it and a create always looks like "new" (the server's own `id` is generated by the server). A replay of the same user's `client_id` is the idempotent replay of ruling R6 |
| `ref` | `FRM-<project>-<seq>`, standalone only, assigned **at submit** through `NumberingService.allocateNumber` (spec 01 numbering rule, design 02 §2.2, ruling R8). Drafts show `DRAFT-<first 8 id chars>` |
| `client_ref` | The temporary number an offline device showed (OFF-8), returned with the final number |
| `status` | `draft`, `submitted`, `in_review`, `returned`, `approved`, `recorded`, `withdrawn` (standalone) or `draft`, `submitted`, `locked` (embedded). `CHECK` list |
| `current_revision_no` | 0 while the first revision is a draft |
| `draft_values` | JSONB, the mutable draft answers (null once submitted and until reopened) |
| `draft_field_rev` | JSONB map from field key (or `key/rowId/field`) to the `row_version` at which it last changed, for field-level merge (section 5.3) |
| `locked_snapshot_sha256`, `locked_row_version` | Set while the draft is locked for signing (section 2.4.5), null otherwise |
| `location_id` | The `primaryLocation` field's `lbsNodeId`, for filters and My Work, typed and indexed |
| `submitted_at`, `submitted_by` | Last submit |
| `row_version` | Optimistic concurrency |

**`form_submission_revision`** (class GRT, **append-only**: the application role has `INSERT` and `SELECT` only, a trigger rejects `UPDATE` and `DELETE`, like `workflow_decision` in ADR-0014 D3):

| Column | Notes |
| --- | --- |
| `id`, `tenant_id`, `project_id`, `submission_id`, `revision_no` | Unique `(tenant_id, submission_id, revision_no)`. Revision n is the engine cycle n for routed submissions |
| `version_id` | The version this revision used (a returned form that was rebased can use a newer one) |
| `answers` | JSONB `{ "schema": 1, "values": {...} }`, validated with mode `submit` |
| `dsl_schema`, `engine_semver` | The DSL number and the expression-engine version used, so an old revision can always be re-evaluated with the semantics it was written under |
| `snapshot_sha256`, `answers_hash` | The digest of the signed snapshot, and of the whole answers document with signature ids (section 2.4.5 and 3.3) |
| `submitted_by`, `acting_for`, `submitted_at`, `captured_at`, `clock_skew_flag` | Device capture time versus server time. The server time is authoritative |

**`form_answer_index`** (class GRT child, derived, `reportable` fields only): `tenant_id`, `project_id`, `submission_id`, `revision_no`, `definition_id`, `version_id`, `field_key`, `row_id` (nullable), `value_key` (choice option or check value), `value_num` (numeric), `value_date`, `value_ts`, `value_text` (short text only, at most 200 characters, for `searchable` and `reportable` text). Multi-select choices write one row per option. Only the **latest submitted revision** of each submission is indexed. History is read from `form_submission_revision`. Indexes: `(tenant_id, project_id, definition_id, field_key, value_key)`, `(tenant_id, project_id, field_key, value_num) WHERE value_num IS NOT NULL`, `(tenant_id, project_id, field_key, value_date) WHERE value_date IS NOT NULL`, and `(tenant_id, submission_id)` for the foreign key (Standards §8).

The index is written **in the submitting transaction**, in the same statement batch as the revision, so a report never disagrees with the legal record. A rebuild job (`reindex(definition)`) regenerates it from revisions, idempotently, after a change to the index shape.

**Attachments of a submitted revision are locked.** Once a revision exists, the `attachment_link` rows of that revision cannot be unlinked or re-slotted. The attachments module checks a lock flag the forms module sets in the submitting transaction (request FR-2), so a signed or approved record cannot lose its evidence. Adding more attachments to a closed record follows the attachments rules, not this lock.

**Table registry.** Every table above is declared with its class. The GRT children name their parent (`form_submission`) so the restrictive policy checks the parent's grant, which is the registry dependency design 02 §9.3 (D-2) already asks the tenancy slice for. A GRT table needs the deferred constraint trigger that fails the commit when a record has no `originator` grant (Amendment 2), and `form_submission` gets it.

**Grants.** A submission is created with an `originator` grant for the filling organisation through the tenancy grant function (design 02 §2.1 `grantRecordParty`, the name belongs to the tenancy slice). A routed submission's step assignees get `reviewer` grants from the workflow hook (section 6.2). An organisation-private form (definition `visibility` absent) is simply a submission with no other grants. Forms never write `record_party_grant` directly.

### 4.3 Indexing, reporting and dashboards

**Reporting path.** U-10 dashboards and spec 04's KPIs need results such as the pass rate of item `cover_ok` over a month, failed items per trade, open submissions by age, and turnaround. They go through a read port:

```text
FormsReadPort.aggregate({
  projectId, definitionKey,                       // all versions of the key are included
  groupBy: [{ field } | { bucket: 'day' | 'week' | 'month', on: 'submitted_at' }],
  measure: 'count' | { fn: 'sum' | 'avg' | 'min' | 'max', field },
  filters: [{ field, op: 'eq' | 'in' | 'gte' | 'lte', value }],
  limit
})
```

It reads `form_answer_index` joined to `form_submission` **under the caller's RLS context** (a normal request, never a definer function), so a subcontractor's dashboard counts only what the subcontractor may see. Only `reportable` fields can be named, the field set per call is allow-listed against the version's definition, and `limit` has a hard maximum. Because the index is keyed by **field key**, a field kept across versions aggregates continuously, which is exactly what the key-stability rule (section 2.4.1) is for.

**Dashboards.** Spec 01 §9 owns dashboards. Forms provides the port, plus these canned metrics for R1: submissions by status and age, pass rate per `check` field, failed-item counts, and submit-to-approval turnaround. Widgets store a saved aggregate query, never data.

**Contract-scoped forms are not aggregated.** A `commercialScope: contract` form (section 2.4.7) is excluded from `FormsReadPort.aggregate` and from dashboards until the CON policy lands. The test for it is the consultant's dashboard, which must count no contract-scoped rows.

**Performance gate.** The index table grows by (reportable fields) per submission. A 40-item WIR adds about 40 rows, so a tenant with 100,000 WIRs holds about 4 million rows. FS-4 measures the aggregate queries with `EXPLAIN (ANALYZE)` on a seeded dataset with the party policy on (the same gate ADR-0005 Amendment 2 sets), and decides between a covering index and monthly partitions with evidence.

### 4.4 Search

Each searchable submission registers with the search module (ADR-0016) like any record type: outbox event types plus a projection function returning a `SearchableRecord` (title from the definition title and `ref`, `ref`, status, location path, and the S0 or S1 text of fields flagged `searchable`). **Never indexed:** `check` notes by default, any field of class S2 to S4 (none exist in R1), signatures, attachment ids. Attachment text arrives through the documents pipeline. ADR-0016 puts the policy in the query path, so a hit is shown only if the caller may open the submission.

The search projection of a `contract` form is **not registered** until the CON policy lands (ADR-0016 keeps CON records out of the index and fails a registration that does otherwise).

### 4.5 When a definition changes

Published versions never change, and a submission keeps the version it used (AC-45). This table says what happens to each kind of change:

| Change in a new version | Effect on old submissions | Effect on reports | Rule |
| --- | --- | --- | --- |
| Add an optional field or section | None. Old answers simply lack it | The field exists from the new version on | Allowed |
| Add a required field | None for submitted revisions. A draft pinned to the old version is unaffected until rebased | New field has no history | Allowed |
| Relabel, reorder, change help text | None. Old submissions render with **their own version's** labels | None, keys are the identity | Allowed |
| Tighten or loosen a limit or rule | None. Each submission was valid under its own version | None | Allowed |
| Remove a field or section | None. Its answers stay in old revisions | History stays under the key. New submissions have none | Allowed. The key may not be reused with another meaning |
| Add an option | None | New option appears from then on | Allowed |
| Remove an option | None. Mark it `retired: true` so old answers stay valid | History stays | Allowed as `retired` only |
| Change a field's type or an option's meaning | n/a | Would corrupt aggregation | **Rejected at publish.** Use a new key |

**Rebase** is the only migration, and it applies to **drafts**, never to submitted revisions. `POST /v1/projects/{projectId}/form-submissions/{id}/rebase` with a target version copies answers by key where the key and the type match, lists the keys it dropped and the new required fields still empty, and asks the user to confirm. A submitted revision is never rewritten, because the hash, the signatures and the approval pinned it. A **returned** submission opens revision n+1 on the version the cycle uses (embedded forms follow the host's choice, standalone ones follow the engine's per-cycle pinning in ADR-0014 D3), and the user may rebase it before resubmitting. When a version is revoked, rebase is the way out.

**Data fixes** are new revisions, never edits. An administrator cannot rewrite a submitted answer.

## 5. Rendering and the offline path

### 5.1 Web renderer

The renderer lives in `apps/web/src/features/forms/` and is a **route-level chunk** (lazy loaded), because the web bundle is at 171 KB of the 200 KB gzip budget (Standards §10, `apps/web/scripts/check-bundle-budget.mjs`). `signature_pad` (5.1.8, MIT, 479 KB unpacked on npm) is **dynamically imported** the first time a signature field gets focus, so it never weighs on the initial or the forms-list chunk. Its README could not be fetched from this container (GitHub returned 403 through the proxy), so only its version and licence were verified on npm. Its API use is confirmed in FS-6.

**State.** A reducer keeps `values`, and `resolve()` runs on change (memoised per field through context selectors, so typing in one field does not re-render 500). No form library is used. `react-hook-form` 7.93.0 is excellent for plain schemas, but here visibility, required-when, computed values and rules come from our resolve pass, so it would be a second state machine fed by the first. A form library can be reconsidered if the reducer proves slow (budget: input latency within INP 200 ms on a 500-field form, measured in FS-6).

**Field components** are a registry keyed by type. All render native controls:

| Concern | Requirement (WCAG 2.2 AA, Standards §10) |
| --- | --- |
| Labels and help | Every control has a `<label>`. Help text is linked with `aria-describedby`. A `check` and a multi-choice use `<fieldset>` and `<legend>` with radio and checkbox inputs |
| Errors | Inline error linked with `aria-describedby` and `aria-invalid`, plus an **error summary** at the top whose links move focus to the field (SC 3.3.1 error identification, 3.3.3 error suggestion). The summary is announced through a live region (SC 4.1.3 status messages) |
| Conditional reveal | A newly shown field is announced politely and focus does **not** move |
| Repeating sections | Add and remove buttons with descriptive names (for example "Remove row 3: member A12"), focus moves to the new row's first field, a live region announces "row added" |
| Targets and keyboard | Targets are at least 24 by 24 CSS pixels (SC 2.5.8). Everything is keyboard operable, with a visible focus ring from the design tokens. Dragging is never the only way to reorder, so a row has move up and move down buttons (SC 2.5.7) |
| Signature | The drawn pad has a typed alternative (section 2.4.5). The pad canvas has a text alternative stating whether a signature is present |
| Reduced motion, colour | Honour `prefers-reduced-motion` and colour-scheme tokens. Pass or fail is never colour alone. It has an icon and a word |
| Loading, empty, error | Every view has all three states with a retry (Standards §10) |

**Right-to-left and Arabic.** Labels come from the definition's `ar` text when the UI language is Arabic. The renderer uses **logical CSS properties only**, enforced by the repo's `check-physical-direction.mjs` lint. Free-text inputs use `dir="auto"`. Values that are always left-to-right (numbers, reference codes, identifiers) sit in `<bdi>` or `dir="ltr"` so mixed text does not scramble. Digits follow the repo formatters (Latin by default, Arabic-Indic opt-in, `apps/web/src/i18n/format.ts`), and number inputs accept either set and normalise to ASCII (section 3.3). Dates and times show in Asia/Dubai through the shared formatters, never `toLocaleString` ad hoc.

**Builder (R1 basic).** A list-based editor: add, remove and reorder sections and fields, set required and visibility, edit bilingual labels side by side, and a live preview that runs the real renderer and `resolve()`. It edits a `form_version_draft` with `row_version` and calls `lint` on every save so errors appear while authoring. A drag-and-drop canvas and a visual condition builder are R2. Expressions are typed in a small field with the function list beside it, and a "check expression" button shows the parse result and the budget used.

### 5.2 Print and PDF

A submission prints through the document-generation service (ADR-0017, PR #60). The print job declares `commercialScope` from the definition, so a `contract` form's rendition is a CON object. Forms supplies a **typed render model** (resolved labels in the chosen language, formatted values, attachment thumbnails, signature images) and no HTML. The generation service owns escaping, fonts and bidi. This design does not depend on its choices.

### 5.3 Offline and mobile (R2), designed in now

Requirements are OFF-1 to OFF-8 (spec 01 §8.10) and L-041: forms work offline, with queued submission and idempotency. R1 is online-only (spec 04 §13.2 question 4), but R1's API and data model are shaped so R2 adds a transport, not a redesign.

**Definitions cache forever.** A published version is immutable, so `GET /v1/form-versions/{id}` is served with a strong `ETag` (its SHA-256) and `Cache-Control: private, immutable`. The device keeps every version it has pinned. `GET /v1/projects/{projectId}/forms?changedSince=` returns only the small index (key, version id, status, etag) so the device learns about newer, retired and revoked versions (OFF-2).

**Compile on the device.** `@pm/forms` runs unchanged in the Expo app, including `resolve()`, so conditional logic, computed values and validation work with no network. `z.config({ jitless: true })` is set at app start. Hermes' behaviour with the validator and the interpreter is **an R2 spike item** (acceptance: the shared conformance vectors pass on a device, and the 5 ms p95 budget holds).

**Drafts and field-level merge (OFF-6).** The API for edits is a patch of **fields**, not the whole document:

```text
PATCH /v1/projects/{projectId}/form-submissions/{id}/draft
If-Match: "12"
{ "set":    { "cover_ok": {...}, "lap_tests/<rowId>/lap_mm": "480" },
  "remove": ["lap_tests/<rowId>"] }
```

The row version the client based its edit on travels **only in `If-Match`** (ruling R2: no version fields in request bodies, responses carry `rowVersion` and an `ETag`). The server compares each touched key with `draft_field_rev`. Keys changed since that version by someone else conflict, all others merge and the response returns the new `rowVersion`. A conflict returns `409 STALE_VERSION` with a `conflicts[]` member that lists, per conflicting key, the server value and the client value, so the UI can ask the user to choose (OFF-6: overlapping edits show both values). Rows merge by `rowId`, so two devices adding rows to the same list both keep their rows. **Computed fields are never merged**, they are recomputed.

**Command queue.** Each offline action is a queued command with a client-generated `Idempotency-Key`: create, patch, lock, submit. Commands replay in order, survive restart and reboot (OFF-3), and report progress and errors (OFF-4). Idempotency uses the **one platform store** (`docs/api/conventions.md`, PR #71, ruling R6):

- scope is `(tenant_id, user_id, key)`, where `user_id` is the tenant-scoped user from the session and never the global identity;
- the fingerprint is the method, the route template and the body hash, and a different fingerprint under the same key is `422 IDEMPOTENCY_KEY_REUSED`;
- **only 2xx responses are stored and replayed**, so a 4xx is evaluated again on every retry (a draft that failed validation can be fixed and resent under the same key);
- the order is authenticate, authorise, replay lookup, then state checks;
- a concurrent duplicate waits on the unique index under a bounded `lock_timeout` and, if that expires, gets `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After`.

Create is also made idempotent by the client-chosen `clientId` (section 4.2).

**Attachments first.** A photo captured offline is stored locally and the answer holds a placeholder `local:<uuid>`. Upload is chunked and resumable (OFF-5, ADR-0007), and the queue rewrites placeholders to `document_version` ids when `confirm` succeeds. A `submit` command waits for the uploads it references and for any signature step. The server re-checks that every referenced document is `ready`.

**Signatures offline.** There is **no offline signing in R1 or R2**. A form that needs a signature can be filled and saved offline, and on sync the user locks it and signs with a **fresh step-up online** (section 2.4.5). The queued `submit` waits for that and the UI says so. A signature taken at sync is never created with a device time (device time is metadata only, PR #72).

**On sync the server decides.** It re-validates with mode `submit` against the pinned version. A revoked version returns `422 FORM_VERSION_REVOKED` and the app offers **rebase** onto the current version. A retired version still submits within the grace period (30 days, longer than the 7-day offline requirement). If the host record changed while offline, the host guard returns `422 FORM_SUBMISSION_LOCKED` and the user sees the OFF-7 options: discard or copy to a new draft. Numbers are assigned on sync, and the response maps `client_ref` to `ref` (OFF-8). Device capture time is stored beside the server time, and a large difference sets `clock_skew_flag` (default 10 minutes), because a device clock is untrusted evidence (U-18).

**Local storage** is chosen by the R2 spike ADR (ADR-0004). The requirement from this design is that drafts and queued attachments are encrypted at rest on the device and cleared on sign-out or remote wipe, since a lost phone carries project records.

## 6. Permissions, workflow, audit, export

### 6.1 Permissions

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

Spec 01 §3.3 defines `form_template` (`view`, `create`, `edit`, `publish`) and `form_submission` (`view`, `create`, `submit`, `approve`), both R1. This design needs a few more actions (request FR-1, section 8.4). Authorisation is by the policy service on every request, deny by default, object-level (Standards §7):

| Operation | Permission | Notes |
| --- | --- | --- |
| List and read published definitions for a project | `form_template:view` plus participation, and the party is in `audience.parties` | A subcontractor sees only forms its party may fill |
| Create and edit a draft | `form_template:create`, `form_template:edit` | Tenant-wide templates need tenant scope, an override needs project scope |
| Publish | `form_template:publish` | `critical` forms need a different publisher than the last editor |
| Retire or revoke | `form_template:retire` (new) | Reason mandatory, audited |
| Create a submission | `form_submission:create` | Plus the party ceiling and ABAC scope (project, discipline, location) |
| Edit a draft | `form_submission:edit` (new) | Own organisation's drafts. Embedded forms also pass the **host guard** |
| Submit | `form_submission:submit` | |
| View a submission | `form_submission:view` and a grant | Grant-based (class GRT) |
| Decide a routed submission | `form_submission:approve` | Through the engine's step permission (ADR-0014 D1) |
| Export | `form_submission:export` (new) | Section 6.5 |
| Withdraw | `form_submission:withdraw` (new) | Author, until closed |

**Embedded forms and the host guard.** An embedded submission is authorised twice: by the forms policy and by the **host module's guard**, registered at boot:

```text
registerFormHost({
  hostType: 'wir',
  slots: [{ key: 'requester', definitionKeys: [...], fillPermission: 'wir:create' },
          { key: 'inspector', definitionKeys: [...], fillPermission: 'wir:inspect' }],
  guard: (actor, hostRef, slot, op) => allow | { deny: reason }   // reads host state
})
```

The host decides whether a slot is editable in the host's current state (for a WIR, the requester's slot locks once the WIR is `Scheduled`, and the inspector may not be the requester: spec 04 R-8 and R-54). It also supplies resource attributes (project, organisation, discipline, location) for the policy call. A denial is `422 FORM_SUBMISSION_LOCKED` when the caller may act but the state forbids it, and `404` when the caller may not know the host exists.

### 6.2 Workflow binding (ADR-0014)

**Embedded.** The host's state machine drives. The host's own transition **calls the forms port inside its transaction**, which is how the host stays consistent with its checklist:

```text
FormsPort.submitSlot(tx, { hostRef, slot, actor, idempotencyKey })
   -> validates mode 'submit', creates the immutable revision, writes the index, audits,
      returns { revisionId, contentHash, facts }
```

The WIR's `Draft -> Submitted` transition calls it for the requester slot, `Scheduled -> Inspected` for the inspector slot. If validation fails the host transition fails with `VALIDATION_FAILED` and nothing changes (spec 04 R-7, AC-6). The host stores `revisionId` and `contentHash` with its own record. A host that returns a record to its author calls `FormsPort.reopenSlot(tx, ...)`, which opens revision n+1 from the last answers (a returned WIR becomes `Draft` with its checklist editable again).

**Standalone, no workflow.** `bind.workflowTemplateKey` absent: submit moves the submission to `recorded`. It is a signed, immutable record with no approval, which is right for many checklists.

**Standalone, with a workflow.** The forms module registers the record type `form_submission` with the engine at boot (`registerRecordType`, ADR-0014 D1) and starts and resubmits through the engine port in the submitting transaction.

| Engine concept | Forms mapping |
| --- | --- |
| `templateKey` | The system key `01.form_submission` (a one-step review) by default. A definition may name another key, for example one a tenant cloned and edited with `workflow_template:*`. **Request FR-3** asks the engine to allow tenant-defined keys under a registered record type |
| `facts` | `formKey`, `formVersion`, and the fields the definition lists in `facts`, as flat keys `f_<field key>` with string, number or boolean values, at most 20 facts of at most 64 characters. The engine's `when` conditions can then route on them, for example a high risk rating adds a step. **Request FR-3** also asks for a dynamic-key facts schema |
| Cycle n | Revision n. The revision row is created **before** `start` or `resubmit` and the unique `(submission, revision_no)` keeps the two aligned (design 02 §4.3) |
| `RecordStateHandler` | Sets `in_review`, `returned`, `approved` and `withdrawn` on the submission inside the engine's transaction. Grants the step's organisation `reviewer`. Idempotent and never calls the engine's write API. It needs `onStepOpened` and `onStepDecided` hooks (design 02 request ER-6) |
| Decision `form_data` | The decision body of ADR-0014 D1 has an untyped `form_data` and a `signatureEventId`. Forms asks that `form_data` be a **reference to a `form_submission` id** (a reviewer's own checklist, validated by the forms module through `FormsPort.assertSubmitted`) and never a payload, so the engine stays free of module data (Q-9). **Request FR-3.** R1 builds the standalone single-step review only. Reviewer-filled step forms are R2 |
| Work items | The engine's `work_item` rows serve the reviewer. The author's returned form appears through the engine's `awaiting_resubmission` ball in court |
| Facts hygiene | Facts are ids, enums, numbers and booleans, size capped, never free text or personal data (ADR-0014 D1, thin events) |

`workflow.returned` with `rejected` or `revise_and_resubmit` leaves the submission editable as revision n+1. `workflow.closed` with `approved`, `approved_with_comments` or `noted` ends it, and `withdrawn` ends it from the author's side.

### 6.3 Facts and the thin-event rule

Free text never leaves the forms module in an event or a fact. A field flagged `fact: true` must be a `choice`, `check`, `number` or `date`. The lint enforces it. Events (section 8.2) carry ids, status and the declared facts only (ADR-0013 thin events). A consumer that needs more reads through the forms port under its own policy.

### 6.4 Audit

The audit service records identifiers and hashes only, never answer values (spec 01 R-37, threat model D-14). Calls are inside the business transaction, and a failed audit write aborts it (Standards §4, ADR-0014 Q-10).

| Event | When | Content |
| --- | --- | --- |
| `form.version_published` | Publish | Definition and version ids, scope, `derived_from`, document hash |
| `form.version_retired`, `form.version_revoked` | Retire or revoke | Version id, reason code |
| `form.submission_created` | First save | Submission id, definition and version ids, host reference |
| `form.submission_submitted` | Submit | Submission, revision number, `snapshot_sha256`, `answers_hash`, version id, actor, `acting_for` |
| `form.submission_reopened`, `form.submission_withdrawn` | Return and withdraw | Ids, revision number, actor |
| `form.draft_rebased` | Rebase | From and to version ids, count of dropped keys |
| `form.export_requested` | Export | Definition id, filter hash, row count, format, actor |
| `form.denied` | Policy denial | Decision inputs only, never the record (ADR-0014 D6) |

Draft autosaves are **not** audited event by event. They emit metrics and structured logs (request id, submission id, field count, duration, never values).

### 6.5 Export and formula injection

Exports go through the reports module (`export` action, spec 01 §9). Forms supplies **typed rows**: each cell has a declared kind (`number`, `date`, `datetime`, `key`, `text`, `bool`), and labels come from the pinned version. The writers must follow these rules:

1. **Classify by field type, never by content.** Number, date, datetime, boolean and choice-key cells are written from the typed canonical value (a CSV `-5` or an XLSX number cell). A negative number is therefore never mangled.
2. **Neutralise every text cell**, including labels, notes and option names. A text value whose first character is `=`, `+`, `-`, `@`, tab (`0x09`) or carriage return (`0x0D`), or that begins with whitespace followed by one of those, is written with a leading single quote `'`, and in CSV also quoted. This is the OWASP guidance for CSV injection (<https://owasp.org/www-community/attacks/CSV_Injection>).
3. **XLSX text is written as a string cell** (shared or inline string), **never as a formula element**, so Excel does not evaluate it. The writer's API must make "formula" an explicit separate call that the export code never uses.
4. CSV is UTF-8 with a byte-order mark so Excel reads Arabic, uses `\r\n` and double-quote escaping, and has a header row from the pinned version's labels in the requested language.
5. Test vectors: every OWASP payload class and `=HYPERLINK(...)`, `=cmd|' /C calc'!A0`, `@SUM(1+1)`, `+1+1`, `-2+3`, a leading tab and carriage return, an Arabic value starting with a bidi control followed by `=`, and a 32,767-character cell. The test opens the XLSX and asserts that no cell contains `<f>`, and asserts every CSV text cell begins with a safe character.
6. **Exports of a `contract` form are refused until the CON policy lands** (`422 EXPORT_NOT_AVAILABLE`, fail closed, like search and aggregates). After it lands they are CON document jobs: ADR-0017 `commercialScope: contract` through the `contract_document_job` sibling, with the contract-party check on every row. Export is bounded (rows, columns, time) and runs as an idempotent background job with a signed, short-lived download URL and an audit entry. A submission's **attachments** are exported only as references or a bundle through the documents module, with its own permission.

The XLSX library is the reports module's choice. This design does not propose one. It states only the requirements above.

## 7. Security

A short STRIDE-style threat model for the feature, as Standards §7 requires for multi-tenancy features. Threat IDs here are `FT-n` and extend `docs/security/threat-model.md` without reusing its numbers.

| ID | Threat | Mitigation | Test |
| --- | --- | --- | --- |
| FT-1 | **Script execution through a definition** (an expression, a label, a rule) | No `eval`, `Function`, `vm`, dynamic import or `require` in `@pm/forms`. Closed grammar and function whitelist. Map-based name lookup, so prototype names are unknown names (section 2.5.7). Budgets. Publish-time checks | Hostile corpus, fuzz, source scan, canary on `Object.prototype` |
| FT-2 | **HTML or script injection through labels, help text, notes, answers** (stored XSS) and **bidi spoofing** | Labels and answers are plain text, never parsed as Markdown or HTML. The web renders them as React text nodes. `dangerouslySetInnerHTML`, `innerHTML` and `insertAdjacentHTML` are banned in `features/forms` by ESLint. The strict CSP of Standards §7 applies. The PDF service gets typed data, not markup. Exports neutralise formulas (section 6.5). **Bidirectional override and isolate characters (U+202A to U+202E, U+2066 to U+2069) are rejected** in labels and answers, so a value cannot visually reorder neighbouring text | A test renders `<img src=x onerror=...>` and `javascript:` strings in every label and answer and asserts they appear as text. A vector with each rejected control. Lint rule test |
| FT-3 | **Regular-expression denial of service** | No tenant-supplied regular expressions. `format` is a closed set. Our own patterns are anchored, bounded and run after the length check | Pattern table review, adversarial-length tests |
| FT-4 | **Resource exhaustion**: a huge definition, answer, expression, row count or publish and autosave flood | Limits (section 2.7) and budgets (section 2.5.6), body limit, per-user and per-tenant rate limits, bounded repeater and list sizes, expression step ceilings | Limit tests at the boundary and one past it, a load test of autosave |
| FT-5 | **Prototype pollution and key smuggling** | `values` is strict, unknown keys fail. Keys `__proto__`, `constructor` and `prototype` are rejected in definitions and in answers. Parsed JSON is copied into `Map`s or null-prototype objects before use, never merged with `Object.assign` or spread into a normal object | Vector with `JSON.parse('{"__proto__":{...}}')`, assert `({}).polluted === undefined` |
| FT-6 | **Cross-tenant and cross-party leakage (IDOR)** | RLS on every table, GRT policy plus grants, object-level policy checks, `404` for hidden records, `REFERENCE_INVALID` with no missing-versus-hidden hint, the index and reporting port read under the caller's RLS context | The RLS fitness test (the registry), cross-tenant and cross-party tests for every endpoint, a report test where a subcontractor must not count a rival's rows |
| FT-7 | **Weakening a safety checklist by editing the form** | Publish permission, a different publisher for `critical` forms, immutable versions, audit of every publish, revoke with reason, diff view of the two versions in the builder | Four-eyes test, immutability trigger test |
| FT-8 | **Tampering after submit** | Immutable revisions (no `UPDATE`, no `DELETE`), content and answer hashes, signatures bound to the content hash, hash-chained audit | Trigger tests, hash vectors, signature-stale test |
| FT-9 | **Spoofed computed or hidden values from a modified client** | The server recomputes computed fields, and rejects values for hidden fields and unknown keys. Server validation is authoritative | Vectors where a tampered client sends wrong computed values |
| FT-10 | **Replay and duplicate submission** (offline retries, double taps) | The platform idempotency store (ruling R6: scope `(tenant_id, user_id, key)`, fingerprint check, 2xx only, bounded wait then `409 IDEMPOTENCY_IN_PROGRESS`), the per-user `clientId` on create, unique constraints, `STALE_VERSION`. A client-chosen id that matches a hidden row looks exactly like a new create | Concurrency test with 20 parallel submits of one key, a colliding `clientId` from another user, real PostgreSQL (CI) |
| FT-11 | **Formula injection in exports** | Section 6.5 | Payload corpus test on CSV and XLSX output |
| FT-12 | **Forged signature or signature reuse** | Challenge-and-commit (PR #72): the signatures module owns the challenge, step-up and evidence, forms supplies the locked snapshot through `SignableRecordPort.load(recordRef, expectedVersion, actor)`. Submit checks that each signature's subject digest equals the digest of the snapshot it stores, the signer's permission and party, and that the event is unused | Stale, reused and wrong-signer tests, a test that the stored revision equals the signed snapshot byte for byte |
| FT-13 | **Personal or commercial data in free text** (a user types an Emirates ID into a note) | R1 forms are S0 and S1 only by design. Definitions warn authors in the builder not to ask for identity or wage data. Logs never include answer values. Search indexes only `searchable` fields. A tenant policy and training, not detection, is the control. Detection (pattern scanning) is a later option, not claimed | Log redaction test (values never in logs), search projection test |
| FT-14 | **Lost or shared device holding offline drafts** (R2) | Encrypted local store, cleared on sign-out and remote wipe, the sign-on rules of ADR-0010 and ADR-0011 | R2 spike acceptance |
| FT-15 | **Supply chain** | Zero runtime dependencies beyond `zod` in `@pm/forms`. `signature_pad` is loaded lazily and pinned. Lockfile, audit and dependency updates as in Standards §7 | CI audit |
| FT-16 | **A price leaks through a non-contract form** (L-039, ruling R7) | `commercialScope: none` is the default and the lint rejects money units and money-named fields. A `contract` form lives in CON tables, is excluded from search and aggregates until the CON policy lands, and its events are CON events. Embedded forms inherit the host's class. Free text on a `none` form is the author's responsibility and is called out in the builder | Test that a consultant's dashboard counts no contract-scoped rows, startup test that a mismatched host class fails, lint vectors for money-named fields in English and Arabic |

## 8. Data model summary, API, events, requests

### 8.1 API

Resource-oriented, versioned `/v1`, camelCase JSON, paginated lists with a hard maximum, `Idempotency-Key` on unsafe operations, Problem Details errors with `requestId`. The OpenAPI document is the contract (`packages/contracts`). The table is thin by design.

| Method and path | Purpose | Permission |
| --- | --- | --- |
| `GET /v1/form-definitions` | List tenant-level definitions visible to the caller (tenant-owned configuration, not project-owned) | `form_template:view` |
| `POST /v1/form-definitions` | Create a definition with its first draft (or clone a system or tenant version) | `form_template:create` |
| `GET /v1/form-definitions/{id}/draft`, `PUT ...` | Read and replace the draft (`If-Match`) | `form_template:edit` |
| `POST /v1/form-definitions/{id}/lint` | Run the publish checks without publishing | `form_template:edit` |
| `POST /v1/form-definitions/{id}/versions` | Publish the draft (`Idempotency-Key`) | `form_template:publish` |
| `POST /v1/form-versions/{id}/retire`, `.../revoke` | Retire or revoke with a reason | `form_template:retire` |
| `GET /v1/form-versions/{id}` | One immutable version (cacheable, section 5.3) | `form_template:view` |
| `POST /v1/projects/{projectId}/form-definitions/{id}/overrides` | Create a project override draft from a version | `form_template:create` |
| `GET /v1/projects/{projectId}/forms` | Forms a project can use, resolved versions, `changedSince` | `form_template:view` |
| `POST /v1/projects/{projectId}/form-submissions` | Create a draft (body: `definitionKey` for standalone, or `host` and `slot` for embedded, `clientId`, `contractId` for a contract form) | `form_submission:create` |
| `GET /v1/projects/{projectId}/form-submissions` | Filtered list (definition, status, location, date, typed filters on `reportable` fields). Keyset pagination | `form_submission:view` |
| `GET /v1/projects/{projectId}/form-submissions/{id}` | Header, current draft or revision, grants-filtered. Response has `rowVersion` and an `ETag` | `form_submission:view` |
| `PATCH /v1/projects/{projectId}/form-submissions/{id}/draft` | Field-level patch (`If-Match`, section 5.3) | `form_submission:edit` |
| `POST /v1/projects/{projectId}/form-submissions/{id}/lock`, `.../unlock` | Lock the draft for signing and return the snapshot digest, or unlock (section 2.4.5) | `form_submission:edit` |
| `POST /v1/projects/{projectId}/form-submissions/{id}/submit` | Submit (`Idempotency-Key`), standalone only. Embedded submit is the host's transition | `form_submission:submit` |
| `POST /v1/projects/{projectId}/form-submissions/{id}/rebase` | Rebase a draft onto another version | `form_submission:edit` |
| `POST /v1/projects/{projectId}/form-submissions/{id}/withdraw` | Withdraw | `form_submission:withdraw` |
| `GET /v1/projects/{projectId}/form-submissions/{id}/revisions` | Revision history | `form_submission:view` |
| `POST /v1/projects/{projectId}/form-exports` | Start an export job | `form_submission:export` |

Request and response JSON is camelCase (`projectId`, `rowVersion`, `lbsNodeId`), database columns are snake_case (ruling R1). Optimistic concurrency uses `If-Match` with `row_version`, never a body field (R2).

Decisions on a routed submission use the engine's endpoint, project-scoped like every project-owned route (ruling R5): `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions`. There is no forms decision endpoint. The module-facing port (`FormsPort`: `createSlot`, `submitSlot`, `reopenSlot`, `assertSubmitted`, `registerFormHost`) and `FormsReadPort` are TypeScript ports (ADR-0004), not HTTP.

### 8.2 Events

Thin, outbox-delivered (ADR-0013: ids and status, S0 and S1 only, at-least-once, consumers dedupe on `event_id`). Working names below. **Request FR-4** asks the leader to allocate E-ids (E-72 is the current highest in `docs/product/INTEGRATION_MAP.md`).

| Working id | Event | Producer | Payload | Consumers |
| --- | --- | --- | --- | --- |
| FE-1 | `form_submission.submitted.v1` | forms | `submissionId`, `revisionNo`, `definitionKey`, `versionId`, `hostRef?`, `slot?`, `projectId`, `locationId?`, declared `facts`. For a `contract` form it is a **CON event** (`contractId`, no amounts, contract-scoped consumers only, section 2.4.7) | Search projection, dashboards and KPI projections (spec 01 §9, spec 04 §9), the notification planner (ADR-0015, no direct sends), host modules that listen instead of calling |
| FE-2 | `form_submission.status_changed.v1` | forms | `submissionId`, `status`, `revisionNo` (CON rules as FE-1). Fired for `returned`, `approved`, `recorded`, `withdrawn` | Same |
| FE-3 | `form_version.published.v1` | forms | `definitionKey`, `versionId`, `scope`, `projectId?` | Tenant admin notification through the planner, search configuration, offline cache hint |

The engine's own events (`workflow.closed` E-01, `workflow.returned` E-72, `workflow.sla_breached` E-02, `work_item.*` E-03) are consumed, not redefined.

### 8.3 Error codes

Added to the catalogue in `packages/contracts/src/problem.ts` (Standards §5), all `422` unless stated: `FORM_DEFINITION_INVALID`, `FORM_VERSION_NOT_PUBLISHED`, `FORM_VERSION_IMMUTABLE`, `FORM_VERSION_RETIRED`, `FORM_VERSION_REVOKED`, `FORM_SUBMISSION_LOCKED`, `FORM_SIGNATURE_STALE`, `EXPORT_NOT_AVAILABLE`, `FORM_LIMIT_EXCEEDED` (`400`, inside `VALIDATION_FAILED`). There is **no** `FORM_NOT_FOUND` and no `FORM_FIELD_CONFLICT`: a path id is `404 NOT_FOUND` and a draft conflict is `409 STALE_VERSION` with `conflicts[]` (rulings R3 and R4). Reused: `REFERENCE_INVALID` (already in `@pm/contracts`), `STALE_VERSION`, `SEGREGATION_OF_DUTIES`, `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_IN_PROGRESS` (`409`), `FORBIDDEN`, `NOT_FOUND`.

### 8.4 Requests to other owners

I cannot edit the specs, the glossary, the integration map or the ADRs. These are the requests, each with an owner.

| ID | To | Request |
| --- | --- | --- |
| FR-1 | Spec 01 §3.3 permission catalogue | Add `form_template:retire`, and `form_submission:edit`, `export`, `withdraw`. State which party types hold them by default |
| FR-2 | ADR-0007 and spec 01 `attachment_link` | Add a nullable `slot` column (the form field or row) and the role value `form_field`. Expose the document's geotag evidence (EXIF location and time) to forms for `requireGeotag`. Let a module **lock the links of a submitted revision** against unlinking and re-slotting through a flag set in the submitting transaction. Add the CON sibling **`con_attachment_link`** (`contract_id NOT NULL`, same columns) for the attachments of contract-scoped records, ruling R9 |
| FR-3 | ADR-0014 owner | (a) Allow tenant-defined template keys under a registered record type. (b) Allow a dynamic facts schema with flat keys: `formKey`, `formVersion`, and `f_` followed by a field key. (c) Type decision `form_data` as a `form_submission` id. (d) Hooks `onStepOpened` and `onStepDecided` (design 02's ER-6 covers the hooks) |
| FR-4 | Integration map | Allocate E-ids for FE-1 to FE-3. Add template key `01.form_submission` to §2, a port row for `FormsPort` and `FormsReadPort`, and the gaps closed by this design (G-12 for forms) |
| FR-5 | Numbering owner | `FRM-<project>-<seq>` as a standalone submission number, through `NumberingService.allocateNumber` (ruling R8) |
| FR-6 | `packages/contracts` | An optional machine `code` on each `errors[]` entry of Problem Details, and the new codes of section 8.3. Export the RFC 8785 canonicaliser so the API can pass it to `@pm/forms` hashing, with the shared test vector |
| FR-7 | Digital-signatures design (U-14, PR #72) | Align with the challenge-and-commit model: forms implements `SignableRecordPort.load(recordRef, expectedVersion, actor)` on a **locked** draft and returns the snapshot that submit stores, so the **submit-time snapshot is the signed subject**. The signatures module owns challenges, step-up, evidence and withdrawal of unbound signatures. There is no offline signing in R1: a signature at sync needs a fresh step-up online. Return the `contractId` of a contract form so evidence goes to the `con_signature_*` siblings. Confirm the snapshot schema version and the attachment manifest shape forms returns |
| FR-8 | Policy service (`@pm/policy`) | Resource attributes for forms (`definition_key`, `slot`, host reference), the host guard hook, and the party ceiling from `audience.parties` |
| FR-9 | Dashboards and reports owner (U-10) | Consume `FormsReadPort.aggregate` and the canned metrics of section 4.3. Own the export writers and the rules of section 6.5 |
| FR-10 | Search owner (ADR-0016) | Register `form_submission` with the projection of section 4.4 |
| FR-11 | Tenancy slice (ADR-0005 Amendments 2 and 4) | Registry support for GRT and CON children of a polymorphic parent, a **registry exception** for `form_version` (TEN with a nullable `project_id`, readable by SQL across the host tenant's projects) and a ruling on question FQ-5, the CON sibling tables of section 2.2 (`con_form_*`, `con_attachment_link`, `con_signature_*`, each with `contract_id NOT NULL`) |
| FR-12 | Spec editors | The spec edits of section 8.5 |
| FR-13 | Blockers, notifications, document jobs owners (R8) | Forms uses the `Blockers` port (PR #79) if a failed checklist item must appear in the blocker register, the ADR-0015 planner for every notification with no direct sends (PR #59) and ADR-0017 document jobs with `commercialScope` (PR #60). It builds none of them locally |

### 8.5 Spec edits this design needs

1. **Spec 01 §8.7.** Move conditional logic (`visibleWhen`, `requiredWhen`, `rules`) and basic computed fields to R1, or confirm that R1 forms are static plus the N/A-reason rule. Add the field types of section 2.4.2, the answer and hash rules, the S0 and S1 restriction, and the embedded and standalone shapes. (Question FQ-1.)
2. **Spec 01 §4.2.** Add `form_version`, `form_submission_revision` and `form_answer_index`, the `slot` on `attachment_link`, and the CON siblings `con_form_submission`, `con_form_submission_revision`, `con_form_answer_index`, `con_attachment_link` and `con_signature_*` (all `contract_id NOT NULL`).
3. **Spec 01 §3.3.** FR-1.
4. **Spec 04 §13.2 question 1** is answered by this design: the R1 forms builder supports conditional logic, mandatory items, per-item results, signatures and photos (section 1.2). Spec 04 §3.4's organisation-owned checklist templates move to R2 (question FQ-5).
5. **INTEGRATION_MAP.** FR-4.

### 8.6 Data model summary

```mermaid
erDiagram
    form_definition ||--o{ form_version : "has versions"
    form_definition ||--o| form_version_draft : "has one draft"
    form_version ||--o{ form_submission : "pinned by"
    form_submission ||--|{ form_submission_revision : "has revisions"
    form_submission_revision ||--o{ form_answer_index : "latest is indexed"
    form_submission }o--o| host_record : "embedded in (type, id, slot)"
    form_submission_revision }o--o{ attachment_link : "field slots"
    form_submission_revision }o--o{ signature_event : "signature fields"
    form_submission ||--o| workflow_instance : "routed by id only"
```

The last three relations are by id, never by foreign key to another module's table (ADR-0014 D1, ADR-0004).

## 9. Slice plan and tests

Slices are small PRs, each under about 400 changed lines of non-generated code where the nature of the slice allows (Standards §12). Tests are written first for logic. Integration tests need real PostgreSQL and run in CI only, as this container has no Docker. Every slice meets the Definition of Done, including the observability and docs items. Slices FS-1 to FS-3 need no database and can run in parallel with the tenancy slices.

| Slice | Delivers | Depends on | Tests |
| --- | --- | --- | --- |
| **FS-1** `@pm/forms` DSL | Package scaffold, DSL Zod schema, limits, key and lineage rules, bilingual text rule, publish lint (without expressions), dependency-cruiser and ESLint guards | none | Golden valid and invalid definitions, one test per lint rule, boundary tests at each limit and one past, property tests on key patterns |
| **FS-2** Expression engine | Tokenizer, Pratt parser, type checker, interpreter, budgets, dependency graph and cycle check | FS-1 | **The proof of concept lands first, as the opening commit of the slice** (the `expr` module and the 9-test suite as written), then grows into the real suite: hostile corpus, fuzz with fixed seeds, source scan, determinism property, budget tests, null-semantics vectors, a performance test that fails above the budget, mutation testing of the semantics |
| **FS-3** Compile, resolve, validate, hash | Zod leaf compile, `resolve`, `validate` (draft and submit), canonical forms, JCS hashing, JSON Schema export, shared conformance vectors | FS-1, FS-2 | Vector suite, property tests (resolve is idempotent, computed fields are stable, hidden fields reject values), a pollution test, `z.toJSONSchema` snapshot |
| **FS-4** Storage and definitions API | Migrations (`form_definition`, `form_version_draft`, `form_version`, counters), RLS and registry, publish, retire, revoke, resolution order, immutability trigger, seeding job, audit, contracts and OpenAPI | FS-1, FS-3, tenancy and audit slices | RLS fitness and cross-tenant tests, immutability trigger tests, concurrent publish yields gap-free numbers (real PostgreSQL), lineage rejection, four-eyes test, AC-45 |
| **FS-5** Submissions API | `form_submission`, `form_submission_revision`, `form_answer_index`, create, patch with field merge, lock, submit, rebase, idempotency, references (attachments, pins, signatures), index writes, audit, events, numbering | FS-4, attachments slice, signature port, outbox | Field-merge and conflict tests (`If-Match` only, `409 STALE_VERSION` with `conflicts[]`), a colliding `clientId` from another user, idempotency tests for 2xx-only replay and `IDEMPOTENCY_IN_PROGRESS`, lock and signing tests with a stub `SignableRecordPort`, 20 parallel identical-key submits, revision append-only trigger test, index equals a rebuild from revisions, `REFERENCE_INVALID` and cross-party tests, hash and stale-signature tests, a failing audit write aborts the submit |
| **FS-6** Web renderer | `features/forms` renderer, all field types, error summary, repeat sections, RTL, lazy signature pad, loading, empty and error states, i18n strings | FS-3, the web frame and UI kit | Component tests, axe checks in the existing Playwright setup, keyboard-only E2E, Arabic and English rendering with the `<bdi>` cases, bundle budget check, input latency on a 500-field form, the shared vectors |
| **FS-7** Builder | List editor, bilingual label editor, expression helper, live preview, lint on save, version diff | FS-4, FS-6 | E2E: author, preview, publish, fill, submit. Lint messages shown in both languages |
| **FS-8** Embedding and workflow | `registerFormHost`, `FormsPort`, standalone `01.form_submission` registration and state handler, grants, seeded WIR, MIR and PTW checklists, first host (WIR) end to end | FS-5, ADR-0014 engine slices, spec 04 WIR slice | Host-guard tests, WIR submit with an incomplete checklist fails (AC-6), returned WIR opens revision 2 with revision 1 intact, maker-checker through the engine |
| **FS-9** Reporting, search, export | `FormsReadPort.aggregate`, canned metrics, search projection, export rows and writer rules | FS-5, search and reports modules | `EXPLAIN (ANALYZE)` evidence on a seeded dataset with party policy on, subcontractor-count test, search never returns S-excluded text, the section 6.5 payload corpus on CSV and XLSX |
| **FS-10 (R2)** Offline and advanced | Sync endpoints, device compile, command queue, attachment rewrite, tables, scoring, scheduled forms | R2 spike ADR | Shared vectors on a device, Hermes performance, offline conflict and approved-while-offline cases (AC-43, AC-44) |

**New acceptance criteria proposed for spec 01 §12 (FB-AC):**

1. **FB-AC-1** Given a published version 1 with a `visibleWhen` rule hiding a field, when a client sends a value for the hidden field, then the request fails with `VALIDATION_FAILED` (`FIELD_HIDDEN`) and nothing is saved.
2. **FB-AC-2** Given a `computed` field, when a client sends a different value, then the stored value is the server's.
3. **FB-AC-3** Given a draft locked for signing, when anyone patches it, then the patch fails with `FORM_SUBMISSION_LOCKED`. Given a signature over the locked snapshot, when submit stores the revision, then the stored answers equal the signed snapshot byte for byte. Given a signature whose subject digest differs, then submit fails with `FORM_SIGNATURE_STALE`. Unlocking withdraws the unbound signatures.
4. **FB-AC-4** Given two devices editing different fields of one draft, then both edits are kept. Given both editing the same field, then `409 STALE_VERSION` returns both values in `conflicts[]`.
5. **FB-AC-5** Given 20 parallel submits with one `Idempotency-Key`, then exactly one revision exists, and the others get the stored 2xx response or `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After`. Given the same key with a different body, then `422 IDEMPOTENCY_KEY_REUSED`. Given a first attempt that failed with a 4xx, then the retry is evaluated again.
6. **FB-AC-6** Given a submission pinned to version 1 and a version 2 that renames a field label, then the submission renders and exports with version 1's labels, and reports aggregate by key across both.
7. **FB-AC-7** Given an expression containing `constructor.constructor('return process')()`, when an author publishes, then publish fails with `FORM_DEFINITION_INVALID` and no version is created.
8. **FB-AC-8** Given a text answer `=HYPERLINK("http://x","y")`, when exported to CSV and XLSX, then the CSV cell starts with a single quote and the XLSX cell has no formula element.
9. **FB-AC-9** Given a revoked version and a draft pinned to it, when the user submits, then the result is `FORM_VERSION_REVOKED`, and rebase onto the current version keeps the answers whose keys and types match and lists the rest.
10. **FB-AC-10** Given a subcontractor, when it requests a dashboard aggregate over a form, then only submissions it may see are counted.
11. **FB-AC-11** Given a `contract` form and a consultant who is not a member of the contract, when the consultant lists submissions, searches, or opens a dashboard, then no row of that form is returned or counted, and the events of that form are not delivered to non-contract consumers.
12. **FB-AC-12** Given a label or an answer containing U+202E, when it is saved, then the request fails with `VALIDATION_FAILED` (`BIDI_CONTROL`).
13. **FB-AC-13** Given a client-chosen `clientId` that equals another user's create, then the response is identical to a fresh create and neither user sees the other's submission.
14. **FB-AC-14** Given a `contract` form with a submission, a photo and a signature, and a consultant who is not a member of the contract, when the consultant reads the submission, its `con_attachment_link` rows, its `con_signature_*` rows or requests an export, then nothing is returned and the export is refused. The attachment and the signature rows are in CON tables with `contract_id NOT NULL` (a fitness test rejects a nullable `contract_id` on any `con_*` table).

## 10. Open questions

**For the owner (business):** none. Every question below is technical and the leader decides.

| ID | Question | Recommendation |
| --- | --- | --- |
| FQ-1 | Spec 01 §8.7 puts conditional logic and calculated fields in R2, but spec 04 R-7 and §13.2 need conditions in R1. Does R1 ship `visibleWhen`, `requiredWhen`, `rules` and `computed`? | Ship conditions and rules in R1 (one engine, needed for N/A reasons). Computed fields share the engine, so ship them too unless the leader prefers a smaller pilot. Edit spec 01 §8.7 either way |
| FQ-2 | Should R1 forms be allowed to hold S2 to S4 fields? | No. Reject at publish until an ADR defines field encryption, masking and view logging |
| FQ-3 | Four-eyes on publishing `critical` forms: a different publisher from the last editor, or a workflow approval of the publish itself? | Different publisher in R1, a workflow publish approval later if tenants ask |
| FQ-4 | What happens to tenants that forked a system form when a new system version ships? | Show "update available" with a version diff. Never merge. Confirm |
| FQ-5 | Table class of project overrides, and organisation-owned templates (spec 04 §3.4). With the host always the consultant or the owner (L-043), a contractor can author nothing of its own in R1 unless the host grants it project-scope rights. Does the tenancy registry accept a TEN table with a nullable `project_id`, or must overrides live in a WSH sibling table (then submissions need a version reference to either table) and org-owned templates in a PRV table? | R1 uses one TEN table, templates are tenant-shared, and the policy service filters by project and party. SQL-level isolation between parties for templates is therefore weaker. That is acceptable because definitions carry no S1 to S4 data by rule, but it needs the tenancy owner's agreement. Organisation-owned templates move to R2 with a PRV table |
| FQ-6 | Exact decimal arithmetic and a `money` field type | Out of R1. Add with a decimal library or scaled-integer evaluator when a money form is needed. R1 computed fields are engineering quantities, rounded to the field scale |
| FQ-7 | Should the expression language and ADR-0014's closed `when` condition set converge? | The boolean subset here is a superset of ADR-0014's. Keep them separate for now. Facts bridge them. Revisit when the engine's condition editor is built |
| FQ-8 | Retirement grace period and clock-skew flag defaults (30 days, 10 minutes) | Keep as configurable product defaults, confirm the grace with the pilot's offline needs |
| FQ-9 | Which mobile runtime facts hold: Hermes with Zod `jitless`, the 5 ms budget, local store encryption | Settled by the R2 spike, with the vectors as acceptance |
| FQ-10 | Does the verb "approve" for a standalone form (spec 01 `form_submission:approve`) have one default reviewer role per party, or is a reviewer always chosen by the workflow template? | Always by the workflow template, so a tenant controls it. Ship a sensible default template |

## 11. Sources

Repository documents:

- `docs/product/UPGRADES.md` (U-01 to U-14), `docs/product/modules/01-platform-core.md` (§3.3, §3.5, §4.2, §8.7, §8.9, §8.10, R-23 to R-25, AC-43 to AC-45), `docs/product/modules/04-quality-hse-and-handover.md` (§2.1, §4.1, §5.2, §5.5, §5.8, §6.1 to §6.4, §13.2), `docs/product/INTEGRATION_MAP.md` (§1, §2, E-01 to E-72), `docs/product/GLOSSARY.md` (form template and submission).
- `docs/decisions/0004`, `0005` (and Amendments 1 to 3 in PR #42), `0007`, `0013`, ADR-0014 (PR #43), ADR-0016 (draft branch `claude/p3-adr-0016-search`), the digital-signatures design (PR #72), `docs/api/conventions.md` (PR #71), ADR-0005 Amendment 4 (PR #62), ADR-0017 (PR #60), the Blockers design (PR #79), design 02 (draft branch `claude/p4-design-document-control`) for the table conventions this design follows.
- `packages/contracts/src/problem.ts`, `apps/web/src/i18n/format.ts`, `apps/web/package.json`, `apps/web/scripts/check-physical-direction.mjs`.

External sources, checked on 2026-12-07:

- Zod 4.6.7 (npm), JSON Schema conversion: <https://zod.dev/json-schema>. The `jitless` and `allowsEval` behaviour was read in the installed package source (`zod/v4/core/util.js`).
- `fast-check` 4.11.0 (npm), property-based testing. `signature_pad` 5.1.8 (npm, MIT). `jsep` 1.6.0, `@marcbachmann/cel-js` 8.0.0, `json-logic-js` 2.0.5, `ajv` 8.20.0, `react-hook-form` 7.93.0 (npm, versions and licences only). `expr-eval` 2.0.2 and its advisories GHSA-8gw3-rxh4-v6jx, GHSA-jc85-fpwf-qm7x and GHSA-q9v2-7m5w-4693, from `npm audit` run on 2026-12-07.
- Common Expression Language overview: <https://cel.dev/overview/cel-overview>.
- JSON Canonicalization Scheme: RFC 8785 <https://www.rfc-editor.org/rfc/rfc8785>. Problem Details: RFC 9457 <https://www.rfc-editor.org/rfc/rfc9457>.
- PostgreSQL 16, JSON types and indexing: <https://www.postgresql.org/docs/16/datatype-json.html>.
- WCAG 2.2 understanding pages: error identification <https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html>, error suggestion <https://www.w3.org/WAI/WCAG22/Understanding/error-suggestion.html>, status messages <https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html>, dragging movements <https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html>, target size minimum <https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html>.
- OWASP, CSV injection: <https://owasp.org/www-community/attacks/CSV_Injection>.

Not verified: the README of `signature_pad` and the fast-check repository page (GitHub returned 403 through the cloud proxy), Hermes' handling of Zod and of the interpreter, the Zod `jsonb @>` behaviour under forced RLS, and ADR-0017's interface. Each is named in the section that depends on it.
