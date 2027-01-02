# Design: Handover readiness, the handover package and the taking-over certificate (R1)

- **Status:** Draft for leader review, written by a worker session.
- **Implements:** ledger L-042 and L-049 (scope ends at handover, no post-handover phase), L-040 (the main contractor uploads what authorities issue, which are handover prerequisites), L-045 (the owner dashboard shows progress against handover), upgrade U-68 (handover readiness meter) and the R1 part of U-53 (handover countdown). It designs spec 04 §4.1 `toc` and `closeout_item`, §5.8 (taking-over only) and R-45, R-49 (without the DLC part).
- **Reads with:** `docs/api/conventions.md` (PR #81, sections 4 to 7 and 15), `docs/design/04-quality.md` (follow-up in PR #82), `docs/design/blocker-register.md`, `docs/design/live-progress-report.md`, `docs/design/digital-signatures-basic.md`, `docs/design/02-document-control.md` (PR #69), `docs/design/authority-approvals-and-inspections.md` (PR #96), ADR-0005 with Amendments 2 and 4 (PR #62), ADR-0007, ADR-0013, ADR-0014 (PR #43), ADR-0015 (PR #59), ADR-0017 (PR #60).
- **Binding inputs:** L-038 to L-050, the research `docs/product/research/uae-project-lifecycle.md` (cited as "lifecycle"), `uae-approvals-and-inspections.md`, `uae-owner-oversight-variations-delays.md`, `docs/product/PARTIES.md` (PR #62), `docs/product/UPGRADES.md` (PR #87).
- **Leader rulings applied:** R1 to R9 and R9-GRT as given in the brief (camelCase JSON and snake_case columns, `row_version` in `If-Match`, 409 only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`, path id 404 and body id `REFERENCE_INVALID`, project routes, one idempotency store, no money outside CON, shared pieces only, one class per table).

This is a technical design, not a spec and not an ADR. It changes no spec, ADR, catalogue or other design. Everything it needs from them is listed in section 13 as a request, and every decision it needs from the leader is in section 14. No permission string or event is used as if it existed: a string that is not in spec 01 §3.3 today is written as a request in section 13.4.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| HO-1 | One module `handover` in `apps/api/src/modules/handover/`, with one entry point (`index.ts`) and four sub-modules: `closeout` (the package checklist and its review), `meter` (the readiness meter), `toc` (the taking-over certificate and sections) and `package` (the issue of the accepted package to recipients). It owns the TOC record and its flow. Quality supplies counts through a port and authority supplies the gate through a port (section 6) | The brief asks for one flow that the contractor, the consultant and the owner all watch. If quality owned the request (PR #82 §13.2 item 10) the meter would have to read the TOC from another module. Section 13.1 lists the change this asks of PR #82 and PR #96 |
| HO-2 | The **package** is a checklist of `closeout_item` rows (spec 04 §4.1, series `CLO`). Each item has a category from a closed list, a provider organisation, a reviewing consultant, a due date and a status. Files are attachments (ADR-0007). As-built drawings are evidence by link to published as-built revisions of the register (design 02), never copied | One owner per file. Document control already owns drawing revisions and their immutability |
| HO-3 | **Authority certificates and NOCs are not package items.** They are the `handover` gate of `docs/design/authority-approvals-and-inspections.md`, read through the `HandoverGate` port. The package screen shows them as linked read-only rows | The brief forbids redefining what PR #96 owns. One source of truth for "what the emirate requires" |
| HO-4 | The **readiness meter** is one number in basis points plus the blocking list. It is the weighted average of three component fractions (authority gate, package, quality gates) with fixed default weights 3000, 4000, 3000, computed with exact integer arithmetic and rounded **down**. A component with no units drops out and the others are renormalised. An authority set that is unverified or empty, and an empty package, each add one **synthetic unit** that only an audited employer attestation can meet, so an empty or unverified scope is never 100%. `10000` is returned if and only if there is no blocking item (section 3) | A defined, testable formula. Flooring makes "100% means nothing blocks" an invariant instead of a convention |
| HO-5 | The meter is **computed on read** from three ports and one table. A daily snapshot job (Asia/Dubai calendar day) stores the result in `handover_readiness_snapshots` for the trend, the forecast and change detection. No event is needed for freshness | Always correct, no cache to invalidate, and the history needs no replay |
| HO-6 | A package item is reviewed through ADR-0014. A contractor's item runs `04.closeout_review` (the consultant step). A subcontractor's item first runs `04.closeout_contractor_check`, an instance on the **GRT round**, so the loop between the subcontractor and the main contractor is invisible outside that chain. On approval the round is forwarded and `04.closeout_review` starts on the item. Waivers go through `04.closeout_waiver`. Reopening an accepted item starts a **new instance** (ER-9), so a closed instance is never edited | The same engine and audit as every other review. No local approval logic, and no engine row that reveals a bounce |
| HO-7 | The **TOC** (state `certified` is the act that FIDIC-style contracts call issuing) runs through `04.toc`: the contractor requests, the consultant inspects and recommends, and the **issuer decided by the contract form** certifies: the Engineer for `fidic_red` and `fidic_yellow`, the employer for `fidic_silver_epc`, either by the named roles for `bespoke` (section 5.3) | The brief. The contract form attribute exists in PARTIES and the contract header |
| HO-8 | The **prerequisite gate** is one pure function, `assertIssuable`, run at request and again at certification. Four checks in a fixed order, each with its own 422 code: unreleased hold points, open critical snags, required package items not accepted, then the authority `handover` gate. A gate whose coverage is not verified, or whose counted set is empty, and a scope with no required package item fail closed unless the employer records an audited attestation (section 5.4) | A gate that is checked once is a gate that is bypassed. A document accepted at request time can be reopened before certification |
| HO-9 | **Sectional handover** is a project setting plus `handover_sections` (a named set of location nodes). It is built only if the host switches it on and states the contract clause. A section has its own package items, its own readiness and its own TOC. The authority gate stays project-wide in R1, which is conservative (section 5.6) | The brief says "if the contract allows it". The platform cannot read the contract text, so a person asserts it and the assertion is audited |
| HO-10 | The **package issue** delivers the accepted items to the employer and to named record-only recipients, such as the FM operator, as a `for_record` transmittal of document control with external links. The issue is a snapshot with a manifest hash and is insert-only. The FM operator never logs in (L-042) | Reuses transmittals and portal links. No second delivery channel |
| HO-11 | Everything here is class **WSH** except the tenant's own checklist lines (TEN). **No table in this module has a money column or a `has_cost` flag.** Warranties and guarantees are documents only. Free text passes the platform money guard (`MONEY_IN_TEXT`). A submitter attests that package files carry no contract-scoped price (section 2.5) | R7 and R9. Handover touches the end of the contract, where prices and retention are tempting, and none of that is in scope (L-049) |
| HO-12 | Blockers: the module raises a register blocker when a **review** is overdue (a consultant holds a package item or the TOC past its SLA), and lets a person raise one by hand for a late item. It does not build a second blocker list. The meter's own "blocking list" is a read of unmet units, not a register | R8. The blocker register is for cross-party stalls. The meter list is for "what is still missing" |

## 1. Scope

### 1.1 In scope for R1

| Capability | Source | Section |
| --- | --- | --- |
| A handover package checklist per project: O&M manuals, as-built drawings, test and commissioning certificates, warranties and guarantees (documents only), the asset register (a document), training records, spare parts handed over, keys handed over | Blueprint §15.3 via spec 04 BP-15.3.1, U-56, brief | 2.4 |
| Who provides each item (main contractor, MEP contractor, subcontractors through the main contractor) and who reviews it (the consultant) | Brief, PARTIES, lifecycle S9 | 2.4, 4.1 |
| The readiness meter: one percentage, the blocking list with the party that must act, the countdown and a forecast | U-68, U-53, L-045 | 3 |
| The TOC request, inspection, recommendation and certification through the ADR-0014 engine, with the issuer decided by the contract form | Spec 04 §5.8, R-45, brief | 5 |
| The prerequisite gate with its 422 codes, run at request and at certification | Spec 04 R-45, L-040, PR #96 | 5.4 |
| Partial or sectional handover when the contract allows it | Spec 04 R-46 (sections), brief | 5.6 |
| Authority completion certificates and NOCs as a handover prerequisite, read from the authority gate | L-040, L-045, PR #96 | 6 |
| The issue of the accepted package to the employer and to record-only recipients, with the FM operator as a named recipient | L-042, PARTIES `fm_operator` | 4.5 |
| A demo seed section for the G+10 reference project | L-041 | 12 |

### 1.2 Deferred or owned elsewhere

| Item | Where it goes |
| --- | --- |
| The list of authority approvals, NOCs and completion certificates, the `handover` stage gate | PR #96. This design reads `HandoverGate` and never writes a requirement |
| Hold points, ITPs, snags and their rules | Quality design (PR #82) and the ITP design it names. This design reads counts |
| Drawing revisions, the CDE containers and transmittals | Design 02 (PR #69). This design links to published as-built revisions and issues one transmittal |
| Test and commissioning records (`tc_system`, `tc_checklist`, `tc_test`) | Spec 04 BP-15.1, R4. In R1 a commissioning certificate is a document on a package item |
| COBie export and the `facility_asset` entity | U-28, R4. The asset register in this design is a document |
| Automatic collection of O&M, warranties and as-builts as each MAS is approved | U-56, R2. R1 builds the checklist and the review. The link from a submittal to an item is an extension (section 14.2, Q-12) |
| The handover milestone, the countdown figure and the S-curve | `docs/design/live-progress-report.md` §4.4. This design reads the marker and publishes the TOC event that certifies it |
| The contract header, contract form and contract roles | Spec 05 and ADR-0005 Amendment 4. This design reads them through a port |
| The progress of the signature and the company stamp | `docs/design/digital-signatures-basic.md`. This design implements `SignableRecordPort` for the TOC |

### 1.3 Out of scope (L-042, L-049)

Not designed, not stubbed, and a fitness test fails the build if a table, route, permission or event name contains one of these words (AC-HO-40):

- the defects liability period, DLP tickets, the defects liability certificate and anything that starts after the taking-over certificate;
- the final account, retention release, performance-bond return and any amount;
- occupants, residents, tenants, rentals, unit sales and buyer handover;
- facility-management features, warranty expiry alerts and the asset QR code.

The FM operator is a named recipient of one transmittal and nothing more.

## 2. Data model

### 2.1 Conventions

Design 04 (quality) section 2.1 applies word for word: `tenant_id` on every table, composite foreign keys `(tenant_id, project_id, parent_id)`, the common envelope of spec 01 §4.1 (`id`, `ref`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version`, `deleted_at`, `owner_org_id`), `row_version` as the only concurrency counter (R2), `snake_case` columns and `camelCase` JSON (R1), enumerations as `text` with `CHECK`, `date` for Asia/Dubai calendar days, `timestamptz` for instants, soft delete only for a record that never entered its workflow, and audit events that hold identifiers and hashes only. This design adds:

- **References.** Every `ref` comes from `NumberingService.allocateNumber` (R8). Series registered by this module: `CLO-<project>-<seq>` (package item, spec 04 §4.1), `TOC-<project>-<seq>` (taking-over certificate, spec 04 §4.1), `HSC-<project>-<seq>` (section) and `HPK-<project>-<seq>` (package issue). `HSC` and `HPK` are proposals, checked for uniqueness against the specs and designs on the branch.
- **Plain ids across modules.** A reference to another module's row (a drawing revision, a snag, a transmittal, a workflow instance, a contract) is a plain `uuid` with no foreign key and is validated through the owning module's port (ADR-0014 D1).
- **No money, no `has_cost`.** No table below has a `*_minor`, `currency` or `has_cost` column. The money-column fitness rule of Amendment 4 section 4b covers the module with an empty allow-list.
- **Free text.** Every free-text column below passes the platform money guard (conventions section 7.8): a price in it is `422 MONEY_IN_TEXT` with `params.field`.
- **Party-type names** are those of PARTIES: `developer`, `pmc`, `lead_consultant`, `mep_consultant`, `supervision_consultant`, `main_contractor`, `domestic_subcontractor`, `nominated_subcontractor`, `fm_operator`.

### 2.2 Table classes

Classes are those of ADR-0005 Amendments 2 and 4. Every table is in the registry that the schema code and the fitness test read. No table is CON or PRV. The only GRT tables are the two `grt_` siblings of section 2.4, and no policy contains an `OR` (R9).

| Table | Class | Notes |
| --- | --- | --- |
| `handover_settings` | WSH | One row per project: sectional switch, weights, review SLA days. Project-visible, so every party can see how the meter is weighted. Only the host edits it |
| `closeout_checklist_lines` | TEN | A tenant's own default lines, applied to new projects. The built-in default set is code, versioned in `packages/contracts` |
| `handover_sections`, `handover_section_locations` | WSH | A section and its location nodes |
| `handover_attestations` | WSH | The employer's audited attestations that fail-closed conditions are accepted (section 2.8). Insert-only apart from revocation |
| `closeout_items`, `closeout_item_rounds`, `closeout_item_round_files` | WSH | The package. Visible to every project member, with the subcontractor own-scope rule (spec 01 A2) |
| `grt_closeout_item_rounds`, `grt_closeout_item_round_files` | GRT | The submissions of a **subcontractor's** item before the main contractor forwards it. Grantees: the providing subcontractor and the main contractor, written when the round is created (the grant functions of ADR-0005 Amendment 2). Read together with the WSH tables only through the `security_invoker` views `closeout_item_rounds_all` and `closeout_item_round_files_all` (`UNION ALL`, R9) |
| `tocs`, `toc_outstanding_items` | WSH | The certificate and its schedule of outstanding items |
| `handover_package_issues`, `handover_package_issue_items` | WSH | The issue snapshot, insert-only |
| `handover_readiness_snapshots` | WSH | Derived, one row per scope and day, insert-only |

Why WSH for most of it: the item, its status, the forwarded rounds, the TOC and the meter are site status, readable by every project member (L-039, L-045). The owner must see what blocks handover, and so must the consultant and the contractor. Why GRT for a subcontractor's own submissions: a subcontractor's files, hashes, counts and notes can carry a subcontract price, and the main contractor's margin must not reach the consultant or the client (L-039). The subcontractor own-scope rule limits what a subcontractor sees to its own package items and the project-level TOC and meter counts, and is a policy-service rule, not a class.

### 2.3 Settings, sections and the checklist generator

#### `handover_settings` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `project_id` | uuid | `UNIQUE (tenant_id, project_id)` |
| `sectional_enabled` | boolean NOT NULL DEFAULT false | The host asserts that the contract allows sectional or partial handover |
| `sectional_basis` | text NULL | The contract clause or reference, free text. Required when `sectional_enabled` is true, so the assertion has a source (`422 SECTIONAL_BASIS_REQUIRED`) |
| `weight_authority_bps`, `weight_package_bps`, `weight_quality_bps` | integer NOT NULL | Default 3000, 4000, 3000. `CHECK` that the three sum to 10000 and each is 0 to 10000 |
| `review_sla_days` | integer NOT NULL DEFAULT 7 | Business days the consultant has for a package item, a product default, not a legal value. The TOC steps carry their own SLA in the template |
| `row_version`, `updated_by`, `updated_at` | | `PATCH` with `If-Match` |

A change of the switch or the weights is audited with the old and new values. Switching `sectional_enabled` off while a section has an open or certified TOC is `422 SECTION_HAS_TOC`.

#### `handover_sections` and `handover_section_locations` (class WSH)

A section is a named part of the works that can be taken over on its own (a building, a block, a floor range, a podium). It is a set of location nodes of the project structure (spec 01 §4.2).

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `HSC-<project>-<seq>` |
| `name_en`, `name_ar` | text NOT NULL | |
| `status` | text NOT NULL | `active` or `retired`. A section with an open or certified TOC cannot be retired or changed |
| `section_id`, `location_node_id` (child table) | uuid | Composite foreign keys. `UNIQUE (tenant_id, project_id, location_node_id)` over active sections, so a location belongs to at most one active section. A node and its descendants count together: the use case rejects a location whose ancestor or descendant is already in another section (`422 SECTION_LOCATION_OVERLAP`) |

A section can exist only when `sectional_enabled` is true (`422 SECTIONAL_HANDOVER_NOT_ENABLED`).

#### The checklist generator

`POST /closeout-items/generate` creates the project's items from two sources, in this order: the built-in default set and the tenant's `closeout_checklist_lines`. It is idempotent: an item is identified by `(category, title key, system_label, section_id)` and is never created twice. It never deletes and never changes an item that has a round. The built-in default set has one line per category (an O&M manual per system, an as-built set per discipline, a commissioning certificate per system, a warranty per package, the asset register, a training record per system, a spare-parts receipt per package, a keys receipt per section or project). **The lines are a starting list, not a statement of what a contract requires**: the contract's own list is entered by the host or the main contractor, and a line can be marked not applicable with a reason (section 2.4).

### 2.4 The package

#### `closeout_items` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `CLO-<project>-<seq>` |
| `category` | text NOT NULL | CHECK in `om_manual`, `as_built_drawing`, `test_commissioning_certificate`, `warranty_guarantee`, `asset_register`, `training_record`, `spare_parts`, `keys`, `other`. A closed list in code. Authority certificates are not here (HO-3) |
| `title_en`, `title_ar` | text | |
| `system_label` | text NULL | The system or package it belongs to, free text ("chilled water", "fire alarm") |
| `discipline_id` | uuid NULL | Reference-list discipline. Drives the consultant route and is required for `as_built_drawing` |
| `wbs_node_id`, `location_node_id` | uuid NULL | The work package and the location, where the item belongs to one |
| `section_id` | uuid NULL | NULL means project-wide. A section id means the item is needed for that section's TOC (section 5.6) |
| `provider_participant_id`, `provider_org_id` | uuid NOT NULL | Who provides the item. `provider_org_id` equals `owner_org_id` |
| `via_participant_id` | uuid NULL | The contractor participant a subcontractor's item passes through before the consultant. Resolved from the appointment chain (design 02 §2.13.3) when the provider is a subcontractor. NULL when the provider is a contractor |
| `reviewer_participant_id` | uuid NULL | The consultant participant that reviews. Resolved when the item is created and again at every resubmission. NULL means unresolved and the item cannot be submitted |
| `handler_user_id` | uuid NULL | The person on the provider side who handles it. Optional. A work item is published only when set |
| `required` | boolean NOT NULL DEFAULT true | A required item counts in the meter and in the gate. An optional item is listed and, when unmet at certification, goes on the schedule of outstanding items |
| `applicability` | text NOT NULL DEFAULT `applies` | `applies` or `not_applicable`. A not applicable item has a reason and the user who set it, and leaves the meter. Only the host or the consultant can set it (`closeout:approve`) |
| `applicability_reason`, `applicability_by` | text, uuid | |
| `due_on` | date NULL | The provider's due date. Defaults from the handover milestone minus a project offset when the progress design has one, otherwise NULL |
| `status` | text NOT NULL | `draft`, `with_contractor`, `in_review`, `returned`, `accepted`, `reopened`, `waived`, `not_applicable` (section 4.1). `with_contractor` is a subcontractor's item that has been submitted and not yet forwarded. **It stays `with_contractor` for the whole loop between the subcontractor and the main contractor**: a return by the main contractor, a resubmission, and the substate of each GRT round never write this row, so its `status`, `row_version` and `updated_at` do not move and its history and audit show nothing of the loop. The item shows **no round, count, hash, note or file** to anyone outside the provider and the main contractor. Only the first submission (`draft` to `with_contractor`) and the forwarding (`with_contractor` to `in_review`) write it |
| `current_round_no`, `accepted_round_no` | integer | 0 until the first WSH round. They count **WSH rounds only**, so a subcontractor's internal resubmissions are invisible outside its chain |
| `accepted_at`, `accepted_by` | | |
| `reopened_at`, `reopened_by` | | Set when an accepted item is reopened (section 4.2) |
| `waived_at`, `waived_by`, `waiver_instance_id` | | The waiver comes from an engine instance. `waiver_instance_id` is a plain id |
| `workflow_instance_id` | uuid NULL | The current review instance. Earlier instances are linked through `closeout_item_rounds` |
| `has_blocker` | boolean NOT NULL DEFAULT false | Set when the module raised or linked a register blocker. The blocker itself lives in the register (HO-12) |

Constraints: `UNIQUE (tenant_id, project_id, ref)`, `UNIQUE (tenant_id, id)`, `UNIQUE (tenant_id, project_id, id)`. `CHECK (status <> 'accepted' OR accepted_round_no >= 1)`. `CHECK (status <> 'waived' OR waiver_instance_id IS NOT NULL)`. `CHECK (applicability <> 'not_applicable' OR applicability_reason IS NOT NULL)`. Indexes `(tenant_id, project_id, status)`, `(tenant_id, project_id, section_id, status)`, `(tenant_id, provider_org_id, status)`, `(tenant_id, project_id, reviewer_participant_id, status)` and `(tenant_id, project_id, due_on) WHERE status IN ('draft', 'returned', 'reopened')`.

**Who provides what.** The generator proposes the provider by category and system, and the host or the main contractor reassigns. The defaults are a proposal until the owner or the leader confirms them (Q-6).

| Category | Default provider | Default reviewer |
| --- | --- | --- |
| `om_manual`, `test_commissioning_certificate`, `warranty_guarantee`, `training_record`, `spare_parts` | The subcontractor or supplier that installed the system, through the main contractor. The main contractor when it installed it | The consultant of the item's discipline (lead, supervision or MEP) |
| `as_built_drawing` | The main contractor, or the MEP contractor for the MEP discipline | The consultant of the discipline |
| `asset_register` | The main contractor | The lead consultant |
| `keys` | The main contractor, or the MEP contractor for plant rooms | The supervision consultant, with the developer representative acknowledging receipt in the review comment |
| `other` | Chosen by the host | Chosen by the host |

**The consultant route.** The reviewer is resolved by design 02's `resolveReviewRoute(projectId, disciplineId, submittingParticipantId)` (PR #69, section 2.13.3), never by a rule of this module. `ROUTE_UNRESOLVED` and `ROUTE_AMBIGUOUS` are design 02's codes and are returned unchanged. A project with a main consultant and an MEP consultant therefore sends MEP items to the MEP consultant, as it does for submittals.

#### `closeout_item_rounds` (class WSH, append-only)

One row per submission **that the project may see**: the submission of an item that a contractor provides, or the **forwarded** round of a subcontractor's item (next subsection). A resubmission is a new round, so an earlier round is never edited (spec 01 R-8).

| Column | Type | Notes |
| --- | --- | --- |
| `item_id`, `round_no` | | `UNIQUE (tenant_id, item_id, round_no)` |
| `submitted_by`, `submitted_org_id`, `submitted_at` | | |
| `price_free_declared` | boolean NOT NULL | `CHECK (price_free_declared)`. The submitter, or the main contractor for a forwarded round, attests that no file of the round carries a contract-scoped price (section 2.5) |
| `note` | text NULL | The submitter's note. Money guard applies |
| `manifest_sha256` | text NOT NULL | SHA-256 over the sorted list of `(document_version_id, file_sha256)` of the round's files. Evidence that the round did not change |
| `file_count` | integer NOT NULL | At least 1 |
| `forwarded_by_org_id`, `review_stamp_event_id` | uuid, uuid NULL | Set on a round that the main contractor forwarded from a subcontractor's submission: the forwarding organisation and its review stamp (design 02, its question Q-12 on the main contractor's review stamp). A trigger refuses an insert for an item with `via_participant_id` unless both are set, so a subcontractor's submission can never be written to this table directly |
| `files_hidden_at`, `files_hidden_reason` | timestamptz, text NULL | Set when a reviewer returns the round with `hideFiles` (reason code `contains_price`). After it, only the provider and the main contractor's chain read the files |
| `outcome` | text NOT NULL DEFAULT `pending` | `pending`, `accepted`, `returned`. Set by the state handler in the engine's transaction |
| `decided_at` | timestamptz NULL | |
| `workflow_instance_id`, `workflow_cycle` | uuid, integer | The instance and cycle that reviewed this round. No foreign key |

Application grants allow `INSERT`, `SELECT` and an `UPDATE` of `outcome`, `decided_at`, `files_hidden_at` and `files_hidden_reason` by the state handler only (a column-level grant and a trigger that refuses any other column once `outcome <> 'pending'`).

#### `closeout_item_round_files` (class WSH, insert-only)

| Column | Type | Notes |
| --- | --- | --- |
| `round_id` | uuid NOT NULL | Composite foreign key |
| `source_kind` | text NOT NULL | `attachment` or `drawing_revision` |
| `document_version_id` | uuid NOT NULL | The exact stored version. A later new version of the same document never changes an earlier round |
| `drawing_revision_id` | uuid NULL | Set when `source_kind = 'drawing_revision'`. Only a revision in the `published` container can be linked (`CLOSEOUT_AS_BUILT_REQUIRED` otherwise). Design 02 classes `drawing_revisions` as GRT, and a published revision carries a `copy` grant for every participant organisation, so the id reveals nothing to a project member that it could not already read. The file is still served by design 02's read policy, never through this row. A plain id, validated through `DrawingRegister` (section 6.2) |
| `file_sha256` | text NOT NULL | Copied from the document version at submit, for evidence |

**Where files attach.** For an item with **no** `via_participant_id` (a contractor's own item), the files of a `draft` or `returned` item are attachment links with role `handover_document` on the item (ADR-0007). **At submit** the use case copies the current links into this table in the same transaction as the round, so the round owns an immutable list. For an item **with** `via_participant_id` the item row takes **no attachment link at all**: attaching a file to it is `422 CLOSEOUT_FILES_NOT_ON_ITEM`, and the parent-readability rule `closeout_files_readable(item, viewer)` returns false for every viewer of such an item as a second guard against a stray link. Its files attach only to a GRT parent, the draft round of section 2.4 (next subsection). For `as_built_drawing` the provider links published as-built revisions from the drawing register instead of uploading a copy: the rows have `source_kind = 'drawing_revision'` and the file stays in design 02. A superseded revision stays in the round that used it.

#### `grt_closeout_item_rounds` and `grt_closeout_item_round_files` (class GRT)

Leader ruling (R9, no `OR`). When the provider of an item is a subcontractor (`via_participant_id` is set), every submission is written to these two tables and **never** to the WSH tables.

- **Columns.** The same columns as the WSH tables, without `forwarded_by_org_id` and `review_stamp_event_id`, plus `forwarded_round_id` (a plain id, NULL until forwarded), `contractor_approved_by` (the user who approved `contractor_check`, set by the state handler), `record_type = 'closeout_item_round'` for the grant, and `substate` (`draft`, `submitted`, `returned`, `forwarded`) beside `outcome` (`pending`, `returned`, `forwarded`). Composite foreign keys stay inside the GRT tables. A GRT row may point at a WSH row, never the other way, so no WSH row carries the id of a GRT row.
- **Grantees.** The providing subcontractor (`originator`) and the main contractor organisation (`reviewer`), written in the same transaction as the round by the platform grant function. Nobody else holds a grant, so the consultant, the developer side, the PMC and a record-only recipient read zero rows. The policy is the parent's grant policy only.
- **Reading.** Readers that need both kinds use the `security_invoker` views `closeout_item_rounds_all` and `closeout_item_round_files_all` (`UNION ALL`), so each branch is evaluated under the caller's own policy. The consultant's route and the meter read the WSH tables and the item row only.
- **Forwarding.** When the main contractor approves `contractor_check`, the state handler, in the engine's transaction: (1) writes a **new WSH round** numbered from the WSH counter, with `forwarded_by_org_id` set to the main contractor, `review_stamp_event_id` set to the main contractor's review stamp (`STAMP_NOT_CONFIGURED`, the signatures design's code, if it has none), the main contractor's own `price_free_declared` (the decision carries `priceFreeDeclared: true`, otherwise `422 CLOSEOUT_PRICE_FREE_DECLARATION_REQUIRED`) and its own note; (2) copies the **approved** file list into the WSH `closeout_item_round_files`, with the same `document_version_id` and hashes, linked by a WSH attachment link whose linking organisation is the main contractor; (3) sets `forwarded_round_id` and outcome `forwarded` on the GRT round; (4) opens `consultant_review` on the WSH round and sets the item status `in_review`. Only that WSH round is visible to the consultant and the developer side.
- **A returned GRT round never becomes visible, and a return does not touch the item.** A main-contractor return is recorded only as the GRT round's `outcome = 'returned'` and `substate = 'returned'`. The WSH item is not written, so its `status`, `row_version` and `updated_at` do not change, and no WSH status history row, audit event or outbox event is produced for it. The status history and the audit events for these steps are **GRT-scoped**: they are recorded against the record type `closeout_item_round` and read through its grants, so an item's history view shows nothing of the loop. The provider's resubmission starts a new GRT draft round. The consultant cannot tell whether the subcontractor resubmitted once or five times.
- **Until forwarding.** The item row is WSH and its existence, title and status are not secret, so it shows `with_contractor` and nothing else about the submission. The meter, the blocking list and the owner tile count the unit as unmet and held by the main contractor (`heldByOrgId` is the `via` organisation, `heldByRole = 'provider'`).
- **Draft files of a subcontractor's item** upload straight into a GRT **draft round** (`substate = 'draft'`), created when the provider starts the item, through the attachments `grt_` sibling (ADR-0007, `docs/design/RULINGS.md` section 6, attachments), with the same two grantees. The WSH item never holds a link, so the consultant and the developer side cannot read a draft filename or file through it, even though attachments slice 1 serves a file through any parent the caller can read. Submit moves the draft round to `submitted` and fixes its manifest. A draft round that was never submitted stays invisible and is archived with the item. Files of a GRT round are read only through the attachments `grt_` sibling. Files of a WSH round are read by project members with `closeout:view` and `document:view`, unless hidden (section 2.5).
- **Decision comments (Q-14, closed by leader ruling).** The main contractor's `contractor_check` comment is free text in the engine, so the platform money guard covers it (`docs/design/RULINGS.md` section 4: the guard runs on every free-text write to a WSH, GRT or TND field). Before forwarding, the later steps of the chain are not open and the instance is on the GRT record, so no later assignee can read the comment.

### 2.5 No prices in package files

R7 says a WSH row carries no amount and a free-text field that could hold a price is a leak. A **file** on a WSH row is not covered by the money guard, because the guard reads text and not documents, and an asset register or a warranty certificate can carry prices. The rule here is deliberately small:

1. The submitter ticks `price_free_declared` at every submission. It is part of the audited round. A submission without it is `422 CLOSEOUT_PRICE_FREE_DECLARATION_REQUIRED`.
2. **A subcontractor's submissions are GRT, and only the main contractor's forwarded round is WSH** (section 2.4). A subcontract price in a file, a hash, a file count or a note therefore reaches the main contractor first. The main contractor re-attests `priceFreeDeclared` when it forwards, which is its check that the files carry no subcontract price, and a return at that step keeps the files from the consultant for good.
3. **A file found to carry a price is hidden.** A reviewer's return decision on a WSH round carries `hideFiles: true` with reason `contains_price` (a closed list). The state handler sets `files_hidden_at` on that round, and from then on only the provider organisation and the forwarding or submitting main contractor read its files. The attachments module decides a read through the parent-readability rule of ADR-0007 and this module answers `closeout_files_readable(round, viewer)`. Hiding changes the parent's readability and not an attachment's state, so `ATTACHMENT_STATE_CHANGED` (owned by attachments) is neither returned nor redefined here. A reviewer who downloaded the file before the return is recorded in the access log (spec 01 §4.3), and that is the limit of the platform's reach (Q-5).
4. The platform never copies a package file into a record visible outside the project.

This is an honest limitation: the platform does not read prices out of files, and it does not claim to.

### 2.6 The TOC

#### `tocs` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `TOC-<project>-<seq>` |
| `scope_kind` | text NOT NULL | `whole` or `section` |
| `section_id` | uuid NULL | Set when `scope_kind = 'section'`. `CHECK ((scope_kind = 'section') = (section_id IS NOT NULL))` |
| `status` | text NOT NULL | `draft`, `requested`, `under_inspection`, `recommended`, `certified`, `refused`, `withdrawn` (section 5.1) |
| `contract_id` | uuid NULL | The main contract header id (WSH, no amount). A plain id read through `ContractRoles`. NULL until spec 05 exists, and then the issuer falls back to the setting of question Q-3 |
| `contract_form` | text NULL | Snapshot at request: `fidic_red`, `fidic_yellow`, `fidic_silver_epc`, `bespoke` |
| `issuer_kind` | text NULL | Snapshot at request: `engineer` or `employer`. Derived by the rule of section 5.3 and never typed |
| `round_no` | integer NOT NULL DEFAULT 0 | The number of requests. A refusal and a new request make round n+1 |
| `requested_by`, `requested_org_id`, `requested_at` | | The main contractor, or the MEP contractor for an MEP section |
| `completion_date` | date NULL | The date of completion recorded by the consultant. **One rule, everywhere:** a calendar day in Asia/Dubai that is **not in the future and not before the project start date** (`TOC_COMPLETION_DATE_INVALID` with `params.reason` `future` or `before_project_start`). Set by the recommend decision, and corrected by the consultant until certification (section 5.1), immutable after. `CHECK (status <> 'certified' OR completion_date IS NOT NULL)` |
| `completion_date_corrected_at`, `completion_date_corrected_by` | timestamptz, uuid NULL | Set when the date is corrected after `recommend`. Shown to the issuer. The audit event holds the old and the new date |
| `conditions` | text NULL | Conditions of taking over, free text. Money guard applies (this is where a retention figure would be typed, and it is refused) |
| `certified_at`, `certified_by`, `certified_by_org_id` | | Server time, the issuer and the issuer's organisation |
| `signature_event_id` | uuid NULL | The platform signature of the issuer (U-14). Required for the certificate (section 5.2) |
| `certificate_document_version_id` | uuid NULL | The rendered, signed certificate (ADR-0017). Set by the document job |
| `prerequisites_regressed` | boolean NOT NULL DEFAULT false | Set when the gate that passed at request fails again before certification (section 5.5). A flag for the reviewers, not a state |
| `workflow_instance_id` | uuid NULL | The current instance |
| `row_version` | | |

Constraints: partial unique indexes so that only one TOC per scope is open at a time: `UNIQUE (tenant_id, project_id, COALESCE(section_id, '00000000-0000-0000-0000-000000000000')) WHERE status IN ('draft', 'requested', 'under_inspection', 'recommended', 'refused')`, and one `certified` per scope: the same index `WHERE status = 'certified'`. A `refused` TOC keeps its scope and is re-requested on the same row until it is withdrawn. A `whole` TOC cannot be requested while a section TOC is open (`422 TOC_SCOPE_OVERLAP`) and a section TOC cannot be requested after a `whole` TOC is certified. After sections are certified, a `whole` TOC covers every location not covered by a certified section TOC. Indexes `(tenant_id, project_id, status)` and `(tenant_id, project_id, certified_at)`.

**The two dates.** `completion_date` is the date the works were complete, recorded by the consultant, and `certified_at` is the server time of certification. They are different facts, both immutable once certified. UAE Civil Transactions Law liability is described as running from delivery to the employer and commonly read as the taking-over date (spec 04 UAE-8, lifecycle section 2.5), which is **UNVERIFIED** from an official text. The platform stores both dates so that any reading of the law can be applied later, and it does not compute a liability period (out of scope, L-049).

#### `toc_outstanding_items` (class WSH, insert-only)

The schedule of outstanding items that spec 04 §5.8 attaches to the certificate: what is still open and does not block the taking over.

| Column | Type | Notes |
| --- | --- | --- |
| `toc_id`, `round_no`, `snapshot_no` | | The round the schedule was taken at and the snapshot within the round (1 at `recommend`, 2 at certification). `UNIQUE (tenant_id, toc_id, round_no, snapshot_no, record_id)` |
| `kind` | text NOT NULL | `snag` (a non-critical snag not accepted or waived) or `closeout_item` (an optional item not accepted, or a required item waived) |
| `record_id`, `record_ref` | uuid, text | A plain id and the reference at snapshot time. Titles are not copied, so a renamed record shows its current title (ADR-0015 `describe`) |
| `status_at_snapshot` | text NOT NULL | The record's status code |
| `owner_org_id` | uuid NOT NULL | The organisation that must clear it |

The schedule is written at `recommend` as snapshot 1 and again at certification as snapshot 2, so the certificate lists what was open on the day it was signed. Nothing is deleted.

### 2.7 Package issues and snapshots

#### `handover_package_issues` (class WSH, insert-only)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `HPK-<project>-<seq>` |
| `scope_kind`, `section_id` | | As on the TOC |
| `toc_id` | uuid NULL | Set when the issue is made after a TOC of the scope is certified |
| `transmittal_id` | uuid NOT NULL | The `for_record` transmittal of design 02. A plain id |
| `item_count` | integer NOT NULL | |
| `manifest_sha256` | text NOT NULL | SHA-256 over the sorted list of `(item ref, round_no, file_sha256)` of every item in the issue |
| `supersedes_issue_id` | uuid NULL | A later issue of the same scope supersedes the earlier one and leaves it intact |
| `issued_by`, `issued_by_org_id`, `issued_at` | | |

`handover_package_issue_items`: `issue_id`, `item_id`, `round_no`, `document_version_id`, `file_sha256`, insert-only. The recipients live on the transmittal (`transmittal_recipients`), not here.

#### `handover_readiness_snapshots` (class WSH, derived)

One row per scope and Asia/Dubai calendar day, written only by the daily job (a `GET` never changes state, conventions section 1.2 rule 5).

| Column | Type | Notes |
| --- | --- | --- |
| `project_id`, `section_id` | uuid, uuid NULL | `section_id` NULL is the whole project |
| `snapshot_date` | date NOT NULL | `UNIQUE (tenant_id, project_id, COALESCE(section_id, nil), snapshot_date)` |
| `readiness_bp` | integer NOT NULL | 0 to 10000. Never null, because the authority component always has a unit (section 3.1) |
| `total_units`, `met_units`, `blocking_count`, `waived_units` | integer NOT NULL | Unweighted sums over the applicable components |
| `authority_total`, `authority_met`, `package_total`, `package_met`, `quality_total`, `quality_met` | integer NOT NULL | The component counts |
| `weights_hash` | text NOT NULL | Hash of the three weights in force, so a weight change is visible in the history |
| `computed_at` | timestamptz NOT NULL | |

The snapshot is derived data. The meter never reads it for the answer (HO-5), only for the trend, the forecast and change detection.

### 2.8 Attestations (fail-closed conditions)

Three conditions cannot be decided by the platform and fail closed: an authority list that is not verified or is empty, a scope with no required package item, and quality records (hold points and critical snags) while the quality module keeps neither. Each needs a person to take responsibility.

#### `handover_attestations` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id` | | |
| `kind` | text NOT NULL | `authority_outputs`, `package_not_required` or `quality_records` |
| `section_id` | uuid NULL | NULL is the whole project. A section attestation applies to that section only |
| `reason` | text NOT NULL | Why the attester accepts it, for example "the emirate list is not seeded and the building completion certificate and the civil defence certificate are filed under ARQ-12 and ARQ-14". Money guard applies |
| `attested_by`, `attested_org_id`, `attested_at` | | The user and the **employer participant** of the main contract. Needs `toc:approve` |
| `revoked_at`, `revoked_by` | | The employer can revoke it. Insert-only apart from these two columns |
| `gate_coverage_at_attest` | text NULL | `verified`, `partial` or `none`, as `HandoverGate.evaluate` returned it at that moment, for the audit |

At most one active (not revoked) row per `(project, kind, section)`. An attestation is **valid only while the condition it covers exists**: if the authority list becomes verified and non-empty, or the package gains a required item, it stops counting and is shown as `superseded` (no row change, computed). It is audited as `handover_attestation.recorded` and `.revoked`.

## 3. The readiness meter

### 3.1 Definitions

A **scope** is the whole project or one section. For a scope the meter has three **components**, and each component is a set of **units**, where a unit is either met or unmet:

| Component | A unit is | Met when | Source |
| --- | --- | --- | --- |
| `authority` | One counted requirement of the `handover` gate (not informational, not withdrawn, not not-applicable) | its state is `met` or `waived` | `HandoverGate.evaluate` (PR #96) |
| `package` | One `closeout_item` of the scope with `required = true` and `applicability = 'applies'` | its status is `accepted` or `waived` | This module |
| `quality` | One hold point on an active ITP of the scope, or one critical snag of the scope | the hold point is released, or the critical snag is accepted or waived | `QualityHandoverInputs` (PR #82) |

For each component, `total_c` is the number of units and `met_c` the number of met units. A component with `total_c = 0` is **not applicable** (only `quality` can be, see below). Its weight is removed and the others are renormalised. The three weights `w_authority`, `w_package`, `w_quality` are the project's `handover_settings` values in basis points (default 3000, 4000 and 3000, a product default and not a legal value), and `A` is the set of applicable components.

**Fail-closed units.** Two conditions add one synthetic unit to a component, so that an empty or unverified scope can never read as complete:

- **Authority.** `HandoverGate.evaluate` returns `coverage` (`verified`, `partial` or `none`) and the counted items (PR #96, section 5.1, now on `main`). If `coverage` is not `verified`, or the counted set is empty, the `authority` component gets one extra unit "authority outputs not verified". It is met only by an active `authority_outputs` attestation (section 2.8). The component therefore always has at least one unit.
- **Package.** If the scope has no required, applicable package item, the `package` component has one unit "package not declared". It is met only by an active `package_not_required` attestation.

The blocking list shows these units with `kind = 'attestation_required'` and `heldByRole = 'employer'`. The meter returns the warnings `authority_coverage_partial`, `authority_coverage_none`, `authority_set_empty` and `package_empty`, and, when attested, `authority_outputs_attested` and `package_not_required_declared`.

### 3.2 The formula

```text
-- A is never empty: the authority component always has at least one unit (section 3.1)
W            = sum over c in A of w_c
readiness_bp = floor( 10000 * sum over c in A of ( w_c * met_c / total_c ) / W )
blocking_count   = sum over c of ( total_c - met_c )
```

- **Exact arithmetic.** The sum is computed with integer fractions (a common denominator, `BigInt`), never with floating point, so two platforms and two runs give the same basis points. A property test compares the implementation with an independent rational implementation over random inputs.
- **Rounded down.** Because the result is floored, `readiness_bp` is `10000` if and only if every applicable component has `met_c = total_c`, that is, if and only if `blocking_count = 0`. A single unmet unit among any number of units gives at most `9999`. The invariant `readiness_bp = 10000 <=> blocking_count = 0` is a property test (AC-HO-6).
- **Display.** The web client shows `readiness_bp / 100` with two decimals, truncated, and shows "100%" only for `10000`.
- **One unit, one vote.** Inside a component every unit weighs the same: a keys receipt counts as much as an O&M manual. This is deliberate and simple. The weights between components are the project's lever (section 14.2, Q-3 asks the leader to confirm the defaults).
- **Waived counts as met, and is shown.** The same as the authority design (AA-6): a waiver is an approved decision, so it meets the unit, and `waived_units` is returned beside the percentage so a meter of 100% made of waivers is visible.

### 3.3 The blocking list

`blockingItems` lists every unmet unit of an applicable component, ordered by `dueOn` ascending (nulls last), then component, then `ref`, with the party that must act:

```ts
interface BlockingItem {
  component: 'authority' | 'package' | 'quality';
  kind: 'requirement' | 'closeout_item' | 'hold_point' | 'critical_snag';
  recordId: Uuid;                 // plain id, hydrated by the owning module's describe()
  ref: string;
  state: string;                  // the owning module's status code
  heldByOrgId: Uuid | null;       // the organisation whose move it is (see below)
  heldByRole: 'provider' | 'reviewer' | 'authority_obtainer' | 'assigned_trade' | 'unassigned';
  dueOn: IsoDate | null;
  ageDays: number | null;         // days since the unit last changed hands, project calendar
  blockerId: Uuid | null;         // set when a register blocker exists for it
}
```

`heldByOrgId` is the **ball in court**: the provider organisation when an item is `draft`, `returned` or `reopened`, the main contractor (the `via` organisation) when it is `with_contractor` (even while the round is back with the subcontractor, because outside the chain nobody can see the bounce), the reviewer's organisation when it is `in_review`, the obtaining organisation for an authority requirement, the assigned subcontractor for a critical snag, and NULL (with `heldByRole = 'unassigned'`) when nobody holds it. This is what lets the contractor see exactly what blocks handover and the owner see who is holding it. A subcontractor sees only the rows it holds or provides (the own-scope rule), and the project-level percentage is shown to it only if `toc:view` is in its ceiling (section 14.2, Q-10).

### 3.4 Worked examples

Weights 3000, 4000, 3000 in every example unless stated. Unless stated, the authority list is verified and non-empty and the package has required items, so no synthetic unit applies.

**Example 1, a project close to handover.** Authority gate: 12 counted requirements, 9 met or waived. Package: 40 required items, 30 accepted or waived. Quality: 50 hold points on active ITPs with 46 released, and 10 critical snags with 8 accepted. So `quality_total = 60` and `quality_met = 54`.

```text
p_authority = 9/12  = 0.75      p_package = 30/40 = 0.75      p_quality = 54/60 = 0.90
sum         = 3000*0.75 + 4000*0.75 + 3000*0.90 = 2250 + 3000 + 2700 = 7950
W           = 10000
readiness_bp = floor(10000 * 7950 / 10000) = 7950   (79.50%)
blocking_count = 3 + 10 + 6 = 19
```

**Example 2, a component that is not applicable.** No ITP or snag is recorded yet (`quality_total = 0`). Authority 6 of 8, package 10 of 20.

```text
A = {authority, package}      W = 3000 + 4000 = 7000
sum = 3000*(6/8) + 4000*(10/20) = 2250 + 2000 = 4250
readiness_bp = floor(10000 * 4250 / 7000) = floor(6071.43) = 6071   (60.71%)
```

The response adds the warning `quality_not_started` (no hold point or critical snag recorded), so a meter that is high only because nothing was recorded is visible. It does not block.

**Edge case 1, no items.** A new project: the package has no item, the authority list is not seeded (`coverage = none`), and no hold point or snag exists. Authority gets one synthetic unit, package gets one, and `quality` is not applicable. `authority 0/1`, `package 0/1`, so `readiness_bp = floor(10000 * (3000*0 + 4000*0) / 7000) = 0`, `blocking_count = 2`, `state = 'not_started'`, warnings `authority_coverage_none` and `package_empty`. It is never 100%, never `null`, and the countdown and forecast still show. The blocking list says what is needed: an authority list or the employer's `authority_outputs` attestation, and a checklist or the employer's `package_not_required` declaration. With both attested and nothing else, `authority 1/1` and `package 1/1`, so `readiness_bp = 10000` with the warnings `authority_outputs_attested` and `package_not_required_declared`: a person has taken responsibility, and the TOC review steps see the two attestations and their reasons.

**Edge case 2, everything waived.** Authority 4 of 4 met, quality 8 of 8, and the package has 12 required items, all waived (each by an approved `04.closeout_waiver`).

```text
p = 1 for all three  ->  readiness_bp = 10000, blocking_count = 0, waived_units = 12
```

The response sets `warnings: ['package_all_waived']` and the owner dashboard shows "100% (12 waived)". The gate passes, because every waiver was a recorded decision, and the TOC review steps see the list of waivers before they decide.

**Edge case 3, an item rejected after acceptance.** Authority 12 of 12, quality 60 of 60, package 40 required items with 39 accepted: `sum = 3000 + 4000*0.975 + 3000 = 9900`, so `readiness_bp = 9900`. The consultant reopens one accepted item (section 4.2) and 38 are now accepted: `sum = 3000 + 4000*0.95 + 3000 = 9800`, `readiness_bp = 9800`. The meter went down, and that is correct. If a TOC for the scope is `requested` or `under_inspection`, `prerequisites_regressed` is set on it, the reviewers are notified, and certification is refused by `assertIssuable` with `CLOSEOUT_ITEMS_OPEN` (`params.openCount = 2`) until the item is accepted again.

**Edge case 4, a weight change.** Changing the weights is audited and changes the percentage but not `blocking_count`. The snapshot carries `weights_hash`, so the history shows the step, and a test fixes the weights and asserts the percentage for a fixed set of counts.

### 3.5 Countdown, forecast and band

The countdown is **not computed here**. The progress design owns the handover milestone and exposes `handoverMarker { plannedDate, forecastDate, certifiedDate, daysLeft }` (`docs/design/live-progress-report.md`, section 3.7 and 4.4), and this module reads it through the `Milestones` port. That `forecastDate` is a forecast of **progress** reaching 100%. The meter adds one more, a forecast of **readiness**:

```text
rate_per_day   = (met_units_today - met_units_28_days_ago) / 28        -- from snapshots, unweighted
remaining      = total_units_today - met_units_today
forecastReadyOn = today + ceil(remaining / rate_per_day)               -- null when rate_per_day <= 0
                                                                          or fewer than 14 days of snapshots
```

**Band** (a closed enumeration):

| Band | When |
| --- | --- |
| `certified` | The whole-project TOC is `certified` (or, for a section, that section's TOC) |
| `overdue` | Not certified and today is after `plannedDate` |
| `at_risk` | `forecastReadyOn` is after `plannedDate` |
| `on_track` | `forecastReadyOn` is on or before `plannedDate` |
| `no_forecast` | No planned date, a non-positive rate, or too little history |

**Worked example.** Today there are `total_units = 160` and `met_units = 130`. Twenty-eight days ago `met_units` was 74. Then `rate = 56 / 28 = 2.0` units per day and `remaining = 30`, so `forecastReadyOn = today + 15 days`. With `plannedDate = today + 20 days` the band is `on_track` with 5 days of slack. With `plannedDate = today + 10 days` it is `at_risk`, 5 days late. The forecast is unweighted on purpose: it estimates how long the remaining work takes, not how the percentage moves, and it is stated as an estimate in the response (`forecast.method = 'recent_rate_28d'`). New snags or items raise `total_units` and push the forecast out, which is the honest answer. Q-9 asks the leader whether to keep it.

## 4. The package: providers, review and issue

### 4.1 Item states

```mermaid
stateDiagram-v2
    [*] --> draft: item created or generated
    draft --> in_review: provider (a contractor) submits a round
    draft --> with_contractor: main contractor enters the subcontractor's item (L-061)
    with_contractor --> in_review: main contractor approves and forwards
    note right of with_contractor: a main-contractor return and a resubmission stay inside with_contractor and write nothing on the item
    in_review --> accepted: consultant approves
    in_review --> returned: consultant returns
    returned --> in_review: provider (a contractor) resubmits a new round
    returned --> with_contractor: main contractor reworks it after a consultant return
    accepted --> reopened: consultant reopens with a reason
    reopened --> in_review: provider resubmits a new round
    draft --> waived: waiver approved
    returned --> waived: waiver approved
    draft --> not_applicable: host or consultant sets not applicable
    waived --> [*]
    not_applicable --> [*]
```

| Transition | Who and permission | Rule and check |
| --- | --- | --- |
| Create or edit an item (title, provider, due date, section) | The main contractor, the host or the consultant (`closeout:create`, `closeout:edit`) | Editable while `draft`, `returned` or `reopened`. `required` may be turned off only by the host or the consultant (`closeout:approve`). A provider can change its own `handler_user_id` and `due_on` |
| Attach files | The provider organisation (`attachment:add` plus `closeout:edit`) | Files are attachment links with role `handover_document` on the item. They are not part of the record until submit |
| Submit | The provider organisation (`closeout:submit`) | At least one file or linked as-built revision (`CLOSEOUT_FILES_REQUIRED`). `price_free_declared` true (`CLOSEOUT_PRICE_FREE_DECLARATION_REQUIRED`). A reviewer resolved (design 02 `ROUTE_UNRESOLVED`). For `as_built_drawing`, at least one published as-built revision of the item's discipline (`CLOSEOUT_AS_BUILT_REQUIRED`). A contractor's item writes a WSH round and starts `04.closeout_review`. A subcontractor's item moves its GRT draft round to `submitted`, starts `04.closeout_contractor_check` on it, and on the first submission sets the item status `with_contractor` |
| Contractor check | The main contractor for the provider's chain (`closeout:review`) | Only when `via_participant_id` is set. Outcomes `approved` (the decision carries `priceFreeDeclared: true`, and the handler forwards, section 2.4) or `revise_and_resubmit` (the GRT round is `returned`, the item is **not** written, nothing is forwarded) |
| Accept or return | The consultant participant (`closeout:review`) | Outcomes `approved` (item `accepted`) or `revise_and_resubmit` (`returned`). A returned decision needs a comment, held on the decision (ADR-0014) and not on the item |
| Waive | The employer side (`closeout:approve`) through `04.closeout_waiver` | Only an item that is not `accepted`. Needs a reason. The item is `waived` when the instance closes `approved`. A rejected waiver leaves the item as it was |
| Reopen | The consultant (`closeout:reopen`) | Only an `accepted` item, with a reason (`CLOSEOUT_ITEM_NOT_REOPENABLE` otherwise). Starts a new instance linked to the earlier one (ER-9) and the item is `reopened`. Notifies the provider and the main contractor |
| Set not applicable | The host or the consultant (`closeout:approve`) | A reason is required. The item leaves the meter and the gate |

A subcontractor never accepts, reopens or waives, and never sees another organisation's item (own-scope rule).

### 4.2 Reopening an accepted item

Reopening is the "rejected after acceptance" case. The engine never reopens a closed instance (ER-9), so the use case calls `start` with `previousInstanceId` and a fresh round is created only when the provider resubmits. Until then the item is `reopened`, the previous accepted round stays in `closeout_item_rounds` with its manifest hash, and the meter counts the unit as unmet. A package issue that already delivered the accepted round is not changed: it is a snapshot (section 4.5). The next issue of the scope supersedes it.

### 4.3 The review templates

Registered with `registerNotificationType` and `registerRecordType` at boot (ADR-0014 D1). There are **two review templates on two record types**, so that the engine's own rows never reveal the loop between a subcontractor and the main contractor: `04.closeout_contractor_check` on the record type `closeout_item_round` (GRT, visible only to its grantees, one step `contractor_check`) and `04.closeout_review` on the record type `closeout_item` (WSH, one step `consultant_review`). A contractor's item runs only the second. Facts are ids and enumerations only: `category`, `required`, `sectionId`, `hasMepReviewer`. No free text, no amount, no personal data (ADR-0014 D1).

| Step | Assignee rule | Permission | Outcomes | Constraints and SLA |
| --- | --- | --- | --- | --- |
| `contractor_check` (template `04.closeout_contractor_check`) | `role_in_participant`: the `via_participant_id` | `closeout:review` | `approved`, `revise_and_resubmit` | `actor_not: ["instance.submitter"]`. SLA 3 business days (product default). Closing `approved` forwards the round to the consultant side (section 2.4) |
| `consultant_review` | `role_in_participant`: the `reviewer_participant_id` | `closeout:review` | `approved`, `revise_and_resubmit` | `actor_not: ["instance.submitter"]`. The two steps are in different instances, so a step key cannot be named across them. Instead the forwarding passes the approving user of `contractor_check` (stored as `contractor_approved_by` on the GRT round) to the consultant instance as an `actor_not` step parameter (an ADR-0014 step parameter, `facts.forwardedByUserId` as an id with no free text). The same organisation may hold both roles, because the host appointed it, but the same person can never pass both checks. SLA `review_sla_days` from the project settings. Escalation to the consultant's project lead, then to the developer's project manager. Never auto-approves (ADR-0014 D5, no `allow_deemed`) |

The `RecordStateHandler` runs inside the engine's transaction. It writes the round outcome, sets the item status and `accepted_*`, appends the audit event and the outbox event `closeout_item.status_changed.v1`, and, on a return after the SLA, closes any register blocker the module raised. It is idempotent and never calls the engine's write API.

**Forwarding needs one engine addition, and it is a hard dependency.** The handler of `04.closeout_contractor_check` must not call the engine's write API (ADR-0014 D1), yet forwarding has to start `04.closeout_review` in the same transaction. This design requests that the handler may return `followOn: { templateKey, recordRef, factsPublic }`, which the engine starts after the handler returns, in the same transaction (**ER-10**, the next free number after ER-9 on `main`, section 13.1). **There is no fallback**: a module command that the engine calls after the decision would break D1, so forwarding is not built before ER-10 exists, and slices HO-S2 and HO-S3 (forwarding) wait for it.

**Lock order (ADR-0014 D8).** The engine's one order is (1) the module record row, (2) the `workflow_instance` row, (3) steps and timers, (4) work items, (5) the outbox, (6) the audit chain. For the record type `closeout_item_round`, `lockRecord(tx, recordRef)` locks the **parent `closeout_item` row first and then the round row**, both as lock (1), before the instance. Starting `04.closeout_review` through `followOn` then needs the item row, which is already held, plus a new instance row, so it does not invert the order. The two instances belong to different records of the same item and a module calls the engine at most once per instance per transaction.

`04.closeout_waiver`: one step `approve`, assignee the employer participant, permission `closeout:approve`, outcomes `approved` and `rejected`, `actor_not: ["instance.submitter"]`, SLA 3 business days. The reason travels in the record.

### 4.4 Who may see what

- **Items.** Every project member with `closeout:view` sees items, WSH rounds and the status of the consultant-stage step. The `contractor_check` step, its rounds, its history and its audit are visible only to the subcontractor and the main contractor (GRT). A subcontractor sees only the items it provides (the own-scope rule), because a subcontractor's O&M manual is its own deliverable and the status of another trade's manual is not its business.
- **Files.** The provider organisation and the main contractor read a subcontractor's GRT round and files. The consultant and the developer side read only WSH rounds, that is, the contractor's own submissions and the main contractor's forwarded rounds, and only until a hide (section 2.5). A file is never visible to an unrelated subcontractor. Reading also needs `document:view` (spec 01 R-17).
- **Comments of a review decision** are held by the engine on the decision (ADR-0014 D9, non-commercial instance) and shown to the chain.

### 4.5 Issuing the package to recipients

The package issue delivers what is accepted. It is a command by a main contractor for **its own package**: the items its company provides. It needs no required item of those open and at least one accepted (`PACKAGE_NOT_COMPLETE` otherwise), and it can be repeated for a corrected item. With two main contractors on a project, each issues its own package, whatever the state of the other's. A new issue supersedes only an earlier issue of the same company; the database refuses any other. The caller names no item, so none can ask for another company's. The employer reads every issue, each with the company that sent it.

**Next slice: other contractors' items (leader's ruling).** The items of an enabling or other contractor belong in the package of the main contractor it works for; one that works directly for the client issues its own package, by the same rule. Participants do not record who appointed whom, and a contract record is optional, so today only a main contractor issues and those items are in no package.

1. The caller names the recipient participants: the employer, optionally the PMC, and any record-only participant such as the `fm_operator`. A recipient that is not a participant of the project is `422 REFERENCE_INVALID`.
2. The use case builds the list of the latest **accepted** round of every item of the scope that the caller's company provides, and computes the manifest hash.
3. It calls the document-control port `Transmittals.issueForRecord` (section 6.2) with purpose `for_record`, the list of document versions and the recipients, in the same transaction. Document control owns the recipient entitlement check (`TRANSMITTAL_RECIPIENT_NOT_ENTITLED`), the external link for a recipient that never logs in (token hashed, expiry, passcode and download limits as in design 02 section 2.8), and the receipt timestamps.
4. It inserts `handover_package_issues` and its items and writes the audit event and `package.issued.v1`.

Record-only recipients, the FM operator included, receive **an external link and nothing else**. They have no login, no dashboard and no feature (L-042, PARTIES). The link lifetime is document control's default of 14 days with a hard maximum of 90, which may be too short for an operator who collects the pack later, and Q-7 asks about it. A new issue supersedes the same company's old one, and the old external links are revoked by document control when the transmittal is superseded.

## 5. The taking-over certificate

### 5.1 State machine

```mermaid
stateDiagram-v2
    [*] --> draft: contractor creates a TOC for a scope
    draft --> requested: contractor requests (gate passes)
    requested --> under_inspection: consultant opens inspection
    under_inspection --> recommended: consultant recommends
    under_inspection --> refused: consultant refuses (outstanding items block)
    recommended --> certified: issuer certifies (gate passes again)
    recommended --> refused: issuer returns
    refused --> requested: contractor re-requests (round n+1)
    draft --> withdrawn: contractor withdraws
    requested --> withdrawn: contractor withdraws before inspection
    certified --> [*]
    withdrawn --> [*]
```

`certified` is the state that spec 04 §5.8 calls Certified and that FIDIC-style contracts call issuing the Taking-Over Certificate. It is terminal. A certified TOC is immutable apart from `certificate_document_version_id`, which the document job sets once. A mistaken certification is not corrected here: nothing in the brief or the specs defines a void, and Q-8 asks the leader whether one is wanted.

| Transition | Who and permission | Rule and check |
| --- | --- | --- |
| Create a draft | The main contractor, or the MEP contractor for an MEP section (`toc:create`) | A scope (the whole project, or a section when sectional handover is on). `TOC_SCOPE_OVERLAP` if another TOC of an overlapping scope is open |
| Edit | The requesting organisation (`toc:create`) | Only `draft` or `refused` (`TOC_NOT_EDITABLE`). `conditions` and the requested scope |
| Request | The main contractor's project manager (`toc:submit`) | Resolves the contract form and the issuer (`TOC_ISSUER_NOT_RESOLVED`), runs the gate (section 5.4), starts `04.toc` |
| Inspect | The supervision or lead consultant resident engineer, and the MEP consultant for MEP scopes (`toc:review`) | Step `inspect`, recorded as a decision with outcome `approved` (inspection satisfactory) or `revise_and_resubmit` (refuse, outstanding items block) |
| Recommend | The consultant (`toc:review`) | Records `completion_date` and attaches the schedule of outstanding items. `TOC_COMPLETION_DATE_INVALID` under the one rule of section 2.6. Outstanding items are a snapshot: the snags stay open in the quality module after `certified`, and nothing here closes them |
| Correct the completion date | The consultant organisation that recommended (`toc:review`) | `PATCH /tocs/{tocId}` with `If-Match` and the body `{ "completionDate": "..." }` only, while `under_inspection` or `recommended`. The same rule as above. It is audited with the old and new dates, sets `completion_date_corrected_at`, increments `rowVersion` and notifies the issuer. The recommendation's signature stays in the audit as of its time, and the issuer's signature at certification covers the final date. After `certified` it is `TOC_NOT_EDITABLE` |
| Certify | The issuer of section 5.3 (`toc:certify` or `toc:approve`) | Signature required, fresh re-authentication (step-up), the gate again (section 5.5) |
| Withdraw | The requesting organisation | Only before `recommended` (`TOC_NOT_WITHDRAWABLE`). Closes the instance as `withdrawn` |

### 5.2 The ADR-0014 template `04.toc`

Record type `toc`. Facts: `scopeKind`, `sectionId`, `contractForm`, `issuerKind`, `hasMepConsultant`. Registered at boot with the other templates. The state handler maps each outcome to the TOC status and writes the audit and outbox rows in the engine's transaction.

| Step | Assignee rule | Permission | Outcomes | Constraints, signature and SLA |
| --- | --- | --- | --- | --- |
| `inspect_main` | `role_in_participant`: the supervision consultant, otherwise the lead consultant | `toc:review` | `approved`, `revise_and_resubmit` | `actor_not: ["instance.submitter"]`. SLA 7 calendar days (product default, Q-2 notes that the contract may set another). Never `allow_deemed` |
| `inspect_mep` (`when facts.hasMepConsultant`), parallel with `inspect_main`, join `all` | `role_in_participant`: the `mep_consultant` | `toc:review` | `approved`, `revise_and_resubmit` | Same. The group result is the worst-ranked decision (ADR-0014 D2 `group_outcome`) |
| `recommend` | `role_in_participant`: the consultant that holds `inspect_main` | `toc:review` | `approved` (recommend certification), `revise_and_resubmit` | `actor_not: ["instance.submitter"]`. Signature required (U-14): the recommendation is the consultant's signed opinion |
| `issue_engineer` (`when facts.issuerKind = 'engineer'`) | The participant holding the contract role `engineer` (through `ContractRoles`) | `toc:certify` | `approved` (certify), `revise_and_resubmit` (return) | `actor_not: ["instance.submitter", "step:recommend.actor"]`. Signature required, step-up required. SLA from the contract term when known, else 7 calendar days |
| `issue_employer` (`when facts.issuerKind = 'employer'`) | The `employer` participant of the main contract | `toc:approve` | `approved`, `revise_and_resubmit` | `actor_not: ["instance.submitter", "step:recommend.actor"]`. Signature required, step-up required |

- **No deemed outcome.** Some FIDIC editions provide that a Taking-Over Certificate is deemed issued if the Engineer does not act in a stated period (UNVERIFIED, section 14.3). ADR-0014 D5 allows `deemed_accepted` only where the template or the contract provides it, and **this design builds none**: a TOC is a legal certification and a clock must not issue it without a person. Q-8 asks whether a contract provision should be supported.
- **Signature.** The module implements `SignableRecordPort` for `toc` (`docs/design/digital-signatures-basic.md`): `load(recordRef, expectedVersion, actor)` returns the canonical snapshot (reference, scope, completion date, conditions, the schedule of outstanding items and its hash, the readiness at the time, the issuer kind) and the attachment manifest. The decision carries `signatureEventId` and `signature_event_id` is copied onto the TOC in the state handler. A certification without it is `422 SIGNATURE_REQUIRED`, the engine's code. **Step-up:** the `recommend` and `issue_*` decisions need a fresh authentication from the platform's own realm. Without it the engine answers `401 STEP_UP_REQUIRED` with the RFC 9470 challenge (ADR-0014 D6), and the client re-authenticates and retries with a new `Idempotency-Key`.
- **The certificate document** is an ADR-0017 job with template `handover.toc_certificate`: bilingual, PDF/A-2u, `commercialScope: none`, the TOC data, the schedule of outstanding items and the signature block. It is queued by the state handler through the outbox (no file work inside the engine's transaction) and attached to the TOC when it is ready.

### 5.3 Who issues: roles per contract form

The issuer is derived from the main contract's form and roles, never typed and never chosen by the requester. The rule is one pure function, `resolveIssuer(contractForm, contractRoles)`, with a table-driven test.

| Contract form | Issuer | Resolution | If it cannot be resolved |
| --- | --- | --- | --- |
| `fidic_red` (employer design, an Engineer administers) | `engineer` | The participant holding the contract role `engineer` on the main contract | `422 TOC_ISSUER_NOT_RESOLVED` at request, with `params.contractForm` |
| `fidic_yellow` (contractor design-build, an Engineer administers) | `engineer` | The same | The same |
| `fidic_silver_epc` (EPC, often no Engineer, **UNVERIFIED**) | `employer` | The `employer` participant of the main contract. A named `engineer` role, if present, is **not** used | None: the employer always exists |
| `bespoke` | `engineer` if a participant holds the role `engineer` on the contract, otherwise `employer` | Role presence decides. The requester cannot override it | None |
| contract form not yet recorded (no contract header before spec 05) | `employer`, with `issuerKind` shown as `employer (default)` | The `developer` participant of the project | Q-3 asks the leader to confirm this fallback |

The consultant who recommends is always a consultant participant (`lead_consultant`, `supervision_consultant`, `mep_consultant`), whatever the form: **the consultant recommends and the form decides who certifies.** A PMC acts for the employer only by delegation of the employer participant, or by holding the role on the contract (Q-11).

Sources and status: FIDIC describes the Red Book as employer design with an Engineer, the Yellow Book as contractor design-build and the Silver Book as EPC, often with no Engineer ([FIDIC, which contract to use](https://fidic.org/bookshop/about-bookshop/which-fidic-contract-should-i-use), read in the lifecycle research for the 1999 suite). **UNVERIFIED:** which clause carries the taking-over certificate, which party the 1999 and 2017 Silver Books name, and what the UAE particular conditions say. FIDIC contract text is sold, not published, and was not read. The table is the behaviour the owner's brief asks for, and a client contract can differ, so the contract form and roles are inputs and the mapping is data in `packages/contracts`, not code.

### 5.4 The prerequisite gate

One pure function, `assertIssuable(tx, { projectId, scope, asOf })`, in `toc/domain/gate.ts`. It reads three ports and one table, in the caller's transaction and session, and throws the first failing check. The order is fixed, so a failure is reproducible, and the same function runs at request (section 5.1) and at certification (section 5.5). `GET /handover-meter` shows all four results at once, so a user never has to fail a request to learn what is missing.

| Order | Check | Passes when | 422 code | `params` |
| --- | --- | --- | --- | --- |
| 1 | Hold points | No hold point on an active ITP of the scope is unreleased | `HOLD_POINTS_UNRELEASED` | `unreleasedCount` |
| 2 | Critical snags | No critical snag of the scope is open (not `Accepted` or `Waived`) | `CRITICAL_SNAGS_OPEN` | `openCount` |
| 3 | Package | The scope has at least one required, applicable item (or an active `package_not_required` attestation), and every required item is `accepted`, `waived` or `not_applicable` | `CLOSEOUT_CHECKLIST_EMPTY` when the scope has no required item and no attestation, otherwise `CLOSEOUT_ITEMS_OPEN` | `openCount`, `items[]` (at most 20: `ref`, `status`) for the second |
| 4 | Authority | (a) `HandoverGate.assertReady` passes: the building completion certificate, the civil defence certificate, the final survey and the utility connections are recorded and valid, and every `completion_request` item is still met (PR #96 section 5.2); then (b) `coverage` is `verified` and the counted set is not empty, or an active `authority_outputs` attestation exists | (a) `MANDATORY_APPROVAL_MISSING` (the authority design's code, unchanged); (b) `AUTHORITY_OUTPUTS_UNVERIFIED` | (a) `gateKey = 'handover'`, the counts and at most 20 items, as that design defines; (b) `coverage` |

Notes:

- **Checks 1 and 2 are spec 04 R-45.** The third condition of R-45, "a required T&C certificate for a system in scope is missing", is covered by check 3: in R1 a commissioning certificate is a package item of category `test_commissioning_certificate`, because the T&C records are R4 (section 1.2).
- **Non-critical snags and optional items do not block.** They go on the schedule of outstanding items (section 2.6), as spec 04 R-45 says.
- **The checks use the same population as the meter**, including the synthetic units of section 3.1, so a gate that passes and a meter that says 100% cannot disagree. A test asserts that for random fixtures `assertIssuable` passes if and only if `blocking_count = 0` for the scope (AC-HO-9).
- **Why a fixed order and a code per rule.** One generic "not ready" code with a list would hide the rule. Conventions section 6.2 asks for one specific code per rule, and a client or a test can branch on each. A gate that cannot see its evidence refuses, because failing open on an unseeded emirate would let a certificate be signed over nothing (leader ruling).
- **A failure at request time** returns the code and creates nothing: the TOC stays `draft`.

### 5.5 Certification and regression

At `issue_*` the state handler calls `assertIssuable` again, inside the engine's transaction, and a failure there rolls the decision back with the same 422 code. Between the request and the certification, any of the four populations can regress (a reopened item, a failed authority inspection, a new critical snag). The daily meter job and the event handlers set `tocs.prerequisites_regressed = true` and notify the reviewers as soon as `assertIssuable` would fail for a TOC in `requested`, `under_inspection` or `recommended`. The flag is information. The authority is the re-check at certification.

**The race, and its lock (leader ruling).** Between the read of the four populations and the commit of the certification, another transaction can change a population (reopen an item, waive one, log a critical snag, release or add a hold point, change a requirement). Without a lock the gate can pass on a snapshot that is already false. A platform helper `withProjectGateLock(tx, projectId, mode)` takes a per-project transaction advisory lock, `pg_advisory_xact_lock` (exclusive) or `pg_advisory_xact_lock_shared`, on a key derived from the tenant and the project (the two-integer form, so that two projects' keys are unlikely to collide. A collision only adds waiting and never gives a wrong result), and releases it at commit:

- **Exclusive** in the certification step, **after** the engine's record and instance locks (ADR-0014 D8) and **before** `assertIssuable`.
- **Shared** in every writer that changes a gate population: reopen, waive, not-applicable and attestation in this module, and, by request, the critical-snag and hold-point writers of quality and the requirement writers of the authority design (section 13.1). Shared holders do not block each other, so ordinary work is not serialised. A certification waits for in-flight writers and blocks new ones for its short transaction, bounded by `lock_timeout` (product default 2 seconds). A timeout is `503 HANDOVER_GATE_BUSY` with `Retry-After` (its own code, because `SERVICE_UNAVAILABLE` means a dependency is down), and the client retries.
- **Not SERIALIZABLE.** Serializable isolation protects only transactions that are all serializable, and the writers live in other modules. An advisory lock works across modules because every writer calls the same helper. A fitness test fails the build if a writer of a gate population does not call it.
- **No deadlock.** The certification takes record, instance, then the gate lock. A writer takes the shared gate lock first and then its own item or instance lock, and never needs the TOC row, so the two orders cannot form a cycle. A concurrent test runs both orders.
- **After `certified`.** A reopen that commits after the certification does not change the certified TOC, which is a recorded fact. The meter drops, the band stays `certified`, and the reopened item is listed against the project.

### 5.6 Partial and sectional handover

Sectional handover exists only if `handover_settings.sectional_enabled` is true, with the contract basis recorded (section 2.3). Then:

- A **section TOC** covers the section's locations. Its package component counts the items with `section_id = that section`. Its quality component counts hold points and critical snags whose location is inside the section's locations (a request to the quality port, section 6.2). Its authority component is **the project's `handover` gate in R1**, conservative: every project-level completion item must be met before any section is taken over. This is exact for one building completion certificate per project and over-strict when each building has its own certificate. PR #96 has no location on a requirement, and section 13.1 asks for one so that a later release can scope the gate to a section.
- A **whole TOC** after sections covers everything not covered by a certified section TOC, and its package component counts the project-wide items (`section_id IS NULL`) and the items of sections that have no certified TOC.
- **No sectional DLP, retention or bond logic** exists here (L-049). Spec 04 R-46 describes sectional TOCs starting a sectional DLP, and that half is out of scope.
- The meter returns one result per scope. The whole-project result lists the sections and each one's readiness and band.

## 6. Ports

### 6.1 Provided

| Port | Contract | Consumers |
| --- | --- | --- |
| `HandoverMeter.read(tx, { projectId, sectionId?, asOf })` | Returns the meter of section 3 (`readinessBp`, component counts, `blockingCount`, `waivedUnits`, `warnings`, `band`, `forecast`) without the long blocking list. Stable within `v1` | The dashboards design (PR #76, the owner and PMC dashboards), the progress design (the owner's "progress against handover" tile), spec 03 meetings |
| `SignableRecordPort` for `toc` | `load(recordRef, expectedVersion, actor)` as the signatures design defines | The signatures module |
| `AgendaSourceProvider.items` (P-06) | Package items due in the next 14 days, TOC steps due, and a TOC in `under_inspection` | Spec 03 meetings |
| `WorkItemSource` publications | A package item with a `handler_user_id` that is `draft`, `returned` or `reopened` (the provider's work item), due soon or overdue | ADR-0015 My Work |

### 6.2 Required

Every port below is **consumed and never redefined**. The owner is the design or PR that defines it. Where the shape this design needs is not there yet, the request is in section 13.

| Port | Owner | Use here | Status |
| --- | --- | --- | --- |
| `HandoverGate.evaluate`, `HandoverGate.assertReady` | PR #96, authority design section 5.2 | The authority component and gate check 4 | Defined. Section 13.1 asks for `GateItem.counted`, `counts.met` and `counts.total`, and an optional section scope |
| `QualityHandoverInputs.counts`, `.blocking` | PR #82 (quality), requested here | Hold points `{ total, released }`, critical snags `{ total, closed }`, open non-critical snags, and a paginated blocking list, each for a project or a set of location nodes | Requested. Replaces the "quality calls the gate" arrangement of PR #96 section 5.2. The hold-point count depends on the ITP design that PR #82 names (question T-1) and that is not written yet, so until it lands the port is a fake **in tests only**. In a running system a missing port makes check 1 refuse (fail closed), and slice HO-S5 is not enabled before the real port exists |
| `Blockers.raise`, `.resolve`, `.canView` | `docs/design/blocker-register.md` (main, follow-ups in PR #84) | A blocker for an overdue review or a late item (HO-12) | Defined. Section 13.1 asks for the source kind `handover` and a system caller |
| `resolveReviewRoute` | PR #69, design 02 section 2.13.3 | The reviewing consultant of an item and the contractor chain | Defined. Returns `ROUTE_UNRESOLVED` and `ROUTE_AMBIGUOUS` |
| `Transmittals.issueForRecord` | PR #69, design 02 section 2.8 | The package issue (section 4.5) | Requested as a port over `POST /transmittals`, recipients and `portal_link` |
| `DrawingRegister.asBuiltRevisions` | PR #69 | Published as-built revisions of a discipline, ids and hashes only, for the as-built item | Requested read port |
| `WorkflowEngine` (`registerRecordType`, `start`, `resubmit`, `systemWithdraw`) | ADR-0014, PR #43 | Templates `04.closeout_review`, `04.closeout_waiver`, `04.toc` | Defined |
| `registerNotificationType`, `describe`, the planner | ADR-0015, PR #59 | All notifications (section 9.3). No direct send | Defined |
| Document templates `handover.index` and `handover.toc_certificate`, the job service | ADR-0017, PR #60 | The package index and the certificate. Both `commercialScope: none` | Defined |
| `NumberingService.allocateNumber` | Platform (PR #101) | Every `ref` | Defined |
| `ContractRoles.forMainContract(tx, { projectId })` | Platform, ADR-0005 Amendment 4 (PR #62) and spec 05 | `{ contractId, contractForm, employerParticipantId, roleHolders: { engineer?, pmc?, ... } }` from the **WSH** contract header only, never `contract_party` | Requested. The role holders carry no amount, so they belong in the WSH header (Q-3) |
| `Milestones.handoverMarker` | `docs/design/live-progress-report.md` section 4.4 (main) | The countdown and the planned date for the band | Defined. Section 13.1 asks that E-37 certifies the `handover` milestone |
| `ParticipantDirectory` | Platform (used by PR #96 section 5.5) | Participants by party type, the appointment chain | Defined |
| Grant functions (`SECURITY DEFINER`), review stamp | ADR-0005 Amendment 2 (PR #62), `docs/design/digital-signatures-basic.md` | The grants on a GRT round, and the main contractor's review stamp on a forwarded round | Defined (grants), requested (stamp as a callable port) |
| `ProjectProfile.startDate(tx, { projectId })` | Platform, project structure (spec 01 §4.2) | The project start date for the completion-date rule. If a project has none, only the "not in the future" part applies | Requested |
| `withProjectGateLock(tx, projectId, mode)` | Platform, requested here | The advisory lock of section 5.5, called by every writer of a gate population | Requested |
| `SignatureService` and `SignableRecordPort` | `docs/design/digital-signatures-basic.md` | The TOC signatures | Defined |
| `Rules`, `Calendar` (P-12) | Platform | Business-day arithmetic and the Asia/Dubai calendar date. The only code that adds time | Defined |
| The platform money guard | `docs/api/conventions.md` section 7.8 | `MONEY_IN_TEXT` on free text | Defined |
| Attachments (ADR-0007), `AuditService.record`, the outbox (ADR-0013) | Platform | Files, audit and events, all in the caller's transaction | Defined |

## 7. API

### 7.1 Conventions

Every route is under `/v1/projects/{projectId}` (R5). JSON is camelCase (R1). A `PATCH` takes a strict schema and `If-Match` with the `rowVersion` (R2). Commands and creates require `Idempotency-Key`, stored in the platform store (R6). A list is paginated by keyset with `limit` default 50 and maximum 200 and the envelope of conventions section 2. A path id that is missing or hidden is `404 NOT_FOUND`, a body id is `422 REFERENCE_INVALID`, a stale `If-Match` is `409 STALE_VERSION`, a missing one is `428`, and every other business rule is its own `422` code (R3, R4). Decisions on workflow steps are the engine's route (`POST /workflow/steps/{stepId}/decisions`), not a route of this module.

### 7.2 Routes

| Route | Permission | Success | Codes |
| --- | --- | --- | --- |
| `GET /handover-settings`, `PATCH /handover-settings` | `closeout:view`, `closeout:admin` | 200 | `SECTIONAL_BASIS_REQUIRED`, `SECTION_HAS_TOC`, `STALE_VERSION`, `VALIDATION_FAILED` |
| `GET /handover-sections`, `POST /handover-sections`, `GET /handover-sections/{sectionId}`, `PATCH /handover-sections/{sectionId}` | `closeout:view`, `toc:create` | 200, 201 | `SECTIONAL_HANDOVER_NOT_ENABLED`, `SECTION_LOCATION_OVERLAP`, `SECTION_HAS_TOC`, `REFERENCE_INVALID`, `STALE_VERSION` |
| `GET /closeout-items`, `GET /closeout-items/{itemId}` | `closeout:view` | 200 | `NOT_FOUND`. Filters: `status`, `category`, `sectionId`, `providerOrgId`, `heldByOrgId`, `dueBefore` |
| `POST /closeout-items`, `PATCH /closeout-items/{itemId}` | `closeout:create`, `closeout:edit` | 201, 200 | `CLOSEOUT_ITEM_NOT_EDITABLE`, `MONEY_IN_TEXT`, `ROUTE_UNRESOLVED`, `ROUTE_AMBIGUOUS`, `REFERENCE_INVALID`, `STALE_VERSION` |
| `POST /closeout-items/generate` | `closeout:create` | 200 (counts created and skipped) | `VALIDATION_FAILED` |
| `POST /closeout-items/{itemId}/submit` | `closeout:submit` | 200 | `CLOSEOUT_FILES_REQUIRED`, `CLOSEOUT_PRICE_FREE_DECLARATION_REQUIRED`, `CLOSEOUT_AS_BUILT_REQUIRED`, `CLOSEOUT_ITEM_NOT_EDITABLE`, `ROUTE_UNRESOLVED`, `MONEY_IN_TEXT` |
| `POST /closeout-items/{itemId}/reopen` | `closeout:reopen` | 200 | `CLOSEOUT_ITEM_NOT_REOPENABLE` |
| `POST /closeout-items/{itemId}/waiver-requests` | `closeout:create` | 200 (starts `04.closeout_waiver` and returns the item) | `CLOSEOUT_ITEM_NOT_WAIVABLE`, `MONEY_IN_TEXT` |
| `POST /closeout-items/{itemId}/not-applicable` | `closeout:approve` | 200 | `CLOSEOUT_ITEM_NOT_EDITABLE`, `VALIDATION_FAILED` |
| `GET /closeout-items/{itemId}/rounds` | `closeout:view` | 200 | `NOT_FOUND` |
| `GET /handover-meter` (`?sectionId`) | `toc:view` | 200. The meter of section 3 with the four gate results and the top 20 blocking items. An item that is `with_contractor` appears with its status and holder only: no round, count, hash, note or file (section 2.4) | `NOT_FOUND` (a missing or hidden `sectionId` is a query id that scopes the read, conventions section 6.5) |
| `GET /handover-meter/blocking-items` | `toc:view` | 200 (keyset) | Filters `component`, `heldByOrgId`. Sort keys are never a masked field |
| `GET /handover-meter/history` | `toc:view` | 200 (the snapshots, keyset by date) | |
| `GET /tocs`, `GET /tocs/{tocId}`, `GET /tocs/{tocId}/outstanding-items` | `toc:view` | 200 | `NOT_FOUND` |
| `POST /tocs`, `PATCH /tocs/{tocId}` | `toc:create` (scope, `conditions`, in `draft` or `refused`), `toc:review` (`completionDate` only, in `under_inspection` or `recommended`) | 201, 200 | `TOC_SCOPE_OVERLAP`, `TOC_NOT_EDITABLE`, `TOC_COMPLETION_DATE_INVALID`, `SECTIONAL_HANDOVER_NOT_ENABLED`, `MONEY_IN_TEXT`, `REFERENCE_INVALID`, `STALE_VERSION` |
| `POST /tocs/{tocId}/request` | `toc:submit` | 200 | `TOC_ISSUER_NOT_RESOLVED`, `HOLD_POINTS_UNRELEASED`, `CRITICAL_SNAGS_OPEN`, `CLOSEOUT_ITEMS_OPEN`, `MANDATORY_APPROVAL_MISSING`, `TOC_NOT_EDITABLE`, `TOC_SCOPE_OVERLAP` |
| `POST /tocs/{tocId}/withdraw` | `toc:submit` | 200 | `TOC_NOT_WITHDRAWABLE` |
| `GET /handover-attestations`, `POST /handover-attestations`, `POST /handover-attestations/{attestationId}/revoke` | `toc:view`, `toc:approve` | 200, 201, 200 | The create body is `{ "authorityOutputsAttested": true, "reason": "...", "sectionId": null }` or `{ "packageNotRequired": true, "reason": "...", "sectionId": null }`, exactly one flag true (`VALIDATION_FAILED` otherwise). `MONEY_IN_TEXT`, `REFERENCE_INVALID`. Only the employer participant of the main contract (or a delegate holding `toc:approve`) records or revokes one |
| `GET /handover-package-issues`, `GET /handover-package-issues/{issueId}` | `closeout:view` | 200 | `NOT_FOUND` |
| `POST /handover-package-issues` | `closeout:submit`, `transmittal:create`, `transmittal:send` | 201 | `PACKAGE_NOT_COMPLETE`, `TRANSMITTAL_RECIPIENT_NOT_ENTITLED` (document control's), `REFERENCE_INVALID` |

The recording of `completionDate` at `recommend` travels in the decision's `formData`, validated by the template's `decisionSchema` (ADR-0014 D1) and written to the TOC by the state handler. The package index and the certificate are ADR-0017 jobs (`POST /document-templates/{templateId}/jobs`).

### 7.3 Worked example: a request that fails the gate

```http
POST /v1/projects/6f9d2c41-.../tocs/1c2e7b5a-.../request
Idempotency-Key: "<uuid-v4>"
```

```json
{
  "type": "urn:problem:closeout-items-open",
  "title": "Required handover items are not accepted",
  "status": 422,
  "detail": "Some required handover package items are not accepted yet.",
  "instance": "/api/v1/projects/6f9d2c41-.../tocs/1c2e7b5a-.../request",
  "code": "CLOSEOUT_ITEMS_OPEN",
  "requestId": "req_9b1c...",
  "params": { "openCount": 2 }
}
```

Hold points and critical snags passed (checks 1 and 2), so the first failing check is the third. The authority gate was not evaluated for this response. `GET /handover-meter` shows it.

## 8. Events

Names, versions and the envelope follow `docs/product/INTEGRATION_MAP.md` §0 and ADR-0013 D6: thin payloads (ids, status codes, dates, counts), written to the outbox in the producing transaction, at-least-once, consumers idempotent on `eventId`. **No amount, no comment, no free text and no id of a CON row** is in any event.

### 8.1 Published

| Event | Trigger | Thin payload | Consumers |
| --- | --- | --- | --- |
| `closeout_item.status_changed.v1` | An item changes status | `itemId`, `projectId`, `sectionId`, `category`, `fromStatus`, `toStatus`, `providerOrgId` | ADR-0015 planner, dashboards |
| `closeout_item.overdue.v1` | The daily lateness job finds a `draft`, `returned` or `reopened` item past `due_on` (once per item and day) | `itemId`, `projectId`, `providerOrgId`, `dueOn`, `ageDays` | ADR-0015 planner |
| `toc.requested.v1`, `toc.refused.v1` | A request or a refusal | `tocId`, `projectId`, `scopeKind`, `sectionId`, `roundNo`, `issuerKind` | ADR-0015 planner, spec 03 agenda |
| `toc.certified.v1` (E-37) | A TOC is certified | `tocId`, `projectId`, `scopeKind`, `sectionId`, `completionDate`, `certifiedAt`, `certifiedByOrgId` | The progress design (certifies the `handover` milestone and stops the countdown, E-22), dashboards, ADR-0015 |
| `package.issued.v1` | A package issue is recorded | `issueId`, `projectId`, `scopeKind`, `sectionId`, `tocId`, `itemCount`, `transmittalId` | ADR-0015 |
| `handover_readiness.changed.v1` | The daily job finds a change of `readinessBp` of 100 basis points or more, a change of `band`, or `blockingCount` reaching 0 | `projectId`, `sectionId`, `readinessBp`, `previousReadinessBp`, `blockingCount`, `band` | ADR-0015 (threshold messages), dashboards |

`toc.accepted` (E-38) of the integration map is **not** published: the developer's separate acceptance existed to trigger the DLP and the first retention release, both out of scope (L-049). Section 13.3 asks that E-38 be withdrawn.

### 8.2 Consumed

| Event | Producer | What this module does |
| --- | --- | --- |
| `stage_gate.state_changed.v1` | PR #96 | Sets `prerequisites_regressed` on an open TOC when the `handover` gate becomes blocked |
| `workflow.sla_breached.v1` (E-02) | The engine | For a `closeout_item` or `toc` step: raises the register blocker of HO-12 |
| `workflow.closed.v1` (E-01) | The engine | Reconciliation only. State changes come from the in-transaction handler |
| `participant.status_changed.v1` (E-07) | Tenancy | A suspended or removed provider or reviewer: open items are flagged for reassignment, and the reviewer is re-resolved at the next submit |
| `drawing.revision_published.v1` (E-09) | Document control | An as-built revision that supersedes one used in an `in_review` round does not change the round, and flags the item `reopen suggested` in the response |
| `project.status_changed.v1` (E-08) | Projects | On `closed`: records become read-only |

## 9. Problem codes and cross-cutting

### 9.1 Codes added to `packages/contracts`

Added in the same change as the module, each with a status, an English and an Arabic title and a test (conventions section 6.2). None is reused for another condition, and none is `CONFLICT`, `POLICY_DENIED` or `INVALID_STATE_TRANSITION`.

| Code | Status | Rule | `params` |
| --- | --- | --- | --- |
| `HOLD_POINTS_UNRELEASED` | 422 | A scope has an unreleased hold point on an active ITP (gate check 1) | `unreleasedCount` |
| `CRITICAL_SNAGS_OPEN` | 422 | A scope has an open critical snag (gate check 2) | `openCount` |
| `CLOSEOUT_ITEMS_OPEN` | 422 | A scope has a required package item that is not accepted, waived or not applicable (gate check 3) | `openCount`, `items[]` (at most 20) |
| `CLOSEOUT_CHECKLIST_EMPTY` | 422 | The scope has no required, applicable package item and no active `package_not_required` attestation (gate check 3) | none |
| `HANDOVER_GATE_BUSY` | 503 | The certification could not take the project gate lock within `lock_timeout` (section 5.5). Retry with `Retry-After`. Not a dependency failure | none |
| `AUTHORITY_OUTPUTS_UNVERIFIED` | 422 | The authority `handover` gate has coverage that is not `verified` or an empty counted set, and no active `authority_outputs` attestation (gate check 4b) | `coverage` |
| `TOC_ISSUER_NOT_RESOLVED` | 422 | The contract form needs an Engineer and no participant holds the role | `contractForm` |
| `TOC_SCOPE_OVERLAP` | 422 | Another open or certified TOC covers part of the scope | `conflictingTocId` |
| `TOC_NOT_EDITABLE` | 422 | An edit or a request on a TOC that is not `draft` or `refused` | none |
| `TOC_NOT_WITHDRAWABLE` | 422 | A withdrawal after `recommended` | none |
| `TOC_COMPLETION_DATE_INVALID` | 422 | The completion date is in the future or before the project start date | `reason` (`future` or `before_project_start`) |
| `SECTIONAL_HANDOVER_NOT_ENABLED` | 422 | A section or a section TOC while the setting is off | none |
| `SECTIONAL_BASIS_REQUIRED` | 422 | The setting is switched on without the contract basis | none |
| `SECTION_LOCATION_OVERLAP` | 422 | A location already belongs to another active section | `locationNodeId` |
| `SECTION_HAS_TOC` | 422 | A change to a section, or to the setting, while a TOC of the section exists | none |
| `CLOSEOUT_ITEM_NOT_EDITABLE` | 422 | An edit to an item in `with_contractor`, `in_review`, `accepted`, `waived` or `not_applicable` | none |
| `CLOSEOUT_FILES_REQUIRED` | 422 | A submit with no file or linked revision | none |
| `CLOSEOUT_FILES_NOT_ON_ITEM` | 422 | A file link on the WSH item of a subcontractor's item. Its files attach to the GRT draft round | none |
| `CLOSEOUT_PRICE_FREE_DECLARATION_REQUIRED` | 422 | A submit without the declaration of section 2.5 | none |
| `CLOSEOUT_AS_BUILT_REQUIRED` | 422 | An as-built submit with no published as-built revision of the discipline | `disciplineId` |
| `CLOSEOUT_ITEM_NOT_REOPENABLE` | 422 | A reopen of an item that is not `accepted` | none |
| `CLOSEOUT_ITEM_NOT_WAIVABLE` | 422 | A waiver of an `accepted` item or of an optional one | none |
| `PACKAGE_NOT_COMPLETE` | 422 | A package issue while a required item of the scope is not accepted | `openCount` |

**Referenced, not defined here:** `MANDATORY_APPROVAL_MISSING` (PR #96), `ROUTE_UNRESOLVED` and `ROUTE_AMBIGUOUS` and `TRANSMITTAL_RECIPIENT_NOT_ENTITLED` (design 02), `SEGREGATION_OF_DUTIES` and `SIGNATURE_REQUIRED` (ADR-0014), `MONEY_IN_TEXT` (conventions), `REFERENCE_INVALID`, `STALE_VERSION`, `STEP_NOT_OPEN`, `NOT_FOUND`, `FORBIDDEN` (main).

### 9.2 Attachments, audit, search

- **Attachments (ADR-0007).** Role `handover_document` on an item, `toc_certificate` on a TOC (the rendered certificate), `package_index` on a package issue. Files are unusable until scanned. The original is never modified.
- **Audit.** Every transition, every round, every waiver and reopen, every certification, every package issue, every attestation and revocation, every change of the settings or the weights, and every read of the meter's history by an export writes an `audit_event` through `audit.record(tx, event)` in the same transaction. Events hold identifiers and hashes only: the manifest hash, the readiness at the time, the issuer kind. Names: `closeout_item.submitted`, `closeout_item.accepted`, `closeout_item.returned`, `closeout_item.reopened`, `closeout_item.waived`, `toc.requested`, `toc.refused`, `toc.recommended`, `toc.certified`, `handover_package.issued`, `handover_settings.changed`, `handover_attestation.recorded`, `handover_attestation.revoked`, `toc.completion_date_corrected`.
- **Search (ADR-0016).** Types `closeout_item` and `toc` are registered with S0 and S1 text only: reference, title, category, status, section. No file text of a package file is indexed in this design. No CON content exists here.

### 9.3 Notifications and My Work (ADR-0015)

Registered with `registerNotificationType` and never sent directly. Every type is a WSH type with no commercial facts.

| Type key | Reacts to | Recipients | Class |
| --- | --- | --- | --- |
| `04.closeout_submitted` | The engine step opening | The step assignees (the engine's work item) | Mandatory assignment |
| `04.closeout_returned` | `closeout_item.status_changed` to `returned` or `reopened`, or `closeout_round.status_changed.v1` (GRT) to `returned` | The provider organisation's handler, the main contractor for a subcontractor item | Mandatory |
| `04.closeout_overdue` | `closeout_item.overdue.v1`, published by the daily lateness job | The provider's handler and the main contractor's project manager | Reminder |
| `04.toc_requested` | `toc.requested` | The consultant resident engineers, the issuer, the developer's project director and the PMC | Mandatory |
| `04.toc_refused` | `toc.refused` | The requesting organisation, the developer and the PMC | Mandatory |
| `04.toc_certified` | `toc.certified` | Every participant of the project | Information |
| `04.handover_readiness` | `handover_readiness.changed` | The developer, the PMC and the main contractor's project manager | Information, quiet-hours aware |
| `04.toc_prerequisites_regressed` | `stage_gate.state_changed`, a reopen, a new critical snag | The reviewers of the TOC and the requester | Mandatory |

### 9.4 Security notes

- **Object-level authorisation** on every route through the policy service. A hidden item or TOC is `404`, the same as a missing one, in status, headers, body and timing class.
- **Separation of duties** is in the template (`actor_not`) and enforced by the engine inside the decision transaction. A maker cannot become the checker by delegation (ADR-0014 D2).
- **The signature and the step-up** are required for `recommend` and `issue_*`. The issuer's authentication level is audited.
- **Money.** No table, event or response has an amount. A test seeds a priced `conditions` text, a priced note and a priced title, and asserts `MONEY_IN_TEXT` each time (AC-HO-34).
- **Authorities and the FM operator never authenticate.** No route of this module accepts an authority or `fm_operator` identity, and no action is assignable to them (AC-HO-37).
- **Threat model.** The module touches tenancy (RLS), approval and signature integrity (ASVS Level 3 per Standards §7) and external recipients. The threats are T-05 (separation of duties), T-16 (confused deputy in the planner), the signature threats of the signatures design and the external-link threats of design 02, and no new category is introduced. The leader reviews this section before implementation (Standards §7).
- **Logs** carry `requestId`, `tenantId`, project, item or TOC ids, never titles, notes or conditions.

### 9.5 Frontend and accessibility (R1, responsive web)

Screens: the meter (a gauge with a table of the same numbers, the blocking list grouped by the party that holds it, the band and the countdown), the package board (by category and status, with the item drawer and its rounds), the TOC page (the four gate checks as a checklist with the failing one named, the steps and who holds the ball, the schedule of outstanding items) and the package issue. WCAG 2.2 AA, a table beside every chart, no meaning by color alone, loading, empty and error states with a retry, and user-facing strings in message catalogues in English and Arabic. The route budget is 200 KB gzip initial (Standards §10).

## 10. Performance and scale

Budgets, product defaults: `GET /handover-meter` p95 under 300 ms for a project with 5,000 package items, 20,000 snags, 5,000 hold points and 80 authority requirements. The meter is four aggregate queries (package counts, quality counts, the gate read, the snapshot history), each over an index of section 2, and no per-item query. The blocking list is a keyset page. The daily job takes one pass per project. A query-count test fixes the number of queries of the meter at the budget and fails on an N+1 (Standards §11). At ten times the load the first thing to break is the quality count over snags, which is a quality-module index, and the design asks quality for a covering index on `(tenant_id, project_id, criticality, status)` (section 13.2).

## 11. Acceptance criteria

Each criterion is a Given, When, Then and has at least one automated test. Criteria that need another design's port are tested against a fake of the port, then against the real one when it lands.

### 11.1 The meter

- **AC-HO-1** Given authority 9 of 12, package 30 of 40, quality 54 of 60 (hold points 46 of 50, critical snags 8 of 10), when the meter is read, then `readinessBp = 7950`, `blockingCount = 19` and the three component counts are returned (Example 1).
- **AC-HO-2** Given `quality_total = 0`, authority 6 of 8 and package 10 of 20, then `readinessBp = 6071`, the weights are renormalised and the warning `quality_not_started` is returned (Example 2).
- **AC-HO-3** Given a new project (no package item, authority `coverage = none`, no hold point or snag), then `readinessBp = 0`, `blockingCount = 2`, `state = 'not_started'`, the warnings `authority_coverage_none` and `package_empty` are returned, and the value is never `null` and never `10000`. Given both attestations recorded, then `readinessBp = 10000` with the two attested warnings.
- **AC-HO-4** Given every required package item `waived`, authority 4 of 4 and quality 8 of 8, then `readinessBp = 10000`, `waivedUnits = 12` and the warning `package_all_waived` is returned.
- **AC-HO-5** Given 39 of 40 accepted, when the consultant reopens one item, then `readinessBp` falls from 9900 to 9800, the item is `reopened`, the earlier round is unchanged, and an open TOC of the scope gets `prerequisitesRegressed = true`.
- **AC-HO-6** Given any generated set of component counts and attestation states, then `readinessBp = 10000` if and only if `blockingCount = 0`. The test compares the implementation with an independent exact rational implementation.
- **AC-HO-7** Given the same inputs on two runs and on two platforms, then the same basis points are returned (no floating point in the path).
- **AC-HO-8** Given weights 3000, 4000, 3000 changed to 5000, 3000, 2000, then the percentage changes, `blockingCount` does not, the change is audited, and the next snapshot carries a different `weightsHash`.
- **AC-HO-9** Given random fixtures, then `assertIssuable` passes for a scope if and only if the meter's `blockingCount` for the scope is 0.
- **AC-HO-10** Given a subcontractor, then the blocking list contains only the items it provides, and the project percentage is returned only if its ceiling holds `toc:view`.
- **AC-HO-11** Given 28 days of snapshots with `met_units` 74 then 130 of `total_units` 160, then `forecastReadyOn` is today plus 15 days, and the band is `on_track` for a planned date 20 days out and `at_risk` for 10 days out. Given fewer than 14 days of snapshots, then the band is `no_forecast`.
- **AC-HO-12** Given a certified whole-project TOC, then the band is `certified` and the countdown stops at the certified date.

### 11.2 The package

- **AC-HO-13** Given the generator run twice, then the second run creates no item and changes no item that has a round.
- **AC-HO-14** Given an MEP item and a project with a main consultant and an MEP consultant, then `reviewer_participant_id` is the MEP consultant. Given an unresolvable discipline, then `ROUTE_UNRESOLVED` is returned and the item cannot be submitted.
- **AC-HO-15** Given a subcontractor's item, when it is submitted, then the main contractor's `contractor_check` opens first and the consultant step opens only after it is approved. Given a main contractor item, then only the consultant step exists.
- **AC-HO-16** Given a submit with no file, then `CLOSEOUT_FILES_REQUIRED`. Given a submit without `priceFreeDeclared`, then `CLOSEOUT_PRICE_FREE_DECLARATION_REQUIRED`. Given an as-built item with no published as-built revision of the discipline, then `CLOSEOUT_AS_BUILT_REQUIRED`.
- **AC-HO-17** Given a submitted round, then the round owns an immutable list of `(document_version_id, file_sha256)` and a later new version of a file does not change it. An `UPDATE` or `DELETE` of a round file is refused for every role.
- **AC-HO-18** Given a returned item, when the provider resubmits, then a new round and a new engine cycle start and the earlier round and its decisions are unchanged.
- **AC-HO-19** Given a user who submitted a round and also holds the consultant role, when that user decides the review step of the round, then the decision is refused with `SEGREGATION_OF_DUTIES`, also when acting by delegation.
- **AC-HO-20** Given a waiver request, then `04.closeout_waiver` runs, the item is `waived` only after the employer approves, the waived item is listed in the meter, and a rejected waiver leaves the item unchanged. A waiver of an `accepted` item is `CLOSEOUT_ITEM_NOT_WAIVABLE`.
- **AC-HO-21** Given a priced text in a note, a title or a reason, then `MONEY_IN_TEXT` is returned with `params.field`.
- **AC-HO-22** Given a package issue while a required item of the scope is not accepted, then `PACKAGE_NOT_COMPLETE`. Given a complete package, then one transmittal of purpose `for_record` is created in the same transaction, `handover_package_issues` holds its id and the manifest hash, and a recipient `fm_operator` receives an external link and no login. A second issue supersedes the first and leaves it intact.
- **AC-HO-23** Given authority certificates and NOCs, then no `closeout_item` of that kind exists, and the package screen shows them as read-only rows from `HandoverGate`.

### 11.3 The TOC

- **AC-HO-24** Given contract form `fidic_red` or `fidic_yellow` with a participant holding the role `engineer`, then `issuerKind = 'engineer'` and `issue_engineer` is the certifying step. Given no such participant, then `TOC_ISSUER_NOT_RESOLVED` with `params.contractForm`.
- **AC-HO-25** Given `fidic_silver_epc`, then `issuerKind = 'employer'` and `issue_employer` is the certifying step, even if a participant holds the role `engineer`.
- **AC-HO-26** Given `bespoke`, then the issuer is the `engineer` role holder when one exists and the employer otherwise. The requester cannot choose.
- **AC-HO-27** Given a request with an unreleased hold point, then `HOLD_POINTS_UNRELEASED`. Given hold points released and a critical snag open, then `CRITICAL_SNAGS_OPEN`. Given both clear and a required item not accepted, then `CLOSEOUT_ITEMS_OPEN`. Given both clear, no required item in scope and no attestation, then `CLOSEOUT_CHECKLIST_EMPTY`. Given the first three clear and the authority gate blocked, then `MANDATORY_APPROVAL_MISSING` with `params.gateKey = 'handover'`. Given the gate open but `coverage` is `partial` or `none`, or the counted set empty, and no attestation, then `AUTHORITY_OUTPUTS_UNVERIFIED`. Each failure leaves the TOC in `draft` and creates no instance.
- **AC-HO-28** Given failures on two checks, then only the first in the fixed order is returned, and `GET /handover-meter` lists all four results.
- **AC-HO-29** Given a TOC that passed the gate at request, when a required item is reopened before certification, then the certifying decision is refused with the same 422 code, rolled back with no state change, and the TOC is flagged `prerequisitesRegressed`.
- **AC-HO-30** Given a failed civil defence inspection after the request, then the `handover` gate is blocked again (PR #96 AC-AA-37), the TOC is flagged and certification is refused. Given an `authority_outputs` attestation that is revoked before certification, then certification is refused with `AUTHORITY_OUTPUTS_UNVERIFIED`. Given an attestation recorded while the list is verified and non-empty, then it does not count and does not change the meter.
- **AC-HO-31** Given the certification step or the recommend step, then it requires a signature and a fresh authentication. Without a fresh authentication the answer is `401 STEP_UP_REQUIRED` with the challenge and nothing changes. A certification without `signatureEventId` is `SIGNATURE_REQUIRED`, and the issuer cannot be the recommender or the requester.
- **AC-HO-32** Given a certified TOC, then `completionDate` and `certifiedAt` are immutable, the schedule of outstanding items lists the non-critical snags and optional items open on that day, and the certificate document is generated by an ADR-0017 job with `commercialScope: none`.
- **AC-HO-33** Given no response by the end of a step's SLA, then no outcome is recorded: the step is escalated and a blocker is raised, and a TOC is never certified without a person.
- **AC-HO-34** Given a priced text in `conditions`, then `MONEY_IN_TEXT` is returned.
- **AC-HO-35** Given sectional handover off, then creating a section or a section TOC is `SECTIONAL_HANDOVER_NOT_ENABLED`. Given it switched on without a basis, then `SECTIONAL_BASIS_REQUIRED`. Given a location in two sections, then `SECTION_LOCATION_OVERLAP`.
- **AC-HO-36** Given a section TOC, then its package component counts only that section's items, its authority component is the project's gate, and a whole TOC after it counts the remaining items.

### 11.4 Cross-cutting

- **AC-HO-37** Given any route, then no authority or `fm_operator` identity can authenticate or be assigned an action.
- **AC-HO-38** Given any route of the module, then a generated policy test covers an outsider (`404`), a member without the permission (`403`), a member with it (`2xx`) and a stale `If-Match` (`409 STALE_VERSION`).
- **AC-HO-39** Given the registry, then every table has exactly one class, FORCE RLS is on, no policy contains `OR`, no table has a money column or `has_cost`, and a cross-tenant matrix test sees zero rows.
- **AC-HO-40** Given the names of tables, routes, permissions, events and notification types of this module, then none contains `dlp`, `retention`, `bond`, `final_account`, `occupant`, `resident`, `tenant_unit`, `rental`, `facility`, `warranty_alert`, `asset_qr`, `buyer` or `unit_sale`. The fitness test fails the build on a match (L-042, L-049).
- **AC-HO-41** Given a failure in the audit write, outbox write or the state handler, then the whole command rolls back (Standards §4).
- **AC-HO-42** Given a review step past its SLA, then a register blocker with source kind `handover` is raised once (convergent on the source) whose blocked organisation is the submitter and whose blocking organisation is the reviewer, and it carries no amount.
- **AC-HO-43** Given a repeated `POST` with the same `Idempotency-Key`, then the stored response is replayed and no second round, TOC or issue is created.
- **AC-HO-44** Given a certification and a reopen of a required item that start at the same moment, then exactly one order is observed: either the reopen commits first and the certification is refused with `CLOSEOUT_ITEMS_OPEN`, or the certification commits first, the TOC is `certified` and unchanged, and the item is `reopened` afterwards. The test runs both orders, asserts no deadlock, and asserts that a writer that skips the shared lock fails the fitness test. A lock wait past `lock_timeout` is `503 HANDOVER_GATE_BUSY` with `Retry-After`.
- **AC-HO-45** Given a subcontractor's item with `contractor_check` open, when the consultant or a developer-side user reads `closeout_item_rounds_all`, the rounds route, the item or the file, then the view returns zero round rows for that item, the item's status is `with_contractor` with no round count, hash, note or file, the file request is `404 NOT_FOUND` identical to a missing file in body and timing class, and the meter, the blocking list and the owner tile show the unit as unmet and held by the main contractor. When the main contractor approves, exactly one WSH round with the main contractor's review stamp and the forwarded files is visible. A returned GRT round never becomes visible.
- **AC-HO-46** Given a WSH round returned with `hideFiles: true`, then the provider and the main contractor still read the files and every other viewer gets `404 NOT_FOUND`, the round and its manifest hash stay in the audit log, and the access log shows who downloaded earlier.
- **AC-HO-47** Given a completion date in the future or before the project start date, at `recommend` or by `PATCH`, then `TOC_COMPLETION_DATE_INVALID` with `params.reason`. Given a valid correction by the recommending consultant in `recommended` with a current `If-Match`, then the date changes, `rowVersion` increments, `completion_date_corrected_at` is set, the issuer is notified and the audit event holds both dates. A stale `If-Match` is `409 STALE_VERSION`, and a correction after `certified` is `TOC_NOT_EDITABLE`.
- **AC-HO-48** Given a `refused` TOC, then a second TOC for the same scope is `TOC_SCOPE_OVERLAP` until the first is withdrawn or certified.
- **AC-HO-49** Given an as-built link to a revision that is not `published`, then `CLOSEOUT_AS_BUILT_REQUIRED`, and a round file row never carries the id of a revision the caller could not read.
- **AC-HO-50** Mutation test for AC-HO-45: a build that writes a subcontractor's round into the WSH `closeout_item_rounds` table makes the test fail, and the insert trigger of section 2.4 refuses such a row at the database. A fitness test asserts that no code path inserts into the WSH rounds table for an item with `via_participant_id` except the forwarding handler.
- **AC-HO-51** Given a subcontractor's item, when a file is uploaded as a draft, then it attaches to the GRT draft round, an attempt to link it to the WSH item is `CLOSEOUT_FILES_NOT_ON_ITEM`, and the consultant and the developer-side user get `404 NOT_FOUND` for the filename, the file, the attachment list and its count through the item and through any attachments route. Mutation test: a build that links the draft to the WSH item makes the consultant read the filename, and the test fails.
- **AC-HO-52** Given a subcontractor's item that the main contractor returns and the subcontractor resubmits three times before forwarding, then the item's `status`, `rowVersion`, `updatedAt`, history and audit view, and the engine's ball-in-court read are identical for the consultant before the first return and after the third, and a consultant reads no `closeout_round` event, work item or notification. Mutation test: a build that writes the item on a return makes the test fail.
- **AC-HO-53** Given one firm that is both the main contractor and the reviewing consultant (two participant rows), when a user approves `contractor_check`, then that user's id is stored on the GRT round and passed to the forwarded `consultant_review` as `actor_not`, so the same user deciding `consultant_review` is refused with `SEGREGATION_OF_DUTIES`, also by delegation, while a different user of the same organisation can decide it.
- **AC-HO-54** Given a subcontractor's item with a `04.closeout_contractor_check` instance, then a consultant or developer-side user reads zero `workflow_instance`, `workflow_step`, `workflow_decision` and work-item rows for it, through the engine routes, the ball-in-court read and My Work, and the engine's work item for the open `contractor_check` step has the main contractor as its owner organisation. After forwarding, the consultant reads only the `04.closeout_review` instance. The test runs with the consultant as a participant and as a user holding every project permission.

## 12. Slice plan and tests

Each slice is one PR of under 400 changed lines of non-generated code where possible, tests first, forward-only migration with a rollback note (Standards §6, §8). Common set **T-common**: the registry lists every new table with one class and FORCE is on; the cross-tenant matrix runs select, insert, update, delete and `set_config` abuse as tenant B; the cross-party matrix runs for two organisations on one project; hidden-record route tests (path id `404`, body id `422 REFERENCE_INVALID`, visible forbidden `403`, same body and timing for hidden and missing); a forced audit failure rolls the command back. Integration tests run in CI only (this container has no Docker).

| Slice | Content | Depends on | Tests beyond T-common |
| --- | --- | --- | --- |
| HO-S1 Foundations | Module skeleton, problem codes in `@pm/contracts`, registry entries, numbering series, `handover_settings`, `handover_attestations`, `closeout_checklist_lines`, the fitness test of AC-HO-40 | `NumberingService`, tenancy core, audit | AC-HO-39, AC-HO-40. Weights sum check. Settings audit. Attestation validity |
| HO-S2 Package items | `closeout_items`, the generator, `closeout_item_rounds`, `closeout_item_round_files`, their `grt_` siblings, the two `UNION ALL` views and the insert trigger (the forwarding of a subcontractor's round is a **hard dependency on ER-10**, section 4.3), submit with the three guards, attachment role, as-built links through a fake of `DrawingRegister`, the money guard | HO-S1, ADR-0007, design 02 route port | AC-HO-13, 14, 16, 17, 21, 23, 45, 46, 49, 50, 51, 52. The parent-readability rule with the attachments module (a fake first). Immutability triggers. Generator idempotency under 20 parallel runs |
| HO-S3 Item review | Templates `04.closeout_review` and `04.closeout_waiver`, state handler, the forwarding of a subcontractor's round with the review stamp, reopen, not applicable, work items, notifications of 9.3 for items | HO-S2, ADR-0014, ADR-0015 | AC-HO-15, 18, 19, 20, 5 (reopen part). Handler failure rolls back. Concurrent reopen and decision: exactly one wins |
| HO-S4 The meter | The pure formula, `HandoverMeter.read`, the three component readers, `GET /handover-meter` and its blocking list and history, the daily snapshot job, the forecast and band, `handover_readiness.changed.v1` | HO-S2, the quality and authority ports (fakes first) | AC-HO-1 to 12. Property test against an independent rational implementation. Query-count test. Worked-example fixtures |
| HO-S5 TOC request and gate | `tocs`, `toc_outstanding_items`, `resolveIssuer`, `assertIssuable`, the draft, edit and request routes, the contract role port fake | HO-S4, the contract port | AC-HO-24 to 28, 34, 47, 48. Table-driven issuer test. Attestation synthetic units. Fixed order test. Failed request leaves no instance |
| HO-S6 TOC workflow and certificate | Template `04.toc`, state handler, `SignableRecordPort`, certification with signature and step-up, regression flag, the certificate job, E-37, the withdraw route | HO-S5, ADR-0014, signatures, ADR-0017 | AC-HO-29 to 33, 44. The `withProjectGateLock` helper and its fitness test, both lock orders, `STEP_UP_REQUIRED`. Handler rollback. Certified row immutable. Certificate hash recorded |
| HO-S7 Sections | `handover_sections`, `handover_section_locations`, the overlap rule, the section scope in the meter and the gate, section TOC | HO-S5, HO-S6 | AC-HO-35, 36. Overlap through ancestors and descendants |
| HO-S8 Package issue | `handover_package_issues`, `Transmittals.issueForRecord` against a fake then the real port, manifest hash, supersede, the package index job | HO-S3, design 02 transmittals | AC-HO-22. External link for a record-only recipient. Supersede revokes old links |
| HO-S9 Blockers and the rest | The blocker raise on SLA breach, the by-hand raise, `AgendaSourceProvider`, search registration, the web screens | HO-S3, HO-S6, the blocker register | AC-HO-42, 43, 37, 38. Convergent raise under 20 parallel breaches |

### Demo seed for the G+10 reference project (L-041)

The seed file is **specified here and not added** (PR #96 follows the same rule, because the seed checker must accept it first). It holds: a settings row with sectional handover off, about 40 package items across all categories with three providers (the main contractor, the MEP contractor and two subcontractors), statuses that are true of a tower about half built; a draft TOC; and a countdown. Only what can exist now is accepted (draft manuals, training plans, register templates, sample warranties), and as-built sets and commissioning certificates of work not done are drafts. The seed therefore reads 70.50% with 28 blockers. Example 1 is the arithmetic of a project close to handover and is not the seed. Synthetic names only, no price, and `fm_operator` as a record-only recipient.

## 13. Requests in other documents

These are requests. This design edits none of them. The leader decides each one.

### 13.1 Designs in review

1. **Authority design (PR #96).**
   - Section 5.2 says the quality use case requests the TOC and exposes `GET /toc-readiness`. Replace it with: the handover module calls `HandoverGate` and exposes `GET /handover-meter`. `GET /handover-readiness` of that design can stay as the gate-only view.
   - Add `GateItem.counted: boolean` (informational and withdrawn items false), and `counts.met` and `counts.total` to `GateResult`, so the meter does not infer them.
   - `HandoverGate.evaluate` already returns `coverage` and `counts` on `main`. This design reads them: coverage not `verified`, or an empty counted set, fails check 4b unless the employer attests (section 5.4). Please state in that design that `coverage` and the counted set are inputs of a gate that other modules fail closed on, and keep `coverage` in `HandoverReadiness`.
   - The writers of a requirement, an inspection result and a waiver call `withProjectGateLock(tx, projectId, 'shared')` (section 5.5).
   - Optional: a `scope_location_node_id` on `authority_requirements` and a `sectionLocationNodeIds` argument on `HandoverGate.evaluate`, so a section TOC can scope the gate (section 5.6).
2. **Quality design (PR #82).**
   - Section 13.2 item 10 of PR #96 asks PR #82 to add the taking-over request. Replace it with a port `QualityHandoverInputs` (section 6.2): `counts(tx, { projectId, locationNodeIds? })` returning hold points `{ total, released }`, critical snags `{ total, closed }` and open non-critical snags, and `blocking(tx, { projectId, locationNodeIds?, limit, cursor })` returning ids, refs, assigned organisations and status.
   - Delete section 1.2's "TOC ... in scope for the handover release (R4)" row in favour of a pointer to this design. Drop the extension of section 9.5 (it is out by L-049).
   - Add the matching note to `docs/design/04-quality.md` itself: section 1.2 (the TOC row now points to `docs/design/handover-and-taking-over.md`), section 4 and section 5.2 (no TOC record type, no `GET /toc-readiness`), and section 6.3 (provide `QualityHandoverInputs`). The critical-snag and hold-point writers call `withProjectGateLock(tx, projectId, 'shared')`.
   - A covering index on `snags (tenant_id, project_id, criticality, status)` and the equivalent for hold points (section 10).
3. **Document control (PR #69).** Provide `Transmittals.issueForRecord(tx, { projectId, purpose: 'for_record', items[], recipientParticipantIds[] })` over its transmittal and `portal_link` internals, a read port `DrawingRegister.asBuiltRevisions(tx, { projectId, disciplineId })` returning revision ids and hashes of published `as_built` revisions, and a note that the attachment role `handover_document` exists. Its `AuthorityDocuments.readiness` (section 5.3 of design 02) is superseded by `HandoverGate`.
4. **Blocker register (PR #84 and the design on main).** Add the source kind `handover` to the closed list of `source_kind`, and allow a system-origin `raise` for a module registered as a source (the daily SLA consumer has no user).
5. **Progress design (`live-progress-report.md`).** Consume `toc.certified.v1` (E-37) to certify the `handover` milestone and stop the countdown (it now says only "when the milestone is certified (E-22)"), and optionally a milestone per section (kind `handover`, with `stage_key`).
6. **Dashboards design (PR #76).** Read `HandoverMeter.read` for the owner's handover tile and the blocking list by party.
7. **API conventions (PR #81).** Add `HANDOVER_GATE_BUSY` (503, `Retry-After`) to section 6.3 and say that `SERVICE_UNAVAILABLE` is for a dependency that is down.
8. **Merge order.** PR #82 (quality) and PR #96 (authority) do not merge the code of their writers (critical snag, hold point, requirement, inspection result, waiver) without the `withProjectGateLock` helper, because the certification lock of section 5.5 protects nothing otherwise.
9. **ADR-0014 (PR #43).** Add **ER-10**: a state handler may return `followOn: { templateKey, recordRef, factsPublic }`, which the engine starts in the same transaction (section 4.3). The lock order and the registration of the GRT record type need no engine change: ADR-0014 D9 already keys engine rows on the record's grants, so a record type registered with `registerRecordType` whose `lockRecord` locks the parent item then the round, together with the platform grant function, is enough. This is a confirmation request, not a new feature: please confirm that instances, steps, decisions and work items of a GRT-registered record are visible only to its grantees.
10. **Attachments (PR #58 follow-up, RULINGS section 6).** The `grt_` sibling serves files of a GRT parent only to its grantees, and the parent-readability hook lets a module refuse every viewer for a given parent (`closeout_files_readable`).

### 13.2 Specs 04 and 01, catalogue, integration map, glossary

- **Spec 04.** §4.1: keep `toc` and `closeout_item`, add the scope and section columns of section 2. §5.8: drop `Accepted`, `DLPRunning`, `DLPEnded`, the DLC states and the DLP transitions (L-049) and add `recommended`; keep Request, Inspect, Certify. R-45: add the fourth check (the authority `handover` gate). R-46: delete the DLP half (the certified date stays as a recorded fact). R-47 (warranty expiry alerts) and R-48 (DLC) are out. R-49: remove "before the DLC", the checklist feeds the TOC. The release column: `toc` and `closeout_item` move from R4 to R1 (Q-1).
- **Spec 01 §3.3 (catalogue).** See 13.4.
- **Integration map.** E-37 `toc.certified` stays and gains the payload of section 8.1. E-38 `toc.accepted` and E-39 `dlc.certified` are withdrawn. E-40 `closeout.readiness_changed` becomes `handover_readiness.changed.v1`. Template keys `04.toc`, `04.closeout_review`, `04.closeout_waiver` replace `04.toc`, `04.dlc`.
- **Glossary.** C-24 and the rows for the TOC and the close-out item: release R1, and the two new series `HSC` and `HPK`.
- **Upgrades.** U-68 is satisfied by sections 3 and 5.4. U-56 (R2) can link a submittal to a package item by the plain-id extension of Q-12.

### 13.3 Event requests

Withdraw E-38 and E-39 as above. No new event is invented beyond section 8.1.

### 13.4 Catalogue requests (resource and action, nothing here is used as a permission until added)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

| # | Resource and action | Why | Interim use |
| --- | --- | --- | --- |
| A | resource `closeout`: actions `submit`, `review`, `approve`, `reopen`, `admin`; and move `closeout` from R4 to R1 | Package submission, review, waiver and not-applicable decisions, reopen, and the settings | None. The routes of section 7 are unbuilt until these exist |
| B | resource `toc`: action `review`, and move `toc` from R4 to R1 | The inspect and recommend steps. `toc:certify` is a legal certification (catalogue note) and must not be reused for an inspection | None |
| C | Ceilings: the consultant class holds `closeout:review`, `closeout:reopen`, `toc:review`, `toc:certify`; the developer class holds `closeout:approve`, `toc:approve`, `toc:view`; the contractor class holds `closeout:create`, `closeout:edit`, `closeout:submit`, `toc:create`, `toc:submit`; a subcontractor holds `closeout:view`, `closeout:edit` and `closeout:submit` for its own items only | The party ceilings of spec 01 §3.4.1 do not list them | None |
| D | `transmittal:create` and `transmittal:send` for the contractor class at project handover | The package issue uses the caller's permissions through the port | None |

## 14. Questions for the leader, unverified facts and deviations

### 14.1 Questions for the owner (business)

| # | Question | Proposal |
| --- | --- | --- |
| O-1 | Should the package go to the FM operator before the taking-over certificate, at it, or after it? | At or after, because the operator takes over then. The design lets the main contractor issue as soon as every required item is accepted and records the TOC when one exists |
| O-2 | Should a subcontractor see the project's readiness percentage, or only its own items? | Only its own items, so a trade does not read the owner's handover status. The percentage is shown if the contractor class grants it |

### 14.2 Questions for the leader (technical and product)

| # | Question | Proposal |
| --- | --- | --- |
| Q-1 | **Closed by leader ruling:** the TOC, the package and the meter are R1. Spec 04, the catalogue and the glossary change their release column (section 13.2) | R1 |
| Q-2 | The review SLA defaults (7 business days for an item, 7 calendar days for inspection and certification, 3 for the contractor check and the waiver) are product defaults, not legal values. Confirm or set them | As written. A contract can set the TOC periods and the contract port can supply them later |
| Q-3 | The weights 3000, 4000, 3000 and one unit one vote are product defaults. Confirm. Also: the issuer fallback when no contract header exists (`employer` is the proposal), and whether contract role holders (the `engineer`) may sit in the WSH contract header, since a role holder carries no amount | As written. The header is the only way to read the role without reading `contract_party` |
| Q-4 | **Closed by leader ruling:** an empty package fails closed with `CLOSEOUT_CHECKLIST_EMPTY` unless the employer records an audited `packageNotRequired` declaration with a reason (section 2.8, section 5.4) | Done |
| Q-5 | Files on a WSH item cannot be scanned for prices. This design uses a declaration at submit and the reviewer's check. Should the document-control classification table (design 02 section 2.5.6) be extended to package files instead? | The declaration is enough for R1, because the classification machinery is CON-aware and built for submittals. A priced asset register would be a leak the declaration only deters |
| Q-6 | The default providers and reviewers of section 2.4 are a proposal. Who confirms them against how UAE contractors actually hand over? | The owner's pilot customer's own list overrides them through `closeout_checklist_lines` |
| Q-7 | The external link lifetime of design 02 is 14 days with a hard maximum of 90 and may be short for an FM operator that collects the pack later. A longer maximum for this purpose, or a re-issue? | A re-issue (a new transmittal), which keeps one rule |
| Q-8 | A mistaken certification has no correction. A `:void` by the host's project director with a reason, as authority question T-7? And should a contract provision for a deemed TOC (a time-based issue, UNVERIFIED) ever be supported? | No void and no deemed outcome in R1. A TOC is a legal certification. Revisit with counsel |
| Q-9 | The readiness forecast (section 3.5) is an addition to the countdown of the progress design. Keep it, or cut it to the band? | Keep: the owner asked for a countdown that means something. It is one query over snapshots and can be cut without changing the rest |
| Q-10 | Whether the meter percentage is visible to a subcontractor (ceiling), see O-2 | Own items only |
| Q-11 | May a PMC certify for the employer? Today only the `employer` participant of the main contract (or a delegate) does. A contract that names the PMC as the employer's representative would then use a contract role on the header | By contract role, not by party type |
| Q-12 | A link from an approved MAS to a package item (U-56, R2) needs a plain-id column and a port to the submittal. Not built here. Should `closeout_items` reserve `source_submittal_id` now? | Reserve it as a nullable plain id in an expand migration when U-56 starts, not now |
| Q-13 | Spec 04 R-46's sectional DLP is out of scope. A section TOC records the completion date only. Confirm | As written |
| Q-15 | **Closed by leader ruling:** the module stores the approving user of `contractor_check` on the GRT round and passes it to the consultant instance as an `actor_not` constraint, so one firm may act as both but one person may not pass both checks | Done |
| Q-14 | **Closed by leader ruling:** the `contractor_check` comment is free text covered by the money guard, and later steps are not open before forwarding, so a later assignee cannot read it (section 2.4) | Done |

### 14.3 Unverified facts that this design depends on

| Fact | Where it matters | How to check |
| --- | --- | --- |
| Which party issues the Taking-Over Certificate under each FIDIC book and edition, the clause numbers, any deemed-issue period, and the UAE particular conditions | The mapping of section 5.3, the no-deemed decision | The FIDIC contract text (sold, not published) and counsel. Only the book descriptions were read (lifecycle research, fidic.org page) |
| UAE Civil Transactions Law liability runs from delivery to the employer, commonly read as the TOC date (spec 04 UAE-8) | The two dates of section 2.6 | The official text on uaelegislation.gov.ae, which returned 403 to a cloud fetch. Spec 04 UAE-8 and `docs/product/research/regulatory-verifications.md` item 1 |
| The owner's handover document list (O&M, as-builts, warranties, spares, training) | The categories of section 2.4 | It comes from the owner's blueprint §15.3 and spec 04, not from an official source. No UAE statute that lists handover documents was found. The authority completion documents are cited and verified in PR #96 and the lifecycle research (DDA page read) |
| The Abu Dhabi and Sharjah completion outputs, and per-building completion certificates | The authority component and sections | PR #96 section 14.3 |
| The shape of the contract header and `ContractRoles` | Section 5.3 | The spec 05 or platform contract design when it exists |

### 14.4 Deviations from the brief

- The design **takes ownership of the TOC record and flow** in this module, where PR #96 (section 5.2 and 13.2) and PR #82 assumed it sits in quality. The reason is that the meter, the gate and the package meet in one place, and section 13.1 lists the exact changes so the two designs stay consistent.
- It **drops the developer's separate `Accepted` step** of spec 04 §5.8, because its purpose was to start the DLP and release retention (L-049). The employer's role is the issuing step in the forms where the employer issues.
- It adds a **readiness forecast** and a **band** that the brief did not ask for. Q-9 asks the leader whether to keep them.
- It adds **attestations** (section 2.8) after the leader review: two fail-closed conditions the platform cannot decide, each needing an audited employer declaration.
- It reworks the file-access rule for subcontractor items (section 2.5) after the leader review, because a price in a subcontractor's file must reach the main contractor before it reaches the consultant.
- The seed file is specified and not added, as in PR #96.
- No ledger, handover, roadmap or ADR file is edited.
