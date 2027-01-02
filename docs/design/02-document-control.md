# Design 02: Document control and approvals (R1)

- **Status:** Draft, written by a worker session for the leader. Implementers follow it slice by slice (section 8).
- **Spec:** `docs/product/modules/02-document-control-and-approvals.md` (R1 scope). Where this design and the spec differ, section 9.5 lists the spec edits needed. Until they land, this design is the intended behaviour and the spec edit pass records it.
- **Decisions it builds on:** ADR-0004 (modular monolith), ADR-0005 and its Amendments 1, 2 and 4 (tenancy, table classes TEN, WSH, GRT, PRV and CON, party scope), ADR-0007 (attachments and documents), ADR-0010 D2 (QR), ADR-0013 (outbox, thin events), ADR-0014 (approval engine, PR #43, proposed).
- **Ledger:** L-016 (attachments everywhere), L-023 (every party is first class), L-026 (RBAC plus ABAC), and the owner rulings the leader relayed: L-039 (commercial values follow the contract) and L-041 (review chain, stamps, markups, resubmission gate). L-038 to L-041 were not on `main` when this was written. The leader's task message is the source until they land.
- **Review history:** revised after the leader reviews of PR #69 at `bf7e13a` and `ae5068b` (second round: closures and classifications scope, the gate over all earlier rounds and its trigger, alignment with ADR-0014 at `ae63a00`, the evening rulings R1 to R8). L-043 is applied: guests are organisation rows in the host tenant.
- **Owner instruction L-045** (relayed by the leader, 2026-12-07 night) is folded in at section 2.13: baseline sets, review against the baseline, routing by discipline and contract structure, authority approvals as documents (rule-pack hook only), and deviations through a port.
- **Third review round:** R9 (one class per table: contract-scoped rows live in `_con` sibling tables), the classification row at submit, the main contractor review stamp (Q-12), `REVISION_IN_REVIEW` as 422, the `main` merge, and the L-049 and L-050 hooks (samples, tender).
- **Fourth review round:** CON siblings for baseline links and transmittal items, free-text and classification rulings (append-only, confirm operation), routes for the review stamp and classification, and the final L-050 ruling (publish to the approved-samples register instead of widening grants).
- **Not covered:** UI layouts (the web slices follow `docs/product/modules/02-*` section 8), the signature and stamp format (the digital-signatures design session owns it), the engine internals (ADR-0014).

## 1. Scope

### 1.1 In scope for R1

The spec's R1 rows, grouped into six capability areas. BP ids come from `docs/product/TRACEABILITY.md`.

| Area | Spec 02 sections | BP ids | What R1 builds |
| --- | --- | --- | --- |
| Permits and NOCs | §2, §4.1, §5.1, §6.1, §7 | BP-3.1.1 to BP-3.1.3, BP-3.2.1 to BP-3.2.5, BP-3.3.1, BP-3.3.2 | Authority catalogue read from the rule pack, tenant-private authorities, permit templates, the permit lifecycle, submission cycles, fee records, expiry alerts, renewal, developer sign-off through the engine |
| CDE and drawing register | §5.2, §6.2 | BP-4.1.1, BP-4.1.2, BP-4.1.3 | Drawings, revisions, status containers WIP, Shared, Published, Archived, system-generated revision codes, supersede and watermark, controlled print, the `DrawingCurrency` port |
| Review and approval (one engine) | §5.3, §6.3, §10.3, and the L-041 addendum | BP-4.2.1, BP-4.2.2, BP-4.2.3 | Submittals of kinds `mas`, `shop_drawing`, `method_statement`, `rams`, plus `drawing`, `specification` and `boq` (section 9.5 records the spec edit). Sequential configurable chain, company stamp, PDF markup layers, review codes with project labels, comment actions, the resubmission gate, AI hints hook |
| RFIs | §5.4, §6.3 | BP-4.2.4 | RFI lifecycle, SLA clock, clarification pause, auto-close |
| Correspondence and transmittals | §5.5, §6.4 | BP-4.2.5 | Instructions (EI, AI), site memos, letters, transmittals with distribution and receipts, secure external links |
| Baselines, routing and authority documents (L-045) | L-045 | none (new owner instruction) | Named frozen baseline sets (tender, authority-approved, issued-for-construction), submissions linked to the baseline sheets they develop, routing from discipline and contract structure, mandatory authority documents through a rule-pack hook, deviations raised through a port |
| Pins, QR and BIM links | §5.6, §6.4, §6.2 R-20 to R-23 | BP-4.1.4 (links only), U-05, U-06 | Drawing pins carried across revisions, the drawing QR target adapter, BIM link records |

Cross-cutting R1 items: configurable numbering (spec §4.2), attachments on every record (L-016), audit, My Work items, search fields, the submittal register and transmittal register with a status column for every party, bilingual EN and AR output.

**R1 sign-off additions (L-052).** Four rows of `docs/product/r1-scope-signoff.md` are specified in this design and are in R1 as signed:

| Sign-off row | Where | One line |
| --- | --- | --- |
| U-43 automatic transmittal | §2.8, §3.8, §4.4 | The system issues a transmittal at every cross-organisation hand-off: submit, forward, return with a review code, issue for construction |
| U-47 company and review stamps | §2.4.4 and §2.4.4a | The consultant's review stamp (code, reviewer, organisation, date) is applied with the decision, through the same stamp configuration as the company stamp |
| U-48a specification sections | §2.5.1b | A section index per project and a register of each section with its submittals, in the same review chain |
| U-49a pre-submission rule checks | §2.4.7 | Four deterministic checks, no AI, each `block` or `warn` per project |

### 1.2 Deferred (not built in this design)

| Item | Spec reference | Why and when |
| --- | --- | --- |
| Embedded IFC viewer, model-to-record links, clash issues (`clash_issue`) | BP-4.1.4, §2 | R3 |
| 4D and 5D quantity extraction | BP-4.1.4 | R4 |
| Letter flagged as contractual notice creating a `contract_notice` (E-15) | §5.5, E-15 | R2, with spec 05 `contracts`. The flag and clause fields exist in R1 |
| Variation prompt from RFI cost or time flags, instruction cost or time flags | §5.4, §5.5 | R2, spec 05. The flags exist and are published in E-12 and E-14 |
| `permit_fee.paid` (E-17) and cost posting | §4.1 | R4. The fee record exists in R1 |
| Schedule-derived required-on-site date, automatic critical-path flag | R-27, §5.4 | R2, spec 03 |
| Hard procurement gate on code C or D | R-26 | R3. R1 publishes E-10, spec 06 keeps the flag |
| UAE PASS signatures | §2 | R4. R1 uses basic signatures (U-14) through the platform `signature` service |
| Priced BOQ approval under a subcontract | L-039 | Blocked on spec 05 `contract` and `contract_party` (R2). R1 ships the column and the guard (section 2.5.5, question Q-1) |
| Native offline capture | §8.2 | R2 |
| Migration import from Aconex, Procore, Excel | §10 | R2 (U-12) |
| Occupant defect QR | §13.1 item 9 | Pending owner decision, not this module |

### 1.3 Record-only subcontractors (L-061, RULINGS §14)

A subcontractor or supplier has no user. This section prevails over any sentence below that has a subcontractor acting or reading.

- The main contractor creates and submits. `subcontractor_org_id` names the originator, and `facts.has_subcontractor` still adds the `contractor_review` step, now the main contractor's own check of what it entered before forwarding (permission `submittal:check`).
- The subcontractor's stamp is part of the uploaded file. The forwarding stamp is the main contractor's.
- Routing starts from the submitting contractor. No step, grant, notification or My Work item targets a subcontractor.

## 2. Data model

### 2.1 Conventions

**Code layout.** One NestJS module `document-control` in `apps/api/src/modules/document-control/`, with sub-modules `numbering`, `register` (drawings and revisions), `review` (submittals, markups, comments, actions, stamps, chain settings), `rfi`, `correspondence`, `transmittals` (including distribution and external links), `pins`, `permits` and `bim`. Each follows the layering in Standards §2: transport, application, domain, infrastructure. Domain functions are pure (state-machine guards, revision-code generation, SLA arithmetic inputs, worst-code join). Other modules reach this one only through its public ports and events (ADR-0004). Schema files live in `apps/api/src/platform/database/schema/document-control/` and follow `projects.ts` (Drizzle, `pgPolicy`, `.enableRLS()`, plus a hand-written `FORCE ROW LEVEL SECURITY` in the migration, as in `0000_init.sql`).

**Table names** are plural `snake_case` to match the existing `projects`, `tenants`, `wbs_nodes` (glossary C-32 says singular for canonical names and the code uses plural tables. This design follows the code and names the entity in the singular in prose).

**Types.** `uuid` ids (`gen_random_uuid()`), `timestamptz` (UTC) for instants, `date` for calendar dates, `text` plus a `CHECK (... IN (...))` for enums (an `ALTER TYPE` is harder to roll back than a `CHECK`), `jsonb` only for geometry and for facts that are never queried by field. No money column exists in this module (section 2.5.5).

**Common envelope** (every table unless a row says otherwise, spec 01 §4.1):

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `tenant_id` | uuid NOT NULL | Host tenant. First column of every unique index and every foreign key |
| `project_id` | uuid NOT NULL | Present on every table here, configuration tables included. Composite FK `(tenant_id, project_id)` to `projects`. This needs `UNIQUE (tenant_id, id)` on `projects`, added in the first slice |
| `owner_org_id` | uuid NOT NULL | The organisation row (host tenant) that owns the record. Composite FK `(tenant_id, owner_org_id)`. Drives A2 and, for PRV tables, the policy |
| `created_at`, `created_by`, `updated_at`, `updated_by` | timestamptz, uuid | `created_by` is a `users` id in the host tenant |
| `row_version` | integer NOT NULL DEFAULT 1 | Optimistic concurrency (spec 01 R-5, glossary C-14). Every update does `UPDATE ... SET row_version = row_version + 1 WHERE id = $1 AND row_version = $2` and a zero-row result is `409 STALE_VERSION`. On the wire the client sends it in `If-Match`, and responses carry `rowVersion` and an `ETag`. No version field appears in a request body |
| `deleted_at` | timestamptz NULL | Only on tables where drafts exist. A CHECK forbids it on any row that has an issued number (section 2.2) |
| `ref` | text | Human reference, for example `SUB-AZR-MAS-0042`. NULL on drafts |

**Table classes and RLS** (ADR-0005 Amendments 2 and 4). Every table declares one class in the schema registry, which the fitness test reads. The leader ruling applies to all of them: `ENABLE` plus `FORCE ROW LEVEL SECURITY`, tenant predicate `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`. Class predicates:

| Class | Extra predicate | Used here for |
| --- | --- | --- |
| TEN | none | Review code labels, chain settings, authority catalogue extensions |
| WSH | `project_id = app.project_id` | Drawing register rows, RFIs, pins, permits, BIM links, correspondence (memos), register projections, grants (owned by tenancy) |
| GRT | WSH predicate plus an `EXISTS` on `record_party_grant` for `app.party_org_id` | Drawing revisions, submittals and their children, markup layers, letters and instructions, transmittals and their children |
| PRV | WSH predicate plus `owner_org_id = app.party_org_id` | Organisation-private rows: distribution lists, AI hint rows, a party's internal notes on a record, internal stamp configuration |
| CON | WSH predicate plus `contract_party` membership for `app.participant_id` | Priced BOQ content, when it exists (R2, section 2.5.5) |

Policies contain no `OR`. `WITH CHECK` on a GRT table cannot test the grant, so each GRT table gets the deferred constraint trigger that fails the commit when the record has no `originator` grant. A child table in a GRT family (for example `submittal_revisions`) names its parent's `record_type` and id column in the registry, and the restrictive policy checks the parent's grant. The registry change this needs is a fitness-test dependency (D-2 in section 9.3).

**Grants.** Grant rows are written only through the `SECURITY DEFINER` functions of ADR-0005 Amendment 2 (called here `grantRecordParty(recordType, recordId, orgId, role)` and `revokeRecordParty(...)`; the exact names belong to the tenancy slice). This module never writes `record_party_grant`. Roles are `originator`, `addressee`, `reviewer`, `copy`. The grant function runs in the same transaction as the business change and writes an audit event.

**Foreign keys** are composite and start with `tenant_id`, and with `project_id` for project tables, as Amendment 2 section 7 requires. Cross-module references (documents, engine, rules, organisations, WBS and LBS nodes) are composite FKs to the owner's table when the owner is a platform table that exports a `UNIQUE (tenant_id, id)`, and plain uuid columns validated through the owner's port otherwise. Engine tables are never referenced by FK (ADR-0014 D1), only by id.

**Wire names.** JSON field names are camelCase, matching `@pm/contracts` (`projectId`, `stepId`, `rowVersion`). Database columns are snake_case. This document writes column names in snake_case in the data model and JSON names in camelCase in the API section.

**Language.** Titles are `title_en` and `title_ar` (at least one non-blank, CHECK). Free text such as a question, answer or comment is one `body` plus `lang` (`en` or `ar`). Enum labels live in the i18n catalogue, except review code labels (section 2.4.5).

**Money.** There is no `*_minor` or `currency` column in any table here. The fitness test that fails a WSH table with a money column applies (Amendment 4 section 4b). Permit fees are the exception and live in `permit_fees` (section 2.10), a PRV-owned row guarded by `noc:view_fee`.

**Migrations** are forward-only, one per slice, with an index for every FK and a restore note, as the Definition of Done requires. Migration numbers are assigned at landing time, after `0004` (the slice names below are labels, not file numbers). DC-0 depends on the `UNIQUE (tenant_id, id)` constraint on `projects` from the API core migrations.

**Guests (L-043).** A guest or external organisation is an `organisation` row in the host tenant, and its people are `users` rows there. Every `org_id`, `owner_org_id` and grant in this design points at such a row, so party scope never spans tenants.

### 2.2 Numbering and concurrency-safe allocation

Spec §4.2 and R-39: numbers are assigned at issue, unique within scope, never reused, gap-free per scope. **This module does not own numbering tables or an allocator** (R8: one shared piece for each job). It calls the platform `NumberingService.allocateNumber(tx, {recordType, projectId, context})` and registers its record types with the service at boot. The earlier local `numbering_schemes` and `numbering_counters` tables are removed from this design.

**What this module registers** (record types and default patterns, spec §4.2): `drawing` `{PROJ}-{ORG}-{DISC}-{TYPE}-{SEQ:4}`, `submittal` `SUB-{PROJ}-{TYPE}-{SEQ:4}`, `rfi` `RFI-{PROJ}-{SEQ:4}`, `transmittal` `TMT-{PROJ}-{SEQ:4}`, `letter` `LTR-{PROJ}-{ORG}-{SEQ:4}`, `instruction_ei` `EI-{PROJ}-{SEQ:4}`, `instruction_ai` `AI-{PROJ}-{SEQ:4}`, `site_memo` `MEMO-{PROJ}-{SEQ:4}`, `permit` `PRM-{PROJ}-{SEQ:4}`, `pin` `PIN-{PROJ}-{SEQ:4}`. The sequence scope per type (`project_type`, `project_type_discipline` or `originator_org`) is part of the registration.

**What this module requires of the service** (the service's design owns the how; these are the acceptance criteria this module tests against it):

1. The allocation runs in the caller's transaction and takes a row lock on the counter for its scope only, so a rollback undoes the number (gap-free, AC-44) and two scopes never block each other.
2. A pattern may change at any time; a change applies only to new numbers and old numbers never change (AC-45). After the first number of a series the sequence scope stays and the sequence never restarts. A number that already exists in the project is refused, never skipped, whatever the series or the case (`NUMBERING_NUMBER_TAKEN`, which names the series that holds it and consumes nothing; changing the pattern solves it). A pattern whose literal text and digits could print what another series prints is refused when it is set (`NUMBERING_PATTERN_COLLISION`). A free code is not compared with literal text, because a code could spell anything, so those rare cases are left to the refusal at issue, and so is a code the records of the series cannot supply. `{YY}` and `{YYYY}` are the year in Asia/Dubai. The `drawing` and `submittal` series supply `{ORG}`, `{DISC}` and `{TYPE}`: a module that registers them passes all three. A pattern of these series with `{ZONE}` or `{LEVEL}` is refused when it is saved, because their records hold neither code. A record module allocates before it writes its audit entry. The pattern must contain exactly one `{SEQ:n}`. The numbering tables belong to the platform and are class WSH.
3. Voiding keeps the number. A number is never reused.
4. Permission to change a scheme is `drawing:manage_register` (spec §4.2). The catalogue has no `numbering_scheme` resource (CR-6).

The pattern routes use `drawing` permissions, so an installation with document control switched off cannot change patterns (`MODULE_DISABLED`); numbers issued by other modules keep their default pattern.

**Unique index per record table:** `UNIQUE (tenant_id, project_id, ref) WHERE ref IS NOT NULL AND deleted_at IS NULL`, together with `CHECK (deleted_at IS NULL OR ref IS NULL)`. The leader ruling says soft-deleted rows leave through partial unique indexes `WHERE deleted_at IS NULL`. Numbers are never reused, so only an unnumbered draft can be soft-deleted, and an issued record is voided, not deleted. Both rules hold. `ref` is written only from the return value of `allocateNumber`, and a static check forbids any other writer.

**Drawings** can import the consultant's numbers (project option `drawing_number_source = imported`). The same unique index applies and the pattern check is skipped. **Drafts** show `draft_ref` (`DRAFT-` plus the first eight characters of the id) until issue.

**Test obligations:** 50 concurrent issues in one scope through the service produce 50 consecutive numbers with no gap, and a forced rollback after allocation leaves the counter unchanged. These are tests of this module's integration with the service (the service has its own tests), and they run in CI only.

### 2.3 Drawings, revisions and the CDE containers

**`drawings`** (class WSH): the register row. Columns: `ref` (the drawing number), `title_en`, `title_ar`, `discipline_code` (the code the role conditions use for discipline, A3; there is no discipline list yet), `drawing_type` (CHECK: `concept`, `schematic`, `detailed_design`, `ifc`, `shop_drawing`, `as_built`), `phase` text, `location_node_id` (LBS, nullable meaning project-wide), `originator_org_id` (the issuing organisation; this is `owner_org_id`), `current_published_revision_id` (nullable, maintained in the publish transaction), `revision_phase` (`preliminary` | `contract`, drives the code series), `construction_issued_at` and `construction_issued_by` (nullable), `status` (`active` | `void`), `submittal_id` (nullable: the shop-drawing submittal that produced it), `bim_link_id` nullable. Unique `(tenant_id, project_id, ref)` per section 2.2, and `(tenant_id, id)` for child FKs. Index `(tenant_id, project_id, discipline_code)`.

The register row exposes only S0 data. The drawing number is allocated when the register entry is created (that is the issue of the number).

**As built (M02-2a).** A revision's file is an attachment of the revision (`attachment_id`), so the revision is created first and the file is added to it while it is work in progress. There is no `document_versions` table. The files of a revision are protected rows (`grt_attachments`): a company sees them only while it holds a grant on the revision. Watermarked and print renditions, imported drawing numbers and the `DrawingCurrency` port come in a second slice; open RFI and pin counts arrive with their tables.

**Contract revisions (amended for F-11).** `revision_phase` is `contract` exactly when `drawing_type` is `ifc`.

- A drawing registered as `ifc` is in the contract phase from the start: its first revision is `C01`.
- A design drawing (`concept`, `schematic`, `detailed_design`) turns contract by one action, **issue for construction**, taken by the consultant that originates it. It sets `drawing_type = 'ifc'` and `revision_phase = 'contract'`, records when and by whom, and is audited (`drawing.issued_for_construction`). The next revision is `C01`. There is no way back (trigger, `DC007`). It is refused while a revision is `wip` or `shared`; the drawing row lock keeps a new revision from slipping past.
- The published design revision stays current until a contract revision is published.
- Shop drawings and as-built drawings keep the `P` series; their approval says what they are worth.
- Codes that exist never change. The migration put existing `ifc` drawings in the contract phase, so their next revision is `C01`.
- Until a contract revision is published, a drawing that is for construction says **"Issued for construction, no contract revision published yet"** on the register, on its page and on the print copy, in English and Arabic. Its published `P` revision is called preliminary, never current. This covers a drawing issued for construction and an existing `ifc` drawing whose published revision is a `P` one. `drawings.current_is_contract`, written only by the database when the published pointer moves, says it to a company that holds no grant on the contract revision.

The drawing number keeps the type code it was issued with.

**`drawing_revisions`** (class GRT, `record_type = 'drawing_revision'`): append-only apart from the container and a few state columns.

| Column | Type | Notes |
| --- | --- | --- |
| `drawing_id` | uuid | Composite FK `(tenant_id, project_id, drawing_id)` |
| `seq` | integer | 1, 2, 3 per drawing, assigned under the drawing row lock |
| `code` | text | System generated from `seq` and the scheme: numeric `00`, `01`; alphabetic `A`, `B`; preliminary then contract `P01`, `P02`, `C01`. The number of a code counts inside its phase; `seq` counts over the whole drawing. Never typed (R-15, AC-16). `UNIQUE (tenant_id, drawing_id, code)` and `UNIQUE (tenant_id, drawing_id, seq)` |
| `container` | text | CHECK in `wip`, `shared`, `published`, `archived` |
| `status_code` | text NULL | The suitability code (for example IFC, for information, issued for tender), from a project list. "Issued for tender" is a value of this list (L-049) and `baseline_sets.kind = 'tender'` already exists. Sealed bids and the bid comparison belong to the tender design (PR #92), not here |
| `archive_reason` | text NULL | `superseded`, `project_closed`, `withdrawn` (see 9.1 on withdrawal). NOT NULL when `container = 'archived'` |
| `superseded_by_revision_id` | uuid NULL | Set when archived by a newer publish |
| `supersedes_revision_id` | uuid NULL | The previous Published revision at publish time |
| `reason_for_issue` | text NOT NULL | R-16 |
| `source_submittal_revision_id` | uuid NULL | Set for shop-drawing and as-built revisions. Composite FK to `submittal_revisions`. Drives the gate on share and publish |
| `attachment_id` | uuid | The attachment that went out, pinned at the share: the newest upload that was not discarded, and only if it passed the scan. The file is never stored here (R-40) |
| `file_sha256` | text | Copied from the attachment at the share, for evidence. Immutable |
| `sheet_w_pt`, `sheet_h_pt`, `page_count` | numeric, numeric, integer | From the document metadata after E-04. Used for pin carry-forward (R-33) |
| `issued_by`, `issued_at` | uuid, timestamptz | Set at publish |
| `transmittal_id` | uuid NULL | The transmittal that carried the issue (audit rule) |
| `published_at`, `archived_at` | timestamptz NULL | |

Constraints: partial unique `UNIQUE (tenant_id, drawing_id) WHERE container = 'published'` (never more than one Published revision per drawing, R-17). `CHECK (container <> 'archived' OR archive_reason IS NOT NULL)`. A trigger blocks any UPDATE of `attachment_id`, `file_sha256`, `code`, `seq`, `reason_for_issue` once `container <> 'wip'`, and blocks DELETE for all roles (R-18). Indexes `(tenant_id, drawing_id, seq DESC)`, `(tenant_id, project_id, container)`.

**Grants and containers.** The grant set follows the container:

| Container | Grants on the revision (written by the grant functions in the same transaction as the move) |
| --- | --- |
| `wip` | `originator` for the owning organisation only (spec: WIP is visible only to the owning organisation, AC-15) |
| `shared` | plus `reviewer` for each participant organisation the sharer selects (default: all organisations with a participant in the project whose discipline and location scope may apply). The policy service still applies A3 and A4 |
| `published` | plus `copy` for every participant organisation in the project. The policy service applies subcontractor own-scope (A2, A3, A4) |
| `archived` | grants unchanged. Archiving never widens or narrows them |

Moving back from `shared` to `wip` revokes the extra grants.

**Watermark** (R-19, AC-13, AC-14): the stored original is never altered. `GET .../download` and print produce a stamped derived rendition through the ADR-0007 pipeline, keyed `(document_version_id, mark_kind, mark_text_hash)`. `mark_kind` is `superseded` (text names the superseding revision and date) or `project_closed` (text names the closeout date). Controlled print (R-20) is a derived rendition too: drawing number, revision, print time, printing user, a QR image and the "uncontrolled when printed" notice. Every download and print of a Published or Shared file writes an `access_log` row (spec §4.3).

**QR.** The platform owns `qr_tokens` and the resolver (spec 01 R-24, ADR-0010 D2). This module registers the target kind `drawing_revision` and implements the adapter `describe(target, principal)` that returns the status of section 3.2. Spec §4.1 lists a `qr_token` entity under this module. That listing is a duplicate of the platform entity and is a spec edit (9.5).

### 2.4 Review core: stamps, markups, comments, actions, code labels

#### 2.4.1 Submittals

**`submittals`** (class GRT, `record_type = 'submittal'`). One row per submittal across revisions.

| Column | Type | Notes |
| --- | --- | --- |
| `kind` | text | CHECK in `mas`, `material_sample`, `shop_drawing`, `method_statement`, `rams`, `drawing`, `specification`, `boq` |
| `title_en`, `title_ar` | text | |
| `wbs_node_id` | uuid NULL | The work package (C-31: `package` is a WBS node of type package). Composite FK to `wbs_nodes` |
| `discipline_id` | uuid | Drives reviewer assignment (A3) |
| `spec_section` | text NULL | |
| `spec_section_id` | uuid NULL | Composite FK to `spec_sections` (section 2.5.1b). Set by the server when an active index row matches `spec_section`. Required for kind `specification` |
| `location_node_id` | uuid NULL | LBS |
| `contractor_org_id` | uuid | The main contractor organisation on this project |
| `subcontractor_org_id` | uuid NULL | When present the chain starts with the main contractor check |
| `submitting_org_id` | uuid | Equals `owner_org_id`: the organisation that submits (sub or main contractor) |
| `handler_user_id` | uuid NOT NULL | The person who handles the drawing or package on the submitting side. Comment actions are assigned to this person and to the organisation (L-041) |
| `current_revision_id` | uuid | |
| `workflow_instance_id` | uuid NULL | The current engine instance. Earlier instances are linked through `submittal_revisions` and `previousInstanceId`. No FK (ADR-0014 D1) |
| `state` | text | Module state, section 3.3. Derived from the engine on every handler call, stored for queries and RLS-free filtering |
| `outcome_semantic` | text NULL | Last terminal or returned semantic: `approved`, `approved_with_comments`, `revise_and_resubmit`, `rejected` |
| `required_on_site_date` | date NULL | R-27 manual in R1 |
| `linked_activity_node_id` | uuid NULL | WBS activity (C-12). R2 adds `schedule_activity_id` |
| `linked_procurement_ref` | text NULL | Opaque reference until spec 06 exists (R3) |
| `chain_config_id` | uuid | The chain settings used (section 2.4.6) |
| `contract_id` | uuid NULL | A WSH contract-header id (the contract header visible to the project), never the id of a CON row, so it reveals no commercial content. Reserved for spec 05 (section 2.5.5). No FK in R1 |
| `pricing` | text | CHECK in `none`, `unpriced`, `priced`. `kind = 'boq'` requires `unpriced` or `priced`; any other kind requires `none`. CHECK `pricing = 'none' OR contract_id IS NOT NULL` (an `unpriced` BOQ also needs the contract header). The application checks it **before the insert** and returns the stable `422 SUBMITTAL_CONTRACT_REQUIRED` instead of a constraint error |
| `drawing_id` | uuid NULL | For kind `drawing` and `shop_drawing`: the register entry the approved file becomes (set on approval) |

Constraints: `UNIQUE (tenant_id, project_id, ref)` (section 2.2), `UNIQUE (tenant_id, id)`, `UNIQUE (tenant_id, project_id, id)`. Indexes `(tenant_id, project_id, state)`, `(tenant_id, project_id, kind, discipline_id)`, `(tenant_id, submitting_org_id, state)`.

**`submittal_revisions`** (GRT child of `submittal`): `submittal_id`, `revision_no` (the module's own counter, not the engine cycle, section 4.3), `workflow_instance_id` and `workflow_cycle` (the instance and cycle this revision runs on; no FK, ADR-0014 D1), `state` (`draft`, `submitted`, `in_review`, `closed`), `submitted_at`, `submitted_by`, `compliance_statement_doc_version_id`, `country_of_origin` text, `sample_log` jsonb (array of `{description, received_on, location}` with a JSON Schema check at the application layer), `reason` (`initial`, `resubmission`, `new_proposal`), `previous_revision_id`, `gate_cleared_at` (set when the resubmission gate passed, section 3.5), `outcome_semantic`. `UNIQUE (tenant_id, submittal_id, revision_no)`. The file set of a revision is the attachment links with role `submittal_file` (primary), `datasheet`, `compliance_statement`, `test_report`, `sample_photo` (attachments on every record, L-016, section 7.1). Spec required fields (R-24) are checked at submit.

**`submittal_review_steps`** (GRT child, a projection of engine steps, maintained by the record state handler in the same transaction): `submittal_revision_id`, `workflow_step_id` (id only), `step_key`, `step_no`, `group_key` (parallel group), `org_id`, `participant_id`, `assignee_user_id` NULL, `state` (`pending`, `open`, `decided`, `skipped`, `cancelled`, `unassignable`), `code_semantic` NULL, `code_letter` NULL (snapshot of the project letter at decision time), `due_at`, `opened_at`, `decided_at`, `decided_by`, `acting_for`. This table is the source of the submittal register's per-party status (section 5.2). It holds no content, only status.

**`submittal_party_status`** is not a separate table. The register query reads `submittal_review_steps` through the submittal's grant, so every party that can see the submittal sees every step's organisation, state, code letter, due date and age (L-041: the register shows the status for every party).

#### 2.4.2 Markups

**`markup_layers`** (GRT, `record_type = 'markup_layer'`): one layer per reviewer per file. `submittal_revision_id` (or `drawing_revision_id`, exactly one, CHECK), `document_version_id`, `author_user_id`, `author_org_id`, `workflow_step_id` NULL, `state` (`draft`, `sealed`), `sealed_at`, `colour_token` text (assigned per reviewer, stable for the project), `page_count_at_creation`. `UNIQUE NULLS NOT DISTINCT (tenant_id, document_version_id, author_user_id, workflow_step_id)`, so a layer with no step (a drawing-revision markup) is also unique per reviewer. The base table is pure GRT with no scope columns. A layer on a price-bearing file lives in `markup_layers_con` (section 2.5.6).

**`markup_annotations`** (GRT child): `layer_id`, `page_no` int, `kind` (CHECK `pen`, `highlight`, `text`, `cloud`, `arrow`, `rectangle`, `callout`), `geometry` jsonb (coordinates as fractions 0 to 1 of the page, versioned by `geometry_schema` smallint, validated by Zod at write), `text` NULL, `lang`, `sort_order`. An annotation cannot exist outside its page range. Annotations of a `markup_layers_con` layer live in `markup_annotations_con`.

Rules:

- **Original files never change** (R-22). The layers are overlays. The viewer composes page raster plus layers. "Download with markups" is a derived rendition (flattened PDF) with provenance to the source version and layer ids, produced by the ADR-0007 pipeline job `render_markup`, which is idempotent on `(document_version_id, layer_ids_hash)`.
- **One layer per reviewer.** The reviewer edits its own draft layer while its step is open (`submittal:review`, or `submittal:check` at `contractor_review`, with A5 and A6). When the step is decided, the handler seals the layer in the same transaction: a trigger then rejects UPDATE and DELETE on the layer and its annotations for every role (append-only after sealing).
- **Visibility.** A draft layer is visible only to its author's organisation: the layer has one `originator` grant (author org) while draft. At sealing, the grant function adds `reviewer` grants for every organisation that holds a grant on the parent submittal revision (the submitter, earlier and current chain organisations). A reviewer at step k therefore sees the sealed layers and codes of steps before k in this revision and the sealed layers of earlier revisions. Layers of steps after k are not visible to k until sealed. **Scope applies first:** a layer, annotation, comment or action in a `_con` sibling table (section 2.5.6) is sealed to the contract parties only, never to every grant holder, because the sibling's CON policy applies in addition to the grants.
- **Preserved per revision.** A layer is bound to the `document_version_id` it was drawn on, which belongs to exactly one revision. A resubmission has a new document version and an empty layer set. Earlier layers stay readable on the earlier revision and are listed in the comment trail of the new round (section 5.3).

#### 2.4.3 Review comments and actions

**`review_comments`** (GRT child, pure GRT, no scope columns): `submittal_revision_id`, `workflow_step_id`, `author_user_id`, `author_org_id`, `body`, `lang`, `anchor` jsonb (`{document_version_id, page_no, x, y, annotation_id?}` with the same fraction rule), `requires_action` boolean (defaults true when the step code is B or C, false otherwise), `source` (`typed`, `ai_hint_copied`), `ai_hint_ref` text NULL (an opaque id, no content), `carried_from_action_id` uuid NULL, `sealed` boolean, `is_deviation` boolean, `spec_section_ref` text NULL, `deviation_ref` text NULL (section 2.13.2). Comments are drafted while the step is open, then sealed with the step. A comment on a price-bearing file is written to `review_comments_con` instead (section 2.5.6).

**`review_actions`** (GRT child, pure GRT, no scope columns): one row per comment that `requires_action` in `review_comments`, created by the handler when the reviewer's decision seals the step. An action lives in the sibling table of its comment: an action of a `review_comments_con` comment is a row of `review_actions_con`.

| Column | Notes |
| --- | --- |
| `review_comment_id` | `UNIQUE (tenant_id, review_comment_id)` |
| `submittal_revision_id` | The round the action belongs to |
| `assigned_org_id`, `assigned_user_id` | The submitting organisation and the handler user (L-041). Reassignable inside the submitting organisation with `submittal:edit` |
| `submittal_id` | Denormalised from the revision, for the gate trigger (section 3.5) |
| `state` | `open` or `closed` |
| `due_at` | From the calendar service, default 3 working days after the code is recorded (spec §5.3 "B acknowledged" SLA, a product default, configurable per project) |
| `justification` | text NULL. NOT NULL and at least 10 non-blank characters when `closed` (CHECK, plus the application message). Stored with `justification_lang` |
| `change_ref` | jsonb NULL: `{revision_id?, page_no?, annotation_id?, description?}`, the change that answers the comment |
| `closed_by`, `closed_at` | |
| `verification` | `pending`, `verified`, `rejected`. Set in the next round by a reviewer. `rejected` reopens the action (state back to `open`, `reopen_count` + 1) |
| `verified_by_step_id`, `verified_at` | |

Each closure is also written to the append-only `review_action_closures` (pure GRT; the closure of a `review_actions_con` action goes to `review_action_closures_con`, so a closure such as "re-priced rate to 12.40/m2" on a priced BOQ is CON and unreadable to the consultant and the client): `action_id`, `justification`, `change_ref`, `closed_by`, `closed_at`, `verification`, `verified_by_step_id`), so a reopened action keeps every earlier justification. After `closed`, `justification` and `change_ref` on the action cannot change (trigger). The minimum length check on the justification is a floor, not the control. **The real control is the next round:** the reviewer sees each closure and can reject it, which reopens the action, and the resubmission gate then blocks until it is closed again. A rejected closure creates a carry-forward comment (`carried_from_action_id`) in the new round.

#### 2.4.4 Company stamp at submission

L-041: the submitter applies its organisation's stamp. The digital-signatures design session defines what a stamp is. This design defines where it is applied and what is recorded.

**Where.** At submit (section 3.3), after the attached files are `ready` (E-04) and before the engine `start` call, the module requests a stamped rendition of each file with role `submittal_file` that is a PDF. A stamp never covers what is drawn (RULINGS §32): it goes on a strip added under the lower edge of page 1 as displayed. A position from the organisation's stamp definition, or the first empty place on the sheet, may replace the strip later. The stamped rendition is a derived artefact of the document pipeline (ADR-0007), with provenance to the source document version. The source file is never modified. The reviewers open the stamped rendition as the primary view and can open the original. A non-PDF file with role `submittal_file` is rejected at submit with `422 VALIDATION_FAILED` when stamping is required.

**Recorded**, one row per stamped file, in **`submittal_stamp_events`** (GRT child, append-only, UPDATE and DELETE blocked for all roles):

| Column | Notes |
| --- | --- |
| `submittal_revision_id`, `document_version_id` | The source |
| `workflow_step_id` | NULL for `kind = 'submission'`. The deciding step's id for `kind = 'forwarding'` (the `contractor_review` step) and for `kind = 'review'` (a reviewing step, section 2.4.4a). The step is open when the stamp is applied, so its id is known. The `onStepDecided` hook checks a matching row exists for the step (section 2.4.4a) |
| `stamping_org_id`, `stamped_by_user_id`, `applied_at` | Who and when (server time) |
| `revision_no` | The submittal revision |
| `source_sha256`, `stamped_document_version_id`, `stamped_sha256` | The file hash before and after |
| `stamp_definition_ref` | Opaque id of the stamp definition owned by the signatures design |
| `signature_event_id` | The `signature:create` event (U-14) that binds user, record, document hash, time and method (spec 01 R-25) |
| `kind` | `submission` (the submitter's company stamp at submit), `forwarding` (the main contractor's forwarding stamp at `contractor_review`, below) or `review` (the review-code stamp of a reviewing step, section 2.4.4a). `forwarding` was named `review` in the first version of this design. Nothing is built yet, so the rename costs nothing, and `review` now means the owner's review stamp |
| `outcome_letter`, `outcome_semantic` | NULL for `submission`. The code the stamp shows, for `forwarding` (A or B) and `review` (A, B, C or D): the project letter and its fixed semantic at application time |
| (no `consumed_at`) | The table is append-only, so consumption is its own insert-only row in `submittal_stamp_consumptions` (below). A `forwarding` or `review` row with no consumption row is an unused stamp (section 2.4.4a) |

**`submittal_stamp_consumptions`** (GRT pure child of `submittal_stamp_events`, insert-only, UPDATE and DELETE blocked for all roles): `stamp_event_id` (unique), `workflow_step_id`, `decision_ref` (the engine decision id, no FK), `consumed_at` (server time). Written only by the `onStepDecided` hook.

Rules: when the project setting `stamp_required` is true (the default for kinds `mas`, `shop_drawing`, `drawing`, `specification`, `boq`) and the submitting organisation has no active stamp definition, submit fails with `422 STAMP_NOT_CONFIGURED`. A stamp event exists for every primary file of a submitted revision (checked inside the submit transaction). Editing the revision's files after the stamp is impossible, because the revision is locked at `submitted`.

**Forwarding stamp at `contractor_review` (Q-12, binding).** A forward outcome (A or B) at the `contractor_review` step needs a `submittal_stamp_events` row with `kind = 'forwarding'` by the main contractor, with the same columns and its own application and rendition. The stamp is applied before the decision through `POST .../submittals/{submittalId}/revisions/{revisionNo}/review-stamp` (file work outside the engine transaction; the same endpoint applies the review stamp of section 2.4.4a, and the step key decides the kind), and the `onStepDecided` hook only checks that the row exists for the step (hooks do no file work, ADR-0014 D1). A forward decision without it is refused and rolls back with `422 REVIEW_STAMP_REQUIRED`. If the main contractor has no active review stamp, the result is `422 STAMP_NOT_CONFIGURED`, a code the signatures design owns (`docs/design/digital-signatures-basic.md`) and this design only references. A stamped rendition of a price-bearing file is CON: its stamp event goes to `submittal_stamp_events_con` and the rendition through `attachment_link_con`. Named test: forward without a review stamp is refused, with a stamp it succeeds, with no configured stamp it returns `STAMP_NOT_CONFIGURED`, and a non-party cannot see the CON stamp event or rendition. Q-9 and Q-12 are closed.

#### 2.4.4a Review stamp with the decision (U-47, L-052)

The owner's sign-off row says "Company stamps and review stamps on submitted and reviewed PDFs", and the stamped submittal loop is the demo anchor (U-60). So the **consultant's review stamp is in R1**. This replaces the earlier deferral (Q-9).

**What it is.** The review code (A, B, C or D, with the project's letter and label from `review_code_labels`, section 2.4.5) rendered as a stamp on the **reviewed rendition**, with the reviewer's name, the reviewing organisation's name, the date and the code. It is a derived rendition of the file the reviewer reviewed (the stamped rendition from the previous hand-off, so it carries the submission stamp and the forwarding stamp already on it). The source file is never modified. The reviewer's organisation stamp definition is the `review`-purpose `org_stamp` of the signatures design (`docs/design/digital-signatures-basic.md` section 9.2): **the same stamp configuration, signatory list, step-up and `STAMP_NOT_CONFIGURED` rule as the company stamp.** This design adds no stamp object.

**When it is applied.** Applying a stamp is file work, and ADR-0014 D1 forbids file work in a hook. So the stamp and the decision are two calls that the client makes together, in this order, as the pattern of the forwarding stamp:

1. The reviewer picks a code. The client calls `POST .../review-stamp` with `{stepId, outcome}`. The server checks that the step is open and assigned to the caller (or a delegate), that the caller is an active signatory of the organisation's `review` stamp with step-up fresh (signatures section 9.4), and that the reviewed file is a PDF. It records a `submittal_stamp_events` row (`kind = 'review'`, `workflow_step_id`, `outcome_letter`, `outcome_semantic`, the `signature_event_id` whose statement carries the code) and requests the rendition from the document pipeline. At this point the row and the rendition's attachment link carry only the `originator` grant of the applying organisation. No other organisation has a grant on either. The call returns when the rendition is `ready` (E-04), or `202` with the stamp id while it renders.
2. The reviewer records the decision through the engine endpoint (`POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions`) with the `signatureEventId` of the stamp. The decision is the moment the stamp becomes part of the record: the `onStepDecided` hook, in the engine transaction, checks that a stamp row exists for this step, that it is `ready`, that its `outcome_semantic` equals the decided outcome, that it has no consumption row, that it is not older than the maximum age (below), and that the step is still assigned to the same decider. It then inserts the `submittal_stamp_consumptions` row and, in the same transaction, writes the grants that let the next organisation read the stamp row and the rendition, as for sealed layers (section 2.4.2). The hook does no file work. This is the ADR-0014 D6 pattern: the file work comes first, and the decision only checks and consumes.

**Rules.**

| Rule | Result |
| --- | --- |
| A decision at a step with `stamp_on_decision = true` (section 2.4.6) and no unconsumed stamp row for the step | `422 REVIEW_STAMP_REQUIRED`, the decision rolls back |
| The stamp row shows another code than the decided outcome | `422 REVIEW_STAMP_CODE_MISMATCH`, the decision rolls back. The reviewer applies a new stamp. The earlier row stays unconsumed |
| The reviewing organisation has no active `review` stamp, or the version is outside its validity | `422 STAMP_NOT_CONFIGURED` (owned by the signatures design) |
| The caller is not an active signatory of the stamp | `403 FORBIDDEN`, audited (signatures section 9.4 check 2) |
| An unconsumed stamp row | Visible only to the applying organisation, because the grants for any other organisation are written only at consumption. A new application for the same step supersedes it (the later row wins) |
| A stamp older than 30 minutes at the decision | `422 REVIEW_STAMP_REQUIRED`, because the rendition prints the date the stamp was applied. The age limit is the unbound-signature lifetime of the signatures design (section 6, 30 minutes, product default), and the hook enforces it with the server clock |
| Retention | The retention job deletes the stamp rows' renditions that are still unconsumed after that lifetime. The sealed `signature_event` stays as evidence and is `unbound` |
| Reassignment or delegation after stamping | A stamp binds the step, the outcome and the decider. If the step is reassigned or delegated after stamping, the decision is refused with `REVIEW_STAMP_REQUIRED` and the new decider applies a new stamp |
| A resubmission | Needs new stamps. An old stamp never covers a new file version (signatures section 9.5) |

**Default per step.** `stamp_on_decision` is true for `consultant_review` and false for `pmc_review`, `client_approval` and `hse_review`. A project switches it per step in `review_chain_settings`. `contractor_review` keeps the forwarding stamp for a forward outcome (A or B) and needs no review stamp for C or D unless the project sets `stamp_on_decision` on it. Stamps stack: when the pipeline finds an earlier stamp at the anchor, it offsets the new one upward by its height so that no stamp hides another.

**Class.** A review stamp on a price-bearing file is CON: its row goes to `submittal_stamp_events_con` and the rendition through `attachment_link_con`, as for the forwarding stamp.

**Named tests.** (1) A consultant decision with no stamp is refused, with a stamp it succeeds, and the same decision with a stamp for code A and a decision of C is refused. (2) A non-signatory is refused, and a user with no stamp configured for the organisation gets `STAMP_NOT_CONFIGURED`. (3) The rendition shows the letter, reviewer, organisation and date, and its hash is recorded with the source hash. (4) An unconsumed stamp is invisible to the submitter. (5) A non-party cannot see a CON review stamp.

#### 2.4.5 Review code labels

**`review_code_labels`** (class TEN, project scoped). Four rows per project, one per fixed semantic: `semantic` (`approved`, `approved_with_comments`, `revise_and_resubmit`, `rejected`), `letter` (1 to 3 characters, uppercase letters or digits), `label_en`, `label_ar`, `colour_token`. `UNIQUE (tenant_id, project_id, semantic)` and `UNIQUE (tenant_id, project_id, letter)`. Defaults: A, B, C, D (spec §5.3). Mapping to engine outcomes is fixed (ADR-0014): approved, approved_with_comments, revise_and_resubmit, rejected. Decisions and events store the **semantic**, and the step projection also snapshots the **letter** used at the time, so a later relabel does not rewrite history. Changing a label needs `drawing:manage_register` and is audited (Catalogue request CR-6 covers a dedicated action).

#### 2.4.6 Review chain settings

**`review_chain_settings`** (class TEN, project scoped, versioned): per project and `kind`: `version`, `status` (`draft`, `published`), `steps` jsonb (validated by Zod). Each step: `key`, `role` (`submitter`, `main_contractor`, `consultant`, `pmc`, `client`, `hse`), `org_rule` (`submitting_org`, `contractor_org`, `project_participant_of_party_type`, `named_participant`), `required` boolean, `discipline_match` boolean, `sla_days`, `calendar_ref`, `parallel_group` NULL, `stamp_on_decision` boolean (section 2.4.4a). The default chain (L-041): submitter (the subcontractor when present), then main contractor, then consultant, with `pmc` and `client` as optional extra steps (`required = false`, off by default). Publishing a chain setting maps it to a project-scoped workflow template version (section 4.2) and stores `workflow_template_version_ref`. Each submittal pins the `chain_config_id` it started on.

#### 2.4.7 Pre-submission rule checks (U-49a, no AI)

Before a revision is submitted, four deterministic checks run on its files. They are rules over the file's text layer and file name, with no model and no network call. They exist to cut returned packages. The AI hints design (`docs/design/ai-review-hints.md` section 2.2 and 3.2) uses their findings as its exclusion list, so **the check keys below are the contract and are not renamed without changing that design**.

| Check key | What it checks | Applies by default to | Default severity |
| --- | --- | --- | --- |
| `title_block_present` | Every required title-block field is present in the title block region of each sheet. The required fields and the region come from the project's setting. Default fields: `drawing_number`, `title`, `revision`, `date` | `drawing`, `shop_drawing` | `block` |
| `revision_scheme` | The revision marked in the title block follows the project's revision scheme (section 2.3: numeric `00`, `01`, alphabetic `A`, `B`, or preliminary then contract `P01`, `C01`), and it is the expected one. For a drawing with a register entry the expected code is the next code of that drawing. Otherwise it must differ from the marking of the previous submitted revision | `drawing`, `shop_drawing` | `block` |
| `file_name_convention` | The file name matches the project's naming pattern for the kind. The pattern uses the placeholders `{PROJ}`, `{ORG}`, `{DISC}`, `{TYPE}`, `{SEQ:n}`, `{REV}` and `{ANY}`. `{PROJ}`, `{DISC}` and `{TYPE}` must equal the project's, the discipline's and the kind's codes, and `{ORG}` the submitting organisation's short code | All kinds | `warn` |
| `stamp_present` | The stamp requirement of section 2.4.4 can be met: the project setting `stamp_required` is true for the kind, the submitting organisation has an active stamp definition, the caller is an active signatory, and every primary file is a PDF. The stamp itself is applied by the platform at submit, so this check tells the user before submit what `STAMP_NOT_CONFIGURED` would say at submit | Kinds with `stamp_required` | `block` |

Required fields of the kind (R-24, for example `spec_section` or the datasheet) are not one of these four. They stay a `400 VALIDATION_FAILED` at submit, with every missing field in `errors[]` (AC-26).

**Results.** Each check gives `pass`, `fail` or `not_checkable` per file. `not_checkable` means the check could not run: a file with no text layer (a scan), a file that is not a PDF, or a title block region outside the sheet. It never blocks. It is shown as a notice, so the user knows the check did not run. The checks read the text layer through a read-only documents port (`DocumentText.pageText`, dependency D-9) and the file name from the document version. They hold no write port for documents, so **a check never changes the file** (static test, and a hash-before-and-after test).

**Settings.** **`precheck_settings`** (class TEN, project scoped, versioned): per project and `check_key`: `enabled`, `severity` (`block` or `warn`), `kinds` text[], `params` jsonb (validated by Zod: the title-block region as fractions 0 to 1 per sheet size, the required field names and their label aliases in English and Arabic, the naming pattern per kind). The naming pattern is a template of the placeholders above and is compiled to a linear-time matcher. A user-supplied regular expression is not accepted (ReDoS). Changing a setting needs `drawing:manage_register` (CR-14), is audited, and applies to later runs only, because every stored result keeps the severity and `rules_version` it ran under.

**When they run.**

1. **On demand**, as a dry run: `POST /submittals/{id}/revisions/{revisionNo}:precheck`. It returns the results and changes nothing but its own result rows. The uploader can run it any number of times while the revision is `draft`.
2. **At submit**, as guard (4a) of section 3.3, after the files are `ready` and scanned and before the stamp is applied. The checks run in their own short transaction so a refused submit still stores its findings. Any `block` check that fails returns **`422 PRE_SUBMISSION_CHECK_FAILED`** with the failing checks in `errors[]`: one entry per failing file and field, `path` `checks.<checkKey>.files.<n>.<field>` (`n` is the position in the revision's file set, never a file id), a stable field `code` (`TITLE_BLOCK_FIELD_MISSING`, `REVISION_NOT_IN_SCHEME`, `REVISION_UNEXPECTED`, `FILE_NAME_PATTERN_MISMATCH`, `STAMP_NOT_AVAILABLE`) and a catalogued bilingual `message`. A `warn` check never stops the submit. Its findings come back in the response's `warnings` member, the member that already carries the unassignable-step warning. A resubmission runs the checks again on the new files.

**Stored on the submission.** **`submittal_precheck_results`** (GRT pure child of `submittal_revisions`, insert-only, UPDATE and DELETE blocked for all roles): `submittal_revision_id`, `document_version_id`, `file_sha256`, `check_key`, `result` (`pass`, `fail`, `not_checkable`), `severity` (snapshot), `sheet_ref` NULL, `detail_code` NULL (the field code above), `found_value` and `expected_value` (text, 64 characters at most, the revision marking or file name part, S1), `run_kind` (`dry_run` or `submit`), `rules_version`, `run_by`, `run_at`. A result is reused when the file hash, the check and the `rules_version` are the same. The register and the revision page show the submit run, so a reviewer sees which checks passed, warned or were not checkable.

**What leaves the module.** `SubmittalChecks.findings(revisionId)` (section 5.3) returns only `{checkKey, sheetRef}` for each `fail`, never `found_value`, `expected_value` or file content, so the hint run gets names and sheet numbers and nothing else. No event, log line or search entry carries `found_value`.

**Named tests.** (1) A sheet with no revision in its title block, with the check at `block`, refuses the submit with `PRE_SUBMISSION_CHECK_FAILED`, lists the check in `errors[]` and stores one `fail` row. (2) The same check at `warn` lets the submit through, with the finding in `warnings`. (3) A scanned file with no text layer returns `not_checkable` and never blocks. (4) A revision marking `D` where the scheme expects `C` fails `revision_scheme` with `REVISION_UNEXPECTED`. (5) The document hash is the same before and after every run. (6) A file name that the pattern rejects gives `FILE_NAME_PATTERN_MISMATCH`, and a pattern given as a regular expression is refused by the settings schema. (7) A severity change leaves earlier rows unchanged.

#### 2.4.8 Who reads a submittal without a step of it (ledger L-083, L-084)

The client's side and the consultants who supervise the work have the full picture and never have to ask anybody.

- **Who.** Every active company of the project with a login whose party type is `developer`, `pmc`, `cost_consultant`, `lead_consultant` or `supervision_consultant` reads every submittal. A design office (`mep_consultant`, `design_subconsultant`) may be the contractor's own, and the product does not record who appointed it: it reads the submittals it holds a step of, and those of a trade it answers for (an active responsibility row for the trade whose code is the submittal's discipline code, in lower case). Not another contractor, a subcontractor or a supplier.
- **When.** When the submittal reaches the consultant's side: the first step that is not the contractor's own check opens, at the submit when there is no such check. Each later revision is given at the same moment of its own round. A draft and the contractor's own check stay inside the contractor.
- **What.** A `copy` grant on the submittal and on the revision: the register, the page, dates, files and state. The outcome, comments, marks, sheet, stamped file, signatures and marked copy follow the rule of every other company (RULINGS §26 and §33): after the round has ended, and never the contractor's internal check. A company that reviews keeps the `reviewer` grant of its step.
- **Read means read.** No work item, no notification and no action comes with it. In the database a company that holds `copy` inserts, updates and deletes no row of the submittal, its files, review steps and marks, or its approval. The company of a step that holds `copy` is given `reviewer` instead. The row of the contractor's own check in `submittal_review_steps` is read by the originator alone, and the engine's decision of that check by no company that holds `copy`.
- **Asking again.** A reader may ask again for a failed document. Each company has its own limit of five after the first request.
- **A sender that is suspended or removed** passes nothing on until it is active again.
- **Priced kinds are not shared.** The code holds the list of shared kinds (`mas`, `shop_drawing`); a new kind states itself before it compiles.
- **Who passes it on.** The contractor, as originator, in the transaction of the step. A company that becomes active later is given what has reached the consultant by a consumer of `participant.activated`, one transaction per submittal in the originator's scope. Submittals that existed when the rule was installed are granted once by a data migration.
- **Removal.** A removed company loses these grants with all others. A `copy` grant never makes a record wait for a hand-over.
- **Recall.** Once given to any other company, a revision is no longer recalled (section 4): withdraw and send a new one.

### 2.5 Submittal kinds and commercial content

#### 2.5.1 Kinds and their required fields (R-24)

| Kind | Numbering type code | Required at submit |
| --- | --- | --- |
| `mas` | MAS | A file with role `datasheet`, a `compliance_statement` file, `country_of_origin`, `spec_section` |
| `shop_drawing` | SHD | A primary file, `discipline_id`, `wbs_node_id` (the trade or package), the drawing reference (`drawing_id` or a typed reference) |
| `method_statement`, `rams` | MS, RAMS | A primary file, `linked_activity_node_id`, the hazard summary reference (an attachment link role `hazard_summary`) |
| `drawing` | DWG | A primary PDF. The approved file becomes a drawing revision (section 3.3, on approval) |
| `specification` | SPC | A primary file, `spec_section` that exists in the project's section index (`spec_section_id`, section 2.5.1b) |
| `material_sample` | SMP (type code only) | A primary file or photo with role `sample_submitted`, `spec_section`, the sample description. The reference is the submittal's own `ref` (section 2.5.1a) |
| `boq` | BOQ | A primary file with role `boq_quantities` (unpriced), and `pricing` set |

All kinds run the same engine and the same state machine. Differences are only the required-field check, the default chain, the SLA default (14 calendar days for MAS and shop drawings, 7 for MS and RAMS, project setting, spec §5.3), and the parallel HSE group for `method_statement` and `rams`.

#### 2.5.1a Material samples (L-050, final ruling)

These are hooks only. The material-samples design (PR #94) builds on them.

- **Kind.** `material_sample` runs the same engine, chain and gate as every kind. Its stable reference is the submittal's own `ref` (allocated at first submit by `NumberingService`, per project and not per revision, because a submittal keeps its `ref` across revisions). There is no separate sample reference and no separate numbering type.
- **Attachment roles.** `sample_submitted` (the photos or files the contractor submits) and `sample_approved` (the photos fixed at approval), both on the GRT revision. Approved photos are **pinned to the approved revision**: links with role `sample_approved` are insert-only (a trigger on the `attachment_link_grt` table, D-8, blocks UPDATE and DELETE), carry `submittal_revision_id`, and a resubmission has its own set, so it cannot replace the approved photos of an earlier revision.
- **No grant widening at approval.** Approval gives nobody access. Who reads a submittal without a step of it is the rule of section 2.4.8, which replaces the earlier statement that developer-class participants never read a revision (ledger L-083). Publication into `approved_samples` still copies an allow-listed field set only.
- **Publish hook.** `submittal_kind_settings` (class TEN, project scoped) flags kinds with `publish_on_approval` (true for `material_sample` by default). The `onClosed` hook, on outcome A or B of a flagged kind, calls the material-samples port `MaterialSamples.publishApproved(tx, {...})`, which publishes an **allow-listed field set** (the submittal `ref`, title, spec section, a material description, the approved revision number and date) and **publication links** to that revision's `sample_approved` photos into the WSH `approved_samples` register owned by PR #94. No comments, markups, actions or step history are published. The publication links are the one sanctioned exception to R9-GRT: they are insert-only, audited, and registered in the fitness test as an exception. The port name and field list are confirmed in PR #94.
- **Site mismatch.** A mismatch found on site is raised through the existing `DeviationRegister.raise` port. The variations design adds the source kind (CR-13).

#### 2.5.1b Specification sections (U-48a, L-052)

A specification section goes through the same review chain, comments, actions and resubmission gate as a drawing. The kind is `specification` (numbering type `SPC`), the chain is `02.submittal_review` with the default 14 calendar day SLA, and the gate of section 3.5 applies to every revision (`RESUBMISSION_ACTIONS_OPEN`). Nothing is created on approval in R1, except the register status below. Specification sections carry no price (`pricing = 'none'`), so the kind never goes to a CON table. The usual submitter is the main contractor (a proposed section or an alternative) and the usual reviewer is the lead consultant.

**The section index.** The project has an index of its specification sections, loaded by the lead consultant or the project admin. **`spec_sections`** (class WSH, project scoped, owner is the organisation that loaded the row): `section_no` text (1 to 32 characters, for example `09 30 13`, taken as written), `title_en`, `title_ar` NULL, `division` text NULL, `status` (`active`, `retired`), `source` (`imported`, `manual`). `UNIQUE (tenant_id, project_id, section_no)`. The index loads from a CSV in one action (`POST /spec-sections:import`, upsert by `section_no`, idempotent). Rows are never deleted, only retired, so an old submittal keeps its section.

**On the submittal.** `submittals.spec_section_id` (uuid NULL, composite FK to `spec_sections`) is set by the server from `spec_section` when an active index row matches. For kind `specification` it is required: a section number that is not in the index fails with `422 SPEC_SECTION_UNKNOWN` (params: `specSection`), at create and again at submit. For the other kinds (`mas`, `material_sample` and so on) the text stays free, and the id is set when the section matches, so the register can count them.

**The register.** `GET /spec-sections` returns one row per index section the caller can see, with:

| Field | Meaning |
| --- | --- |
| `sectionNo`, `title` | From the index |
| `submittalCount` | Submittals of kind `specification` for this section that the caller can view |
| `status` | The state of the latest such submittal: `not_submitted`, `draft`, `in_review`, `returned`, `rejected`, `approved`, `approved_with_comments`, `withdrawn` |
| `latestLetter`, `openActionCount` | The latest code letter and the open comment actions of that submittal |
| `relatedCount` | Submittals of the other kinds that carry the section (MAS, samples), counted for the caller |

The counts and the status come from the caller's grants, so a section's register row never reveals a submittal the caller cannot see: only the submittals the caller may see are counted. `GET /spec-sections/{id}/submittals` lists the submittals of one section, and `GET /submittals?specSectionId=` filters the submittal register the same way.

**Named tests.** (1) A specification section goes through submit, a consultant code C with a comment, the gate blocking the resubmission, the action closed and accepted, and a resubmission that passes. (2) A section not in the index is refused with `SPEC_SECTION_UNKNOWN`. (3) The register shows each section with its count and status, and a section with no submittal shows `not_submitted`. (4) A register row counts only the submittals its reader may see.

#### 2.5.2 What the register shows

The submittal register is a query over `submittals`, `submittal_revisions` and `submittal_review_steps`, filtered by the caller's grants. For every submittal and the current revision it returns: reference, kind, title, current revision, state, outcome semantic and letter, and, for each chain step, the organisation, state, code letter, due date, days used and an SLA colour (green under 50%, amber 50% to 100%, red when breached). Every party that can see the submittal sees every step's status. The ball-in-court party is the organisation of the open step (or the submitting organisation when returned).

#### 2.5.3 Resubmission

A revision n+1 may follow any outcome: A, B, C or D. `new_proposal` (after D) and `resubmission` (after A, B or C) are new rows in `submittal_revisions` with the previous round linked. The gate (section 3.5) applies to every one of them, always. "Resubmit for record" is a project option that **requires** a revision after B. It is not the switch for the gate. After a closed instance (A or B) the new revision starts a new engine instance linked to the earlier one (`start(previousInstanceId)`, ADR-0014 ER-9).

#### 2.5.4 AI hints hook

L-041 adds an optional "AI hints" panel hook for the uploader and the reviewers. The AI boundary (ADR-0008, amendment in progress) is not decided yet, so R1 builds only the hook.

- A port `AiHintProvider.hints(context)` with a null implementation. A tenant setting `ai_hints_enabled` (default false) gates the endpoints (`404 NOT_FOUND` when off, so the feature is not discoverable).
- **`ai_hints`** (class PRV, owner is the requesting organisation, `expires_at` default 7 days, a product default): `target_kind`, `target_id`, `audience` (`uploader`, `reviewer`), `requested_by`, `status`, `payload` jsonb (text snippets with citations to document, page and region), `provider_ref`, `prompt_version`, `created_at`. It is excluded from search, from audit content (the audit event carries the hint id and a payload hash, never the text), from transmittals, from exports and from events. **A hint fails closed and is refused before the port call** with `422 AI_HINT_FILE_PRICE_BEARING` when any of these holds: (a) the file's current classification is price-bearing; (b) the file has **no classification row** and belongs, or will attach, to a submittal with `pricing <> 'none'` (a draft file has no row until submit); (c) its attachment role is `boq_priced`. The check runs before `AiHintProvider.hints`, so the provider is never handed the content, and no `ai_hints` row is written. A later flip to non-priced lets hints through **for that file version only**, from the flip onward. There is no `ai_hints_con` table, so no hint text derived from a price-bearing file is ever stored.
- **A hint is never part of the record.** It is shown in the panel only. The only way into the record is the reviewer choosing "copy to comment", which creates a `review_comments` row with `source = 'ai_hint_copied'` and the opaque `ai_hint_ref`, as a draft comment the reviewer edits and owns. The code and the comments stay human decisions (spec §11).
- The permission for using hints does not exist in the catalogue (CR-8).

#### 2.5.5 Commercial content (L-039)

L-039: priced BOQs under a subcontract are contract-scoped money (class CON). The consultant and the client never see subcontract prices.

- No document-control table has a money column. The header rows (`submittals`, `submittal_revisions`, steps, comments, actions) are class GRT with no price, so the fitness test passes.
- A BOQ submittal has two kinds of file, by attachment role: `boq_quantities` (no prices, class WSH-visible as any submittal file) and `boq_priced` (prices). A `boq_priced` file is allowed only when `submittals.pricing = 'priced'` and `contract_id` is set. Access to it is class CON through the platform documents module: the attachment link and the document carry `contract_id`, and the read policy is the CON predicate with `contract_party` membership (dependency D-1).
- Chain steps are not restricted by contract, but **files, comments and markups are** (section 2.5.6). A consultant or client step on a subcontract BOQ reviews the `boq_quantities` file. A price-bearing file is neither listed nor downloadable for them, and its existence is not revealed (the attachment list omits it: `404` for a direct request).
- Derived data obeys the same class: no price in titles, comments of CON files are CON, CON file text is not indexed until `search_entry_con` (ADR-0016) exists, a transmittal containing a `boq_priced` item is allowed only to recipients who may read it (`422 REFERENCE_INVALID` on a hidden item for the caller, `422 TRANSMITTAL_RECIPIENT_NOT_ENTITLED` when the caller sees it and the recipient may not), external links reject it (`SENSITIVITY_EXTERNAL_BLOCKED`, S2 is above the external level), and notifications, My Work rows and audit content carry no price.
- **Status.** R1 has CON: its policy and `contract_party` are defined in ADR-0005 Amendment 4 (PR #62) and ship with the tenancy slices. D-1 is a hard dependency: **no slice that stores priced or price-bearing content ships before the CON policy.** Until it does, the API rejects `pricing = 'priced'` and any price-bearing attachment with `422 PRICING_NOT_AVAILABLE` (a stable code of its own). The columns, CHECKs and guards ship in DC-3. See Q-1.
- **Test (fixture of PARTIES section 4.5, adapted):** seed one subcontract with a priced BOQ file, sign in as each of consultant, PMC, cost consultant not on the contract, and client, and assert that the price appears in no list, search result, export, notification, My Work row, audit view or transmittal. This test arrives with DC-14, which enables pricing once D-1 ships.

#### 2.5.6 Contract-scoped rows and price-bearing classification

Comments, markups and actions on a commercial file would otherwise reach every organisation with a grant on the submittal, including the consultant and the client. Four rules close that.

1. **One class per table (R9).** Policies may not contain `OR`, so a table is never "GRT for some rows and CON for others". Rows derived from a priced file live in sibling tables, each with `contract_id uuid NOT NULL`, the CON restrictive policy (the Amendment 4 `contract_party` membership for `app.participant_id`) **and** the parent's grant policy, and no `OR`:
   `review_comments_con`, `markup_layers_con`, `markup_annotations_con`, `review_actions_con`, `review_action_closures_con`, `submittal_file_classifications_con`, `submittal_stamp_events_con`, `baseline_set_items_con`, `submittal_baseline_links_con` and `transmittal_items_con`. The base tables (`review_comments`, `markup_layers`, `markup_annotations`, `review_actions`, `review_action_closures`, `submittal_file_classifications`, `submittal_stamp_events`, `baseline_set_items`, `submittal_baseline_links`, `transmittal_items`) are pure GRT or WSH, with no `visibility_scope`, `contract_id` or `price_bearing` column. `baseline_set_items_con` carries the CON policy **and the project policy** (`tenant_id` and `project_id`), because its parent `baseline_sets` is WSH and has no grant policy to inherit. A sibling has the same columns as its base table plus `contract_id`, and composite FKs to its own CON parents (a `review_actions_con` row references a `review_comments_con` row).
   **Readers** use `security_invoker` `UNION ALL` views over each base and sibling pair (`review_comments_all`, `review_actions_all`, `markup_layers_all`, `markup_annotations_all`, `review_action_closures_all`, `submittal_file_classifications_all`, `submittal_stamp_events_all`, `baseline_set_items_all`, `submittal_baseline_links_all`, `transmittal_items_all`). The views run under the caller's role, so each branch applies its own table's policy and a non-party gets only the GRT branch. The register, the comment trail, the gate and the baseline compare read these views. **Writers** choose the table once, from the file's classification (rule 3), inside the transaction. An action is created in the sibling table of its comment.
2. **Attachment links and renditions.** A price-bearing link or rendition (stamped, flattened, watermarked, printed, preview) is stored through ADR-0007's `attachment_link_con` and the CON rendition path, never as a nullable flag on a shared table. ADR-0017 document jobs are submitted with `commercialScope`, so a rendition of a price-bearing file is CON. This is hard dependency D-1.
3. **Classification, fail closed, append-only (a row exists from submit).** For a submittal whose `pricing` is not `none`, the system inserts a classification row for every file version **at submit**, with `price_bearing = true` and `classified_by = NULL`, into `submittal_file_classifications_con`. A file is therefore never unclassified, and every comment, markup and action on it has a classification row to reference. Comments and markups on a file whose current classification is `true` go to the `_con` siblings, on a file classified `false` to the base tables. A reviewer who cannot see a classification row cannot see the file, so a write against it is `422 REFERENCE_INVALID`.
   - **Append-only, no DELETE.** Classification rows are never updated or deleted (a trigger refuses both, for every role). Each row has `seq` (per file version) and `supersedes_id`. The current classification of a file version is the row with the highest `seq` in `submittal_file_classifications_all`. A change writes a new row, never edits one.
   - **AI hints.** The classification above also gates AI hints (section 2.5.4): a price-bearing or unclassified-on-a-priced-submittal file is refused with `422 AI_HINT_FILE_PRICE_BEARING`.
   - **Reading.** A non-party reading `GET .../classifications` sees only the base rows (`price_bearing = false`), never a `_con` row, so the existence of a priced file is not revealed.
   - **Confirm price-bearing.** The main contractor confirms a file as price-bearing with an audited **supersede row with the same value** (`price_bearing = true`, `classified_by` set). This is what lets a `boq_priced` file be forwarded.
   - **Flip to false (main contractor only, `contractor_review` step).** Allowed only while the file version has **no comment, markup or action** in either the base or the `_con` tables. The flip writes, in one transaction, a `_con` **tombstone** row (`state = 'released'`, superseding the current row) and a new `price_bearing = false` row in the base table with a higher `seq`. Nothing is deleted. It is audited.
   - **After the first child exists**, a change is a supersede that moves nothing out of CON: the existing `_con` comments, markups and actions stay in their `_con` tables whatever the new value says, and the file stays price-bearing for them. A flip request is refused with `422 CLASSIFICATION_LOCKED`.
   - **Forwarding.** The `contractor_review` step cannot be decided forward (A or B) until every file version on the revision has been confirmed or flipped by the main contractor (`classified_by` set). Otherwise `422 FILES_UNCLASSIFIED`. Where there is no subcontractor, the same check runs at submit, by the submitting organisation (section 3.3 submit guards).
   - **Tests, both paths:** (1) flip before any child exists: tombstone plus base row, the next comment goes to the base table, nothing deleted; (2) flip after a comment exists: refused (`CLASSIFICATION_LOCKED`), a same-value supersede accepted, and the existing `_con` rows are unchanged and still unreadable to a non-party; (3) a comment by the submitter before classification lands in `review_comments_con`; (4) UPDATE and DELETE on classification rows are refused for every role.
4. **Derived data.** Anything derived from a CON record is CON, with `contract_id` and the `contract_party` policy (R7): child rows, snapshots, renditions, comments, index rows, events and notifications. Renditions (stamp, watermark, flatten, print, preview) are ADR-0017 document jobs submitted with `commercialScope`, so a rendition of a price-bearing file inherits it. Extracted text, thumbnails and AI hint inputs follow the file. Work items of a contract-scoped action use ADR-0014's `work_item_con` (the platform work-item store), and search entries of CON content wait for ADR-0016's `search_entry_con`: **CON content stays out of the search index until it exists**.
5. **Events and free text (R7).** Events about a CON row carry ids and status only, never an amount, text or price, and are consumed only by `contract_party`-scoped consumers. A WSH or GRT row, and an event with a general audience, carries at most a `has_cost` flag and the submittal id. **Free text, stated once:** free text on a **price-bearing file** (comments, justifications, closures, change descriptions) lives in the `_con` rows. Free text in **base rows** on a submittal with `pricing <> 'none'` (comments, justifications and closures on unpriced files) passes the platform money guard, `422 MONEY_IN_TEXT` (owned by the API conventions, §6.3), and the UI warns not to type prices. The submittal `title` stays S0 with the same UI warning. Rule 1 and this rule do not conflict: rule 1 decides the table from the file's classification, this rule describes what the base-table text may contain.
6. **Metadata side channels.** The quantities-only file is uploaded by the submitter as its own file and is not derived from the priced file by the platform. A non-party sees only the size, page count, hash and ETag of files it may read, and attachment counts, totals and bundles (a "download all" archive) are computed over visible files only. Named test: for a consultant on a priced BOQ, the attachment list, the count, the total size, the archive and the file ETags are identical whether or not a priced file exists.

### 2.6 RFIs

**`rfis`** (class GRT, `record_type = 'rfi'`): `ref`, `subject`, `question` (text), `lang`, `discipline_id`, `location_node_id`, `raised_by_user_id`, `raised_by_org_id` (= `owner_org_id`), `addressed_org_id`, `addressed_role` text, `response_due_on` date (derived from the SLA setting, can be shortened, never extended, R-29), `sla_days`, `sla_basis` (`calendar` | `working`), `critical_path_flag` boolean, `blocked_activity_node_id` NULL, `blocked_from` date NULL (R-30), `blocker_id` uuid NULL (a platform blocker raised or linked through the `Blockers` port, R8; no local blocker register, no FK), `cost_impact_flag`, `time_impact_flag` (set by the responder), `state`, `workflow_instance_id`, `clarification_used` boolean (once per cycle, spec §5.4), `paused_ms` bigint (read from the engine at pause for the delay report), `drawing_id`, `pin_id` NULLs. CHECK `critical_path_flag = false OR (blocked_from IS NOT NULL AND (blocked_activity_node_id IS NOT NULL OR blocked_description IS NOT NULL))`. Child **`rfi_responses`**: `rfi_id`, `cycle`, `responder_user_id`, `body`, `lang`, `responded_at`, `accepted` (`pending`, `accepted`, `rejected`), `rejection_reason`. Re-open creates a new response row (spec §4.1). Attachments through links. Addressee organisation holds the `addressee` grant, the raiser `originator`, and the consultant PM and developer representative get `reviewer` or `copy` grants through the project's escalation settings so they can see overdue items.

### 2.7 Correspondence: instructions, site memos, letters

One table family, because the catalogue has one resource `correspondence` for letters and instructions (PARTIES lists mapping instructions to it as an open choice, CR-1).

**`correspondence_items`** (class GRT, `record_type = 'correspondence'`): `kind` (`letter`, `instruction_ei`, `instruction_ai`, `site_memo`), `ref`, `subject`, `body`, `lang`, `from_org_id` (= `owner_org_id`), `to_participant_ids` (child table `correspondence_recipients` instead of an array: `item_id`, `participant_id`, `org_id`, `kind` `to`|`cc`), `response_due_on`, `effect_cost`, `effect_time`, `effect_scope` (booleans, instruction only), `contractual_notice` boolean, `notice_clause_ref` text NULL, `reply_to_id` NULL, `converted_from_id` NULL (memo converted to letter), `state`, `workflow_instance_id` (acknowledgement), `issued_at`. Child **`correspondence_receipts`** per recipient: `delivered_at`, `first_viewed_at`, `acknowledged_at`, `acknowledged_by`, `signature_event_id`. Receipt timestamps are server set and write-once (a trigger refuses changing a non-null value, R-38).

Visibility: the author organisation `originator`, each recipient organisation `addressee` or `copy`. A memo with no recipient is visible to the author organisation only until sent.

### 2.8 Transmittals, distribution and external links

**Two ways a transmittal comes to exist (U-43, L-052).** The owner's sign-off row says a transmittal "is created automatically each time a document passes between parties", and the leader ruled that the sign-off wins. So:

| Origin | Who creates it | When | Draft state |
| --- | --- | --- | --- |
| `automatic` | The system, inside the transaction of the hand-off | At each of four triggers (below) | None. It is born `issued` |
| `from_list` | The document controller, in one action (`POST .../transmittals:from-list`) | Ad hoc, for sends the automatic transmittals do not cover: extra copies, authorities, suppliers, external links, a set of published drawings | `draft`, then `issue` |
| `manual` | The document controller or any holder of `transmittal:create` | Ad hoc, by choosing items by hand | `draft`, then `issue` |

All three live in one table and one **transmittal register** (`GET /transmittals`, filter `origin` and `trigger`). The normal review flow needs no hand-built transmittal: the document controller's manual and from-list sends are for the cases the flow does not reach. Issuing a transmittal is still the only way to formally issue a controlled document to another organisation (spec §5.5), and the automatic transmittal is an issued transmittal.

**`transmittals`** (class GRT, `record_type = 'transmittal'`): `ref` (`TMT-...`, glossary C-34), `purpose` (`for_information`, `for_approval`, `for_construction`, `for_record`), `from_org_id` (= `owner_org_id`), `issued_at`, `issued_by`, `response_required_by` NULL, `corrects_transmittal_id` NULL (R-37), `state` (`draft`, `issued`, `void`), `kind` (`internal` or `external`), `workflow_instance_id` NULL, `meeting_id` NULL (the weekly minutes distribution of spec 03 is a transmittal with purpose `for_information`, glossary C-22), and the columns that make a hand-off traceable:

| Column | Notes |
| --- | --- |
| `origin` | CHECK in `automatic`, `from_list`, `manual` |
| `trigger` | NULL unless `origin = 'automatic'`. CHECK in `submit`, `forward`, `return`, `issue_for_construction` |
| `recipient_org_id` | NULL unless `origin = 'automatic'`. The one recipient organisation of an automatic transmittal. Composite FK to the organisation |
| `workflow_step_id` | NULL unless the hand-off is a workflow step. The step that opened (`submit`, `forward`) or was decided (`return`). Id only, no FK (ADR-0014 D1) |
| `submittal_revision_id` | NULL unless the hand-off is a submittal revision. Composite FK |
| `drawing_revision_id` | NULL unless the trigger is `issue_for_construction` through a drawing publish. Composite FK |
| `baseline_set_id` | NULL unless the trigger is `issue_for_construction` through freezing an `issued_for_construction` baseline set |
| `auto_key` | NULL unless automatic. `{trigger}:{subjectId}:{cycle}:{stepRef}:{recipientOrgId}`, where `subjectId` is the submittal revision, drawing revision or baseline set id, `cycle` is the engine cycle (0 when none) and `stepRef` is the opened step's id for a step hand-off (the first opened step of the batch when steps open together), and `end` for a `return` fired by `onReturned` or `onClosed`, and `0` for `issue_for_construction`. Two hand-offs of one cycle to the same organisation through different steps therefore never collide. `UNIQUE (tenant_id, project_id, auto_key)`, so the same hand-off can never create two transmittals |

Constraints: `CHECK (origin <> 'automatic' OR (trigger IS NOT NULL AND recipient_org_id IS NOT NULL AND auto_key IS NOT NULL AND state = 'issued' AND kind = 'internal'))` and `CHECK (origin = 'automatic' OR (trigger IS NULL AND recipient_org_id IS NULL AND auto_key IS NULL))`. The application checks these before the insert.

**The four triggers.** Each runs in the transaction of the hand-off. The module's engine hooks (section 4.4) and the publish transaction call one function, `Transmittals.issueAutomatic(tx, {trigger, from, recipientOrg, subject, step?})`. The function writes the transmittal, items and recipients, allocates the number from `NumberingService` (section 2.2), writes the audit entry and the outbox event, and returns the existing row when `auto_key` already exists (idempotent).

**Same organisation.** When the sender and the recipient are the same organisation, for example the main contractor submitting for a record-only subcontractor (L-061), no transmittal is created and the hand-off record says so.

| Trigger | Fires when | From | Recipient organisation | Items (exactly the versions sent) | Purpose |
| --- | --- | --- | --- | --- | --- |
| `submit` | A revision is submitted or resubmitted, in the submit transaction, after the engine has opened the first step and its grants are written | The submitting organisation | The organisation of the first open step. Parallel steps that open together in one transaction and share an organisation give one transmittal | Every file of the revision's file set: the stamped rendition of each primary file (carrying the submission stamp) and the supporting files (`datasheet`, `compliance_statement`, `test_report`, `sample_photo`) | `for_approval` |
| `forward` | The engine opens a step whose organisation is not the submitting organisation, after a decision of A or B at the previous step. Typically the main contractor's forward to the consultant | The organisation of the step that was decided | The organisation of the step that opened | The forwarding-stamped rendition (carrying the submission stamp and the forwarding stamp) and the supporting files | `for_approval` |
| `return` | A decision sends the document back: a C or D at any step, an A or B at the last step, or an A or B whose next step belongs to the submitting organisation (`acknowledge_comments`) | The organisation of the deciding step | The organisation that sent the document to the deciding step, and the submitting organisation when it is a different one. Each gets its own transmittal | The review-stamped rendition when the step has `stamp_on_decision` (section 2.4.4a), else the reviewed file version. Comments, markups and actions are not items: they reach the grantees through their own grants (section 2.4.2) | `for_information` |
| `issue_for_construction` | A drawing revision is published and its `status_code` is the project's issue-for-construction code (a flag on the project's suitability list, section 2.3), or an `issued_for_construction` baseline set is frozen (section 2.13.1) | The publishing organisation | Each organisation reached by the project's `distribution_lists` for the discipline and document type. With no matching list, the main contractor organisation | The published file version and its hash, with `revision_ref` the revision code. For a baseline set, one item per set item | `for_construction` |

**One hook owns each return.** The engine fires `onReturned` and `onClosed` once per cycle, with the group result of a parallel group (the MS and RAMS chain). So `return` has exactly one owner per case, and `onStepDecided` issues no transmittal:

| Case | Owner of the `return` |
| --- | --- |
| C or D (the instance is `awaiting_resubmission`) | `onReturned` |
| A or B at the last step (the instance closes) | `onClosed` |
| A or B whose next step belongs to the submitting organisation (`acknowledge_comments`) | `onStepOpened` of that step |
| A or B that forwards to another organisation | None. This is a `forward`, owned by `onStepOpened` of the next step |

**Recipients.** Participants, not organisations, are the recipients (PARTIES section 6). For `submit` and `forward` the recipients are the assignees the engine resolved for the opened step, and for a step assigned by role every active participant holding the role (kind `to`). For `return` they are the submittal's `handler_user_id` participant (`to`) and the organisation's document controllers (`cc`). For `issue_for_construction` they are the list members of the organisation, else its document controllers. A step the engine marks `unassignable` addresses the tenant admin of the organisation, as the work item does.

**Grants.** The transmittal is GRT. The automatic issue writes, in the same transaction, the `originator` grant for the sending organisation and one `addressee` grant on the transmittal for `recipient_org_id`, and nothing else. So the recipient can read its own transmittal and no other organisation can: the consultant does not see a subcontractor's `submit` transmittal to the main contractor, and a nominated subcontractor does not see the main contractor's `forward` to the consultant. The transmittal grants no access to the records it lists. Those grants come from the hand-off.

**Entitlement.** The grants of the hand-off are written before the transmittal, so the recipient can view the primary file. An item the recipient organisation cannot view (a price-bearing file of a submittal where it is not a contract party, section 2.5.6) is **left out silently**. The hand-off is never refused for it, the omitted item is never named in the transmittal, and the audit entry records only the number omitted. Items of a CON file that the recipient may view go to `transmittal_items_con` as in section 2.8 below. If no item is left, the invariant that the recipient can view the primary file is broken, and the transaction rolls back as an internal error.

**Fail closed.** For `submit`, `forward` and `return`, the transmittal is written in the transaction of the hand-off. If it cannot be created, the hand-off rolls back, so a document never passes between organisations without a transmittal. `issue_for_construction` is the exception: a distribution-list organisation that cannot view the drawing (its discipline or location scope, A3 and A4) is **skipped**, the audit entry records the number skipped, and the publish never rolls back for it.

**Receipt and acknowledgement.** `sent_at` and `delivered_at` are set to the server time of the hand-off. `first_viewed_at` is set by the server the first time the recipient participant opens an item. All three are write-once (R-38). An automatic transmittal starts **no acknowledgement instance**: the review step is the action, and a second prompt would add noise. The recipient can still acknowledge it with `transmittal:acknowledge`, and the signature is write-once.

**Quiet default.** An automatic transmittal creates no notification and no work item of its own. The step it belongs to already notifies the assignee. The project setting `auto_transmittal_notify` (default false) adds a notification when switched on. The transmittal is visible in the register, on the submittal's timeline and on the drawing revision.

**Immutable.** Items and recipients are immutable from creation. An automatic transmittal cannot be edited or voided (`422 TRANSMITTAL_AUTOMATIC_IMMUTABLE`). A correction is a new manual transmittal with `corrects_transmittal_id`. A recall or withdraw does not void the transmittal that carried the submission: the receipt is evidence that the document was sent, and the recall is its own audit entry.

**Not a trigger.** A comment, a markup, an action closure, an RFI, a letter or an acknowledgement step creates no automatic transmittal. A move inside one organisation creates none either.

**`transmittal_items`** (GRT child; an item whose file version is a `boq_priced` file, with its version id and hash, is a row of `transmittal_items_con` instead, R9): `transmittal_id`, `record_type`, `record_id`, `document_version_id`, `revision_ref` text, `file_sha256`. Insert-only. Rows are written only while the transmittal is `draft` or in the transaction that creates an automatic one, and a trigger blocks any change after issue. Each item records exactly the version sent (AC-40). An item that is a drawing revision must be `published` or `shared` at the time of issue.

**`transmittal_recipients`**: `transmittal_id`, `participant_id`, `org_id` (NULL for an external email-only recipient), `email_hash` and an encrypted `email_enc` for external recipients (S3 treatment per ADR-0005 field encryption, kept out of logs), `kind` (`to`, `cc`), `sent_at`, `delivered_at`, `first_viewed_at`, `acknowledged_at`, `acknowledged_by`, `signature_event_id`. Participants, not organisations, are the recipients (PARTIES section 6), so a second participant of one organisation is addressed separately. Authorities are recipient-only participants that never log in, so they receive external links. The receipt columns are server timestamps, write-once.

**`distribution_lists`** (class PRV, owner is the creating organisation) and **`distribution_list_members`**: `participant_id` or an external contact, `doc_types` text[], `disciplines` uuid[] (A3), `purpose_default`. The `issue_for_construction` trigger reads the lists to find its recipient organisations. For an ad hoc send beyond the automatic transmittals, the document controller can build a transmittal from a list in one action (`POST .../transmittals:from-list`, `origin = 'from_list'`). The list itself is not content shared with other organisations.

**`external_links`**: `transmittal_id`, `recipient_id`, `token_hash` (SHA-256, unique index), `expires_at` (default 14 days, hard maximum 90, spec §5.5), `passcode_hash` NULL, `otp_required`, `max_downloads` NULL, `download_count`, `failed_attempts`, `locked_at`, `revoked_at`, `revoked_by`. The platform `portal_link` service owns token generation, rate limiting and the access log (spec 01 §3.6, R-24 style). This module owns the transmittal-specific policy: only the files of that transmittal, sensitivity at or below the external level (R-36), malware-scanned files only, per-recipient watermark on PDFs when configured.

### 2.9 Pins

**`drawing_pins`** (class WSH): `ref` (`PIN-<project>-<seq>`), `drawing_id` (stable across revisions), `created_on_revision_id`, `page_no`, `x`, `y` (numeric, CHECK 0 to 1, R-32), `linked_record_type`, `linked_record_id` (RFI, NCR, snag, observation, photo), `owner_user_id`, `label`, `status` (`placed`, `carried`, `needs_review`, `resolved`, section 3.7). `UNIQUE (tenant_id, project_id, ref)`.

**`drawing_pin_placements`**: `pin_id`, `revision_id`, `status`, `reason` (`same_sheet`, `size_changed`, `manual`), `placed_at`. One row per pin per revision it appears on. `UNIQUE (tenant_id, pin_id, revision_id)`. Carry-forward (R-33) runs **inside the publish transaction**, not by consuming E-09, because pins belong to this module and one transaction is cheaper to make correct. For each open pin of the drawing it inserts a placement for the new revision: `carried` when the sheet width and height match within 0.5% on page `page_no`, otherwise `needs_review`, and publishes a work item for the pin owner (E-03).

### 2.10 Permits and NOCs, authority catalogue

Included for R1 completeness at a compact level. Statutory authority data comes from the rule pack (ADR-0006, E-06), so this module stores no statutory parameter.

| Table | Class | Columns (beyond the envelope) |
| --- | --- | --- |
| `authorities` | TEN | Tenant-private authorities only (master developers): `key`, `name_en`, `name_ar`, `parent_authority_key`, `emirate`, `authority_type`, `portal_name`, `portal_url`. Statutory authorities are read from the rule pack by key and are never copied. A permit stores `authority_key` (text) and `rule_pack_version` |
| `permit_templates` | TEN | `name`, `emirate`, `project_type`, `template_version`, `gates` jsonb, `prerequisites` jsonb, `document_checklist` jsonb, `frozen_at` (R-8). A project copies a template into `permit_gates` |
| `permits` | WSH | `ref` (`PRM-<project>-<seq>`), `authority_key`, `service_key`, `gate_id`, `responsible_org_id` (the contractor PRO's organisation, `owner_org_id`), `location_node_id`, `owner_user_id` (the owner of the permit), `status`, `current_cycle`, `issue_date`, `expiry_date`, `no_expiry_reason`, `authority_reference`, `renews_permit_id` NULL, `work_start_hold` boolean, `issuing_participant_id` (an `authority` participant, record-only), `workflow_instance_id` (owner sign-off), `rule_pack_version`. Composite self-FK for `renews_permit_id` |
| `permit_gates` | WSH | `permit_group_id`, `gate_key`, `gate_order`, `status`, `work_start_hold`, `prerequisite_gate_ids` uuid[] replaced by child `permit_gate_prerequisites` |
| `permit_submissions` | WSH | `permit_id`, `cycle_no`, `submitted_on`, `portal`, `authority_submission_reference`, `submitted_by`, `outcome` (`pending`, `acknowledged`, `comments`, `approved`, `rejected`), `outcome_on`, `authority_comments`, `resubmission_due_on`. `UNIQUE (tenant_id, permit_id, cycle_no)`, consecutive by construction (R-2). Never deleted |
| `permit_fees` | PRV (owner is the paying organisation) | `permit_id`, `amount_minor` bigint CHECK > 0, `currency` char(3), `receipt_no`, `paid_on`, `paid_by_org_id`, `reimbursable`. `UNIQUE (tenant_id, authority_key, receipt_no)`. Read needs `noc:view_fee` (S2). This is the one table here with money columns, so the money-column fitness rule is checked against its class: it is PRV and carries the allow-list reason |
| `permit_alert_rules` | WSH | `permit_id` NULL or `template_id`, `offsets_days` int[], `recipients` jsonb, `escalate_last_to_participant_id` |
| `permit_alerts_sent` | WSH | `permit_id`, `offset_days`, `sent_at`. `UNIQUE (tenant_id, permit_id, offset_days)`, so a re-run never sends twice (AC-6) |

Only a participant of type `authority` is the issuing party, and it is record-only (L-040): nobody from it logs in, and the contractor uploads and maintains its permits, NOCs and certificates (PARTIES section 4).

### 2.11 BIM links

**`bim_links`** (class WSH): `model_name`, `discipline_id`, `format` (`ifc`, `revit`, `navisworks`), `url` text (validated `https:` scheme only, host allow-list per tenant setting) or `document_version_id`, `model_version`, `federated` boolean. `bim_link:*` does not exist in the catalogue (CR-5).

### 2.12 Table registry (one class each)

| Table | Class | Owner of rows |
| --- | --- | --- |
| `review_code_labels`, `review_routing_rules`, `submittal_kind_settings`, `review_chain_settings`, `precheck_settings`, `permit_templates`, `authorities` | TEN | Project or tenant admin |
| `spec_sections`, `drawings`, `drawing_pins`, `drawing_pin_placements`, `permits`, `permit_gates`, `permit_gate_prerequisites`, `baseline_sets`, `baseline_set_items`, `authority_requirements`, `authority_documents`, `permit_submissions`, `permit_alert_rules`, `permit_alerts_sent`, `bim_links` | WSH | Originator organisation |
| `drawing_revisions`, `submittals`, `submittal_revisions`, `submittal_review_steps`, `rfis`, `rfi_responses`, `correspondence_items`, `correspondence_recipients`, `correspondence_receipts`, `transmittals`, `transmittal_recipients`, `external_links` | GRT | Originating organisation |
| `distribution_lists`, `distribution_list_members`, `ai_hints`, `permit_fees`, `submittal_revision_notes` | PRV | Creating or paying organisation |
| `review_comments`, `markup_layers`, `markup_annotations`, `review_actions`, `review_action_closures`, `submittal_file_classifications`, `submittal_stamp_events`, `submittal_stamp_consumptions`, `submittal_precheck_results`, `submittal_baseline_links`, `transmittal_items` | GRT (pure) | Originating organisation |
| `review_comments_con`, `markup_layers_con`, `markup_annotations_con`, `review_actions_con`, `review_action_closures_con`, `submittal_file_classifications_con`, `submittal_stamp_events_con`, `baseline_set_items_con`, `submittal_baseline_links_con`, `transmittal_items_con` | CON (pure, `contract_id NOT NULL`, CON policy AND the parent's grant policy) | Contract parties |
| Views `*_all` over each base and `_con` pair | `security_invoker` views (no class of their own) | n/a |
| Price-bearing attachment links and renditions (ADR-0007 `attachment_link_con`) | CON | Contract parties |

### 2.13 Baseline sets, routing and authority documents (L-045)

#### 2.13.1 Baseline sets

The consultant's tender drawings, specifications and BOQs become the contract set. The drawings the authorities stamped at the start of the project are the approved baseline. The module models named, frozen reference sets per discipline.

**`baseline_sets`** (class WSH): `kind` (`tender`, `authority_approved`, `issued_for_construction`), `discipline_id`, `name`, `status` (`draft`, `frozen`), `frozen_at`, `frozen_by`, `supersedes_set_id` NULL, and, for `authority_approved` only, `authority_key`, `approval_reference`, `stamp_date`, `rule_pack_version`. `CHECK (kind <> 'authority_approved' OR (authority_key IS NOT NULL AND approval_reference IS NOT NULL AND stamp_date IS NOT NULL))`: the authority, the approval reference and the stamp date are mandatory metadata on the authority-approved set. `UNIQUE (tenant_id, project_id, kind, discipline_id, name)`. A partial unique index allows at most one frozen, not superseded set per `(kind, discipline_id)` for `tender` and `issued_for_construction`, while `authority_approved` may hold several (one per authority approval).

**`baseline_set_items`** (class WSH, pure): `set_id`, `item_kind` (`drawing`, `specification`, `boq`), `drawing_revision_id` or `document_version_id` (exactly one, CHECK), `sheet_ref` text (sheet number or spec clause), `file_sha256`. A tender BOQ with prices is a row of `baseline_set_items_con` (same columns plus `contract_id NOT NULL`, CON policy), and the base table carries the quantities-only file for everyone else (R9). Insert-only while the set is `draft`. A trigger blocks every INSERT, UPDATE and DELETE on items (both tables) once the set is `frozen`, and blocks UPDATE of a frozen set except `status` and `superseded` marking. A change is a new set that `supersedes_set_id` the old one. Freezing needs `drawing:manage_register` (CR-6), is audited, records the item hashes, and publishes no event beyond the audit entry.

Authority-approved drawings are authority documents whose files come from the permit or the authority document record (section 2.13.4). A set item for a stamped drawing references the stamped document version and carries the authority reference of the set.

#### 2.13.2 Review against the baseline

When a contractor submits a shop drawing, its own or a subcontractor's, the consultant compares it with the approved baseline. The same applies to specifications and material submittals.

**`submittal_baseline_links`** (GRT child of `submittal`; a link to a priced tender BOQ item lives in `submittal_baseline_links_con`, which references `baseline_set_items_con`): `submittal_revision_id`, `baseline_set_item_id`, `relation` (`develops`, `supersedes`, `references`), `note`. Composite FK to `baseline_set_items`. A revision of kind `shop_drawing`, `drawing` or `specification` needs at least one link with `relation = 'develops'` at submit when the project setting `baseline_link_required` is true (the default for those kinds), else `422 BASELINE_LINK_REQUIRED`. A `mas` links to the specification clause it answers (`spec_section` plus a baseline item of kind `specification`). Only frozen sets can be linked.

**Side by side with revision compare.** `GET .../submittals/{submittalId}/revisions/{revisionNo}/baseline-compare?baselineItemId=...` returns the two document versions (the submitted file and the baseline file) and, when requested, a compare rendition. The compare rendition is an ADR-0017 document job with `commercialScope`, keyed by `(documentVersionA, documentVersionB)`, never modifying either file. The review screen opens the baseline sheets in a second pane next to the submission, and compares the previous revision of the submission the same way. A baseline item that the reviewer's organisation cannot read (a CON file) is not listed, as in section 2.5.6.

**Outcomes and notes.** Outcomes stay approve, approve with comments and reject, plus the project's review codes (section 2.4.5). Comments, markups, codes and stamps stay on the revision they were made on and are immutable after sealing, so every revision keeps its full review history. Party-internal revision notes are a PRV satellite row, `submittal_revision_notes` (`submittal_revision_id`, `author_user_id`, `body`, `lang`), owned by the writing organisation, and never visible to the others.

**Deviations (item 6).** A reviewer can flag a comment as a specification deviation (`review_comments.is_deviation`, with `spec_section_ref` and optional `baseline_set_item_id`, both text or ids only). When the step is sealed, the handler calls the port `DeviationRegister.raise(tx, {submittalId, revisionNo, specSectionRef, baselineItemIds, raisedByOrgId, severity})`. A new variations and deviations design owns the register. This module builds no register and stores only `deviation_ref` (an opaque id returned by the port) on the comment. A deviation on a contract-scoped comment raises the port call without ids of CON rows and without text (R7), with a `has_cost` flag at most.

#### 2.13.3 Routing from discipline and contract structure

Projects can have two consultants and two contractors. MEP submissions go to the MEP consultant, and civil and architectural ones to the main consultant. The MEP contractor's chain runs MEP contractor (entering for its subcontractor), then MEP consultant. Routing comes from the discipline and the contract structure and **never from hard-coded parties**.

**Resolution function** `resolveReviewRoute(projectId, disciplineId, submittingParticipantId)` returns the ordered participants of the chain, evaluated at submit and stored in `facts` and in `submittal_review_steps`:

1. **Contractor side.** Start from the submitting participant and walk up its appointment chain (`appointed_by_participant_id`, PARTIES §2) to the nearest participant of class `contractor` whose discipline scope covers the discipline. Every participant between is a step only if the chain setting asks for it (default: the contractor step only). A document naming a subcontractor of the MEP contractor is therefore checked by the MEP contractor, and one naming a subcontractor of the main contractor by the main contractor.
2. **Consultant side.** The consultant participant with discipline scope covering the discipline and the matching appointment: the design sub-consultant (`specialism = mep`) or supervision consultant appointed for the discipline, otherwise the lead consultant. The scope is `participant_discipline_scopes` (spec 01 participant discipline lists, A3), and an explicit override is a **`review_routing_rules`** row (class TEN, project scoped: `discipline_id`, `contractor_participant_id` NULL, `consultant_participant_id`, `priority`, `active`) set by the project admin with `drawing:manage_register` (CR-6).
3. **Optional steps** (PMC, client) follow the chain settings (section 2.4.6) and resolve to the participants of those types.
4. **Failure.** No consultant participant found is `422 ROUTE_UNRESOLVED`. Two equally specific candidates without an override is `422 ROUTE_AMBIGUOUS`. Both name the discipline and never silently fall back to another party.

**As built until discipline scopes exist (M02-4a).** The lead consultant is the reviewing consultant for every discipline. The responsibility matrix is not used for routing: it is keyed by trade and zone, not by discipline. The chain starts with the submitting contractor's own check, so a contractor the owner appointed directly (an enabling contractor, for example) checks its own work and the main contractor gets no grant on it (section 2.4.6).

Named test (DC-3b): a project with two consultants and two contractors. Seed MEP and civil disciplines and a subcontractor under each contractor. Assert that an MEP submission naming a subcontractor routes MEP contractor, MEP consultant, a civil submission routes to the main contractor and main consultant, a rule override changes the route, and an unresolvable discipline returns `ROUTE_UNRESOLVED`.

#### 2.13.4 Authority approvals as documents

The consultant who obtained a design-stage approval (planning, building permit, utility NOCs, civil defence design approval) uploads it. The contractor uploads construction-stage permits and NOCs (authorities are record-only parties, L-040). Each is a mandatory, referenced document whose list depends on the emirate.

**The ADR-0006 hook.** This module reads the list of required authority documents from the rule pack and does not hold it. Rule pack key family `authority.required_documents.<emirate>` returns entries `{requirementKey, stage (design | construction), responsibleParty (consultant | contractor), authorityKind, referenceRequired: true, expiryRequired, source, verifiedOn}`. A research worker builds the per-emirate list, and **the list itself is out of this design**. The hook is the key family, the entry shape above, the `RulesService.list(keyFamily, jurisdiction, asOf)` call and cache invalidation on E-06. The module stores the `rule_pack_version` it used.

**`authority_requirements`** (class WSH): generated per project from the rule pack when the project's emirate and stage are known and refreshed on E-06 (additions only, a removed entry is marked `withdrawn`): `requirement_key`, `stage`, `responsible_party`, `authority_key`, `status` (`required`, `uploaded`, `accepted`, `not_applicable`), `not_applicable_reason`, `rule_pack_version`. **`authority_documents`** (class WSH): `requirement_id`, `authority_key`, `reference_no` text NOT NULL, `issue_date`, `expiry_date` NULL, `uploaded_by_org_id`, `uploaded_by_user_id`, `document_version_id` (the file lives in the documents module, R-40), `permit_id` NULL (a design-stage approval may stand without a permit record). `UNIQUE (tenant_id, authority_key, reference_no)`. Each is a mandatory, referenced document: an `uploaded` status needs the reference number and the file, and the responsible party must match the uploader's party (`422 UPLOADER_NOT_RESPONSIBLE_PARTY`). Marking a requirement `not_applicable` needs a reason and a user with `noc:close` (interim, CR-7).

Permissions use the existing `noc:*` strings (`noc:create` and `noc:edit` for the upload, `noc:view` to read). The lead consultant's design-stage upload relies on the narrowed `noc:create`, `noc:edit` and `noc:submit` that PARTIES lists as UNVERIFIED. These approvals are handover prerequisites (L-040): the module exposes a read, `AuthorityDocuments.readiness(projectId)`, to the handover module (spec 04) listing required, missing and expired items, and publishes the expiry through the existing permit alert mechanism (section 3.10). A missing mandatory construction-stage document for an activity can be linked as a constraint through the `ConstraintProvider` (P-04).

## 3. State machines

Roles are the default templates of spec 01 §3.4. The permission strings are exact strings from the spec 01 §3.3 catalogue. ABAC condition codes are A1 to A9 of spec 01 §3.2 (A1 project membership, A2 party and organisation, A3 discipline, A4 location, A5 record ownership, A6 workflow state and assignment, A7 sensitivity, A8 confidentiality). Every transition also needs A1 and the table class predicate. Every guard failure uses the error mapping of section 5.1. Where a transition belongs to the engine (ADR-0014), the engine checks the step's declared permission and assignee, and the module's handler sets its own state in the same transaction.

### 3.1 Concurrency rules that apply everywhere

1. **Optimistic version.** Every command carries `If-Match` with the `row_version` the client read. A mismatch is `409 STALE_VERSION` with `rowVersion` (the current value) as an extension member.
2. **Pessimistic lock where order matters.** Publish and revision creation lock the `drawings` row (`SELECT ... FOR UPDATE`). ADR-0014 D8 makes the engine call the module's registered `lockRecord(tx, recordRef)` hook as lock (1), before it locks the instance. **This module's `lockRecord` locks the `submittals` row** (`SELECT ... FOR UPDATE`), so every path, submit, resubmit, recall, classification flip and **decide**, takes the order `submittals` row, then engine instance, then timers, then work items. The action inserts made on outcome B run under that same lock inside `onStepDecided` and issue no second lock statement. There is no path that locks the instance first. Named DC-4 tests: a decide in parallel with a recall, and a decide in parallel with a flip. Neither deadlocks and one consistent state results (a repeated run of both, asserting exactly one winner and no `_con` child behind a released file). **Classification flip race:** the flip, and every comment, markup or action insert on that submittal's files, take `SELECT ... FOR UPDATE` on the `submittals` row first. They therefore serialise: a flip and a comment in parallel have exactly one winner, and no `_con` child is ever left behind a released file. Named concurrency test (DC-4): a flip and a comment in parallel, repeated, asserting exactly one wins and that a flipped file never has a `_con` child created after its tombstone. Number allocation locks only the counter row, and is the last write before commit so the lock is held briefly.
3. **Idempotency** uses the one platform store (`docs/api/conventions.md`, PR #71), not a local one. Scope is `(tenant_id, user_id, key)` with the tenant-scoped user from the session. The fingerprint is the method, the route template and the body hash, and a different fingerprint is `422 IDEMPOTENCY_KEY_REUSED`. Only 2xx responses are stored and replayed, every 4xx is evaluated again. The order is authenticate, authorise, replay lookup, then state checks. A concurrent duplicate waits on the unique index under a bounded `lock_timeout` and then gets `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After`. Creates with side effects and every transition accept the header, and engine decisions require it.
4. **Recall versus decide** is settled by the engine's instance lock (ADR-0014 D8): exactly one wins, the loser gets `409 STEP_NOT_OPEN`.
5. **One transaction per command**: business rows, grants, audit event, outbox event, work items and the engine call commit together or not at all. A failed audit write fails the command (Standards §4).

### 3.2 Drawing revision (CDE containers)

States are the `container` values. Transitions:

| From | To | Who and permission | ABAC | Guards | Notes |
| --- | --- | --- | --- | --- | --- |
| (none) | `wip` | Issuing organisation document controller: `drawing:create` | A1, A2 (own org), A3 | `reason_for_issue` present (R-16). The file's document version is `ready` (E-04). Number allocated for the drawing if new | Creates revision `seq`, code generated under the drawing lock |
| `wip` | `wip` (edit) | Author organisation: `drawing:edit` | A1, A2, A5 | Not allowed once `container <> 'wip'` | Replace file, edit metadata |
| `wip` | `shared` | Author-organisation document controller: `drawing:submit` | A1, A2, A3 | File `ready`. Recipients chosen. If `source_submittal_revision_id` is set, the resubmission gate (section 3.5) | Grants widen (section 2.3). Audit: container change |
| `shared` | `wip` | Author organisation: `drawing:submit` | A1, A2 | No open review item on this revision from another organisation, else `422 REVISION_IN_USE` | Withdraw for rework. Grants narrow |
| `shared` | `published` | Authorised issuer: `drawing:publish` | A1, A2 (issuing org), A3 | Issuer is the originator organisation. Consultant for design drawings, contractor for shop drawings and as-builts after approval (spec §5.2, question Q-3). File `ready`, scanned, and has a stamp-ready preview. For a shop drawing or as-built, `source_submittal_revision_id` must reference an A or B submittal revision whose actions are all closed (the gate, section 3.5), else `422 RESUBMISSION_ACTIONS_OPEN` | **Publish transaction** below |
| `published` | `archived` (superseded) | System, inside the publish transaction | n/a | | `archive_reason = superseded` |
| `published` | `archived` (closeout) | System on E-08 project closed | n/a | | `archive_reason = project_closed` (AC-14) |
| `published` | `archived` (withdrawn) | Issuer: `drawing:publish` with a reason | A1, A2 | Reason text required | `archive_reason = withdrawn`. QR shows Withdrawn. Not in the spec's state diagram (question Q-6) |

**Publish transaction** (R-17, AC-12). In one database transaction: lock the `drawings` row; read the current Published revision P; check the new revision N is `shared`; set P to `archived` (`superseded`, `superseded_by_revision_id = N`); set N to `published` (`supersedes_revision_id = P`, `issued_by`, `issued_at`, `published_at`, sheet size from the document metadata); update `drawings.current_published_revision_id`; run the pin carry-forward (section 2.9); widen grants to `copy` for all participant organisations; write two audit events (one per revision); write the outbox event E-09 and E-03 work items for pin owners with `needs_review` and for owners of open items on P (notified: spec §5.2 "Users with open items on the old revision are notified"). The partial unique index is the last line of defence against two concurrent publishes: the second publish waits on the drawing lock and then sees a different current Published revision.

**Until the submittals module answers the gate** a shop or as-built drawing is not published at all (`422 RESUBMISSION_ACTIONS_OPEN`): the register asks one port, `DrawingApproval`, which is closed by default. Every other type is design, registered and published only by an originator of class `consultant`; a designer appointed by a design-and-build contractor is still one (PARTIES.md, Designer appointment). A share or publish grants invited and active companies with a login; a suspended one is passed over. A company that was not given the current revision is told that one exists (`publishedRevisionWithheld`) and nothing about it.

**QR status** (`describe` for target kind `drawing_revision`, R-34 and R-35). Computed from the revision: `published` and it is the current revision means `Current`; `archived` with `archive_reason = superseded` means `Superseded by <code>` with the date; `archived` with `project_closed` means `Archived at project closeout`; `archived` with `withdrawn` means `Withdrawn`. A `wip` or `shared` revision is not a printable target and returns the uniform not-valid response. The adapter is called only after the platform resolver has authenticated the user and the policy service has allowed `qr_code:scan` and `drawing:view` for the drawing (ADR-0010 D2). A denial returns no drawing data. A scan of a superseded revision offers the current revision only if the policy service allows the user to view it.

**Port `DrawingCurrency.status(drawingRef, revision)`** (P-03): implemented as a pure read over `drawing_revisions`, authorised as the caller. Spec 04 calls it. It returns `current`, `superseded`, `withdrawn`, `archived` or `unknown` (a hidden drawing returns `unknown`, never a different answer for hidden and missing).

### 3.3 Submittal (all kinds)

The module state, the engine instance status and the revision state map as follows.

```mermaid
stateDiagram-v2
    [*] --> draft: create (submitting org)
    draft --> submitted: submit (gate cleared, stamp applied, engine start or resubmit)
    submitted --> in_review: engine opens first step (system)
    in_review --> in_review: step coded A or B, next step opens
    in_review --> returned: step coded C (revise and resubmit)
    in_review --> rejected: step coded D
    in_review --> approved: final step coded A
    in_review --> approved_with_comments: final step coded B
    in_review --> draft: recall (only while no other company was given the revision)
    in_review --> withdrawn: author withdraws
    returned --> draft: resubmit starts revision n+1
    rejected --> draft: new proposal starts revision n+1
    returned --> withdrawn: author withdraws
    rejected --> withdrawn: author withdraws
    draft --> withdrawn: author withdraws
    approved --> draft: new revision (gated)
    approved_with_comments --> draft: new revision (gated)
    draft --> approved: discard draft revision (previous was A)
    draft --> approved_with_comments: discard draft revision (previous was B)
    withdrawn --> draft: new revision of a submittal that was sent
    withdrawn --> [*]
```

`returned` and `rejected` are the engine's `awaiting_resubmission` (ADR-0014 D3). A `for_information` acknowledgement as the final step closes the instance as `noted` (ADR-0014). The `workflow.closed` event and the `onClosed` hook carry `decisive_outcome`, the last non-informational decision, and the module reads the outcome (B) from there, so the module state is `approved_with_comments`. **Closed is terminal** (ADR-0014 D3). A revision after A or B is a new instance started with `start(previousInstanceId)`, so the diagram has `approved --> draft` and `approved_with_comments --> draft` on "new revision". `resubmit` is used only after C or D, on the same instance.

A draft revision opened after A or B has no engine instance yet, so it cannot be withdrawn. The module alone discards it: no engine call, the submittal returns to the state of the previous revision, and an audit event records the discard.

| Transition | Who and permission | ABAC | Guards | Concurrency and effects |
| --- | --- | --- | --- | --- |
| create | Submitting organisation: `submittal:create` | A1, A2 (own org), A3 | Required fields of the kind are checked at submit, not at create | Draft has no `ref` (temporary id) |
| edit draft | Author: `submittal:edit` | A1, A2, A5 (`created_by = me` or the org's document controller) | Revision `state = draft`, `deleted_at IS NULL` | `If-Match` |
| **submit** (draft to submitted) | Submitting org site engineer or document controller: `submittal:submit` | A1, A2, A3, A5 | (1) required fields (R-24) else `400 VALIDATION_FAILED` naming every missing field (AC-26); (2) all files `ready` and scanned; (3) the **resubmission gate** (section 3.5) else `422 RESUBMISSION_ACTIONS_OPEN`; (4) previous revision not In review (R-28) else `422 REVISION_IN_REVIEW`; (4a) the **pre-submission rule checks** (section 2.4.7): a failed `block` check else `422 PRE_SUBMISSION_CHECK_FAILED` with the failing checks in `errors[]`, warnings in the response; (5) the stamp requirement (section 2.4.4); (5-cls) for `pricing <> 'none'`: the classification rows are inserted (rule 3 of section 2.5.6), and where there is no subcontractor every file version is confirmed or flipped by the submitting organisation, else `422 FILES_UNCLASSIFIED`; (5a) the route resolves from the discipline and the contract structure (section 2.13.3), else `422 ROUTE_UNRESOLVED` or `ROUTE_AMBIGUOUS`; (5b) baseline links where required (section 2.13.2), else `422 BASELINE_LINK_REQUIRED`; (6) every chain step resolves to an assignee after constraints, else the engine marks it `unassignable` and the response succeeds with a warning member | One transaction: lock submittal row; allocate `ref` if first submit; apply stamps; set revision `submitted`; call the engine `start` (revision 1) or `resubmit` (revision n+1) with `facts`; the engine opens step 1 and its state hook calls the module handler, which sets `in_review`, writes grants for step 1's organisation, writes steps to `submittal_review_steps`, publishes work items (E-03 by the engine) and issues the automatic `submit` transmittal to step 1's organisation (section 2.8); audit `submittal.submitted`; outbox event |
| review (code A, B, C, D) | Assigned reviewer or delegate: the permission is outcome scoped in the template (ADR-0014 ER-4): `submittal:approve` for A and B, `submittal:reject` for C and D, and the step's default `submittal:review` for comments. At `contractor_review` the default and every outcome are `submittal:check`. The decision endpoint asks the policy service for the permission of the chosen outcome (section 4.2) | A1, A2, A3 (discipline match), A6 (step open, assigned or delegate), A4 | Code C or D needs at least one comment (R-25). A step with `stamp_on_decision` needs the matching review stamp, else `422 REVIEW_STAMP_REQUIRED` or `REVIEW_STAMP_CODE_MISMATCH` (section 2.4.4a). Layers belong to the step | `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` (engine, project scoped, ER-8). The handler seals the step's layers and comments, consumes the review stamp, creates `review_actions` for each comment with `requires_action`, publishes E-10 `submittal.reviewed.v1` with `final` set when no later step remains |
| acknowledge comments (B) | Submitting org site engineer or document controller | A1, A2 | Step `acknowledge_comments` is open | Engine `for_information` step (ADR-0014 ER-1). SLA 3 working days, breach notifies the submitting org's PM (spec §5.3) |
| close action | Submitting org handler: `submittal:edit` (interim, CR-11) | A1, A2, A5 (assigned user or organisation) | `justification` present (section 2.4.3) else `422 VALIDATION_FAILED`. Action `open` | Single UPDATE guarded by `state = 'open'` and `If-Match` |
| resubmit | As submit | | Gate | See submit. New revision row created first as `draft` |
| discard draft revision | Author or the org's document controller: `submittal:edit` | A1, A2, A5 | Draft revision opened after an approval, never submitted | Module only, no engine call. The draft revision is soft-deleted, the submittal returns to `approved` or `approved_with_comments`, audit `submittal.revision_discarded` |
| recall | Whoever sent it: `submittal:submit` (the engine rule R-35) | A1, A2, A5 | No other company holds a grant on the revision, so in the default chain only the contractor's own check is open. Read from the grants, not from the chain. Otherwise `422 RECALL_NOT_ALLOWED`: withdraw it and send a new revision | Engine recall under the instance lock. The same revision is a draft again and keeps its number. The next submit starts a new instance that follows the closed one |
| withdraw | `submittal:close` | A1, A2, A5 | Never once approved | The chain is closed (by the module when a review is under way or the caller did not send it). Every company that was given the record reads it as withdrawn, also one that holds only an older revision; none learns of a revision it was not given. A submittal that was sent may be followed by a new revision |
| approved on final step | Engine hook | | Result of last required step | Sets `approved` (A) or `approved_with_comments` (B). Publishes E-11 `submittal.approved.v1`. For kinds `drawing` and `shop_drawing` it creates or links the register entry (section 4.4) |

Code semantics (spec §5.3): A, work and ordering may proceed. B, same, and comments must be incorporated, acknowledged and answered by actions (a project option "resubmit for record" requires a revision after B, and the gate applies to any revision). C and D flag the linked activity and procurement line through E-10 consumers (R-26). Where a step is a parallel group (HSE review for MS and RAMS), the **engine** computes the group result from the template's `group_outcome` ranking (rejected, revise and resubmit, approved with comments, approved, ADR-0014 ER-7, spec §5.3, AC-33). The module's hooks receive every member's decision read-only and never report a result back.

**Papers of a parallel group.** The review sheets, and the consultant’s stamp, are made once both answers are in, each with the worse of the two codes, whether that code approves or sends back. Nothing is printed before: a paper never changes, and the first answer may not be the code of the review. Where a reviewer’s own answer differs from the code printed, their sheet says so and carries no signature.

### 3.4 Reviewer assignment

Step assignees are resolved by the engine from `assignee_rule` (ADR-0014 D2): `role_in_participant` for the main contractor (document controller), the consultant (resident engineer or discipline reviewer), PMC and client; a `rule` with a discipline filter `discipline = facts.discipline` for the consultant reviewer (A3). The resolved set is every project member of that participant type with the step's permission and a matching discipline list. The first valid decision wins (ADR-0014 D2). A project can name a specific user for a step in the chain settings.

### 3.5 The resubmission gate (L-041)

**Rule.** A revision n+1 of a submittal cannot be submitted until every action created in the last round (revision n) is `closed` with a written justification. The check runs at submit and resubmit, inside the submit transaction after the submittal row is locked, so a concurrent closer cannot let an action slip past: closing an action takes the submittal row lock first (the same lock order as section 3.1), so a close and a submit serialise and the submit always sees the committed result.

```sql
SELECT a.id, a.review_comment_id, a.due_at, a.assigned_org_id
FROM review_actions_all a
WHERE a.tenant_id = $1 AND a.project_id = $2
  AND a.submittal_id = $3                 -- every round of this submittal
  AND a.submittal_revision_id <> $4       -- other than the revision being submitted
  AND a.state = 'open'
ORDER BY a.due_at, a.id
LIMIT 51;
```

Every earlier round is checked, not only the last: a reviewer's rejection of a closure in round n+1 can reopen a round-n action (section 2.4.3), and the gate must still block.

A non-empty result blocks the submit. The query runs under the caller's grants. The actions are assigned to the submitting organisation, which is the caller's organisation, so the caller sees every one and a `SECURITY DEFINER` count is not needed.

**Error response** (a business-rule 422, to be registered with the API-conventions session, see question Q-2):

```json
{
  "type": "urn:problem:resubmission-actions-open",
  "title": "Open review actions block resubmission",
  "status": 422,
  "code": "RESUBMISSION_ACTIONS_OPEN",
  "detail": "3 review actions from revision 2 are still open. Close each with a written justification before submitting revision 3.",
  "requestId": "…",
  "submittalId": "…",
  "fromRevision": 2,
  "openActionCount": 3,
  "openActions": [
    { "actionId": "…", "commentId": "…", "dueAt": "2026-12-20T…Z", "assignedOrgId": "…" }
  ]
}
```

`openActions` is capped at 50 entries (the 51st row only sets a `truncated: true` member), contains ids and dates only (no comment text, no personal data), and `code` is a stable machine value. The proposed catalogue entry is `RESUBMISSION_ACTIONS_OPEN` with HTTP 422, family "business rule", and the extension members above. The family rule is one stable top-level 422 code per business rule (like `MANDATORY_CLASS_LOCKED`), never a generic `BUSINESS_RULE_VIOLATION` with a `rule` member.

**Scope of the gate.** B creates its actions and approves the item. A revision n+1 may follow A, B, C or D, and its submission is **always** gated. The gate is one domain function, `assertNoOpenActions(tx, submittalId)`, called from:

1. `POST /submittals/{id}:submit` (every revision);
2. every CDE share and publish transition (section 3.2) on a drawing revision linked to a submittal (`drawing_revisions.source_submittal_revision_id`). A shop-drawing or as-built revision must reference an A or B submittal revision whose actions are all closed, otherwise `422 RESUBMISSION_ACTIONS_OPEN`. This closes the bypass through `POST /drawings/{id}/revisions` followed by a contractor publish.

**Defence in depth:** a database trigger refuses `submittal_revisions.state` moving to `submitted` while any `review_action` of an earlier round of that submittal is open:

```sql
CREATE FUNCTION submittal_revision_gate() RETURNS trigger AS $$
BEGIN
  IF NEW.state = 'submitted'
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'submitted')
     AND EXISTS (
       SELECT 1 FROM review_actions_all a
        WHERE a.tenant_id = NEW.tenant_id AND a.project_id = NEW.project_id
          AND a.submittal_id = NEW.submittal_id
          AND a.submittal_revision_id <> NEW.id
          AND a.state = 'open') THEN
    RAISE EXCEPTION 'RESUBMISSION_ACTIONS_OPEN' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER submittal_revision_gate_trg
  BEFORE INSERT OR UPDATE OF state ON submittal_revisions
  FOR EACH ROW EXECUTE FUNCTION submittal_revision_gate();
```

`OLD` is undefined on `INSERT`, so the function tests `TG_OP` first. Without the `INSERT` branch an insert with `state = 'submitted'` would bypass the gate.

(`review_actions` and `review_actions_con` carry `submittal_id` for this, and the gate reads the `review_actions_all` view. The application maps the exception to the 422 above. The trigger and the domain query run under the caller's RLS, so a row hidden from the caller would make the `EXISTS` pass silently. The invariant that prevents it: an action is always assigned to the submitting organisation, and a contract-scoped action only exists when the submitting organisation is a party to that contract (a trigger refuses any other assignment). A named test proves it: for every action of a submittal, the submitter's gate query returns it, including contract-scoped actions and reopened ones.)

An action open at the time an item is closed stays in My Work, escalates on its due date (section 4.6) and is listed on the submittal register. Named tests: (1) the B path: B creates actions, a revision after B is blocked, then allowed after closure; (2) the drawings-endpoint bypass: share and publish of a linked shop-drawing revision are refused with open actions; (3) the trigger with the domain check removed (mutation test): the trigger alone still refuses the state change; (4) the insert bypass: an `INSERT` into `submittal_revisions` with `state = 'submitted'` and an open earlier-round action is refused; (5) a round-n action reopened by a round-n+1 rejection still blocks the next submit; (6) the submitter's actions are always visible to the check.

**Which codes create actions.** B always (L-041). C also, because a C comment is a change the next round must address (design decision, question Q-4). D creates none: a new proposal starts afresh, and the comments stay in the trail.

**Next round.** The reviewer of round n+1 gets `GET .../revisions/{n+1}/comment-trail`: for each previous-round comment, its text and anchor, the action's justification, the change reference and the layers of earlier rounds. For each action the reviewer can set `verification = verified` or `rejected`. A rejection reopens the action and creates a carry-forward comment with `carried_from_action_id`, and the gate then blocks the next submit until the action is closed again.

### 3.6 RFI

```mermaid
stateDiagram-v2
    [*] --> draft: create
    draft --> open: issue (raiser)
    open --> answered: answer (addressee)
    open --> clarification_requested: return for clarification (clock paused)
    clarification_requested --> open: raiser replies (clock resumes)
    answered --> closed: raiser accepts
    answered --> closed: deemed accepted after 5 working days (system)
    answered --> open: raiser rejects, new cycle
    overdue --> clarification_requested: return for clarification (clock paused)
    open --> overdue: SLA breach (system)
    overdue --> answered: answer late
    open --> voided: raiser withdraws with reason
    clarification_requested --> voided: withdraw
    overdue --> voided: withdraw
```

**Engine flow.** One instance of `02.rfi` has two serial steps: `answer` (the addressee) then `accept` (the raiser). The `accept` step has `allow_deemed`: it is due after 4 working days and deemed accepted 1 working day later, 5 working days in all. A rejection is followed by `resubmit` in the same transaction, which opens cycle n+1 at `answer`. A closed instance is never reopened. The `clarification` and `reply` rows need the engine's clarification support (ER-2), which the first engine slice does not include.

| Transition | Who and permission | ABAC | Guards | Effects |
| --- | --- | --- | --- | --- |
| create, edit draft | Contractor site engineer: `rfi:create`, `rfi:edit` | A1, A2, A3, A4, A5 | Draft only | |
| issue | Raiser: `rfi:submit` | A1, A2, A3 | Subject, question, discipline, addressee, due date (R-29). Critical path needs the blocked activity or description and the blocked-from date (R-30). Due date derives from SLA and may be shortened, not extended | Number allocated. Engine `start` of `02.rfi`. Grants: addressee. E-03 item for the addressee |
| answer | Addressee reviewer: `rfi:respond` | A1, A2 (addressed org), A3, A6 | Step `answer` open. Answer text present | Engine decision `approved` (answer recorded), which opens `accept`. Sets cost and time flags. Publishes E-12 `rfi.answered.v1` |
| clarification | Addressee reviewer: `rfi:respond` | as above | Once per cycle (`clarification_used = false`) | Engine outcome `request_clarification` (not a decision): the step stays open, the ball moves to the raiser, `pause_on` pauses the clock with the remaining time stored. State `clarification_requested` |
| reply | Raiser: `rfi:edit` | A1, A2, A5 | State `clarification_requested` | Module call `reply`: the same step resumes in the same cycle with the stored remaining time, no new cycle |
| accept | Raiser: `rfi:close` | A1, A2, A6 | Step `accept` open (state `answered`) | Engine decision `approved`. The instance closes. Handler sets `closed` |
| reject | Raiser: `rfi:reopen` | A1, A2, A6 | Step `accept` open (state `answered`). Reason required | Engine decision `rejected`, then `resubmit`: cycle n+1 at `answer` with a new SLA (AC-37). State `open` |
| auto-close | System (engine deemed outcome, ADR-0014 D5) | | Step `accept` has `allow_deemed`. 5 working days elapsed | `deemed_accepted` by actor `system`. Handler sets `closed` with `closed_by = system`. Notify raiser and answerer (AC-47) |
| overdue | System on E-02 `workflow.sla_breached` for the `answer` step | | State `open` | Sets `overdue`, publishes E-13 `rfi.overdue.v1`. Escalation per the template (consultant PM and developer representative, plus the contractor PM when critical). A breach of the `accept` step only reminds |
| void | Raiser: `rfi:close` | A1, A2 | State `open`, `overdue` or `clarification_requested`. Reason required | System withdrawal of the instance (`voided`), also after a rejection. The number is kept |

### 3.7 Correspondence and acknowledgement

States: `draft`, `issued`, `delivered`, `acknowledged`, `unacknowledged`, `responded`, `closed`, `void` (spec §5.5).

| Transition | Who and permission | Guards and effects |
| --- | --- | --- |
| create, edit | Author: `correspondence:create`, `correspondence:edit` (A1, A2, A5) | Draft only. An instruction (EI, AI) is created by the consultant, or by the developer when the project setting allows it (Q-5) |
| issue | Author organisation: `correspondence:send` | Recipients present, number allocated, grants written, engine `start` of the acknowledgement template, `delivered_at` stamped by the server on first delivery. Instruction issue publishes E-14 `instruction.issued.v1`. A letter with `contractual_notice` keeps the flag and clause only (E-15 is R2) |
| acknowledge | Recipient: `correspondence:acknowledge` | Engine `for_information` step with a due time (default 2 working days, spec §5.5). Needs a signature (U-14 basic). `acknowledged_at` is written once |
| unacknowledged | System on E-02 | Notify the author and the author's PM |
| respond | Recipient: `correspondence:create` | A reply letter sets `reply_to_id` and moves the original to `responded` |
| close | Author: `correspondence:edit` | |
| void | Author organisation: `correspondence:send` with a reason | Number kept |

A site memo is not a contractual notice. The action "convert to letter or instruction" creates a new item with `converted_from_id` and leaves the memo as it was.

### 3.8 Transmittal

States: `draft`, `issued`, `void`. After issue, items and recipients are immutable (R-37, AC-40). A correction is a new transmittal with `corrects_transmittal_id`. An automatic transmittal (section 2.8) has no `draft`: it is created `issued` by the system in the transaction of the hand-off, and cannot be edited or voided.

| Transition | Who and permission | Guards and effects |
| --- | --- | --- |
| automatic issue | System, inside the hand-off transaction. The acting user is the one whose submit, decision or publish caused it, so the audit entry names that user and the trigger | The user's own permission for the hand-off covers it (`submittal:submit`, the step's permission, or `drawing:publish`). No `transmittal:send` is needed. `Transmittals.issueAutomatic` is idempotent on `auto_key`. Allocates `ref`, writes items, recipients, receipts and the audit entry `transmittal.issued_automatic`, and publishes EV-2 with `origin` and `trigger`. A failure rolls back the hand-off, except for an organisation skipped under `issue_for_construction` (section 2.8). Writes the sender's `originator` and the recipient's `addressee` grant |
| create, edit | `transmittal:create`, `transmittal:edit` (A1, A2) | Draft only. Items are selected from records the caller can view. A hidden item is `422 REFERENCE_INVALID` |
| issue | `transmittal:send` | At least one item and one recipient. External needs an expiry date and a recipient email (R-36). Every item must be viewable by every recipient (`TRANSMITTAL_RECIPIENT_NOT_ENTITLED`), and for external links its sensitivity must be at or below the external level (`SENSITIVITY_EXTERNAL_BLOCKED`, AC-43). One transaction: allocate `ref`, freeze items and recipient set, write grants (`addressee` on the transmittal for recipient organisations, `copy` on included records where that is the intended release), engine `start` of the transmittal acknowledgement, create external links, audit, outbox. Issuing a transmittal is the only way to formally issue a controlled document to another organisation (spec §5.5) |
| receipt | Server | `sent_at`, `delivered_at`, `first_viewed_at` are server timestamps, write-once |
| acknowledge | Recipient: `transmittal:acknowledge` | Signature, write-once timestamp |
| void | `transmittal:void` | Manual and from-list only (`422 TRANSMITTAL_AUTOMATIC_IMMUTABLE` for an automatic one). Reason. Revokes the external links. The number stays |
| revoke link | `portal_link:revoke` | Sender or project admin. A revoked or expired link shows a neutral page (AC-42) |

### 3.9 Pin

`placed`, `carried`, `needs_review`, `resolved` (spec §5.6). `placed` is set by `drawing_pin:create`. `carried` and `needs_review` are set by the publish transaction. `needs_review` becomes `carried` when the pin owner confirms with `drawing_pin:edit` (A1, A2, A4). `resolved` is set when the linked record closes (a handler on the linked module's closure event). Resolved pins stay as history and are hidden by default on current views.

### 3.10 Permit and NOC

The lifecycle is the spec §5.1 diagram, unchanged. The permission strings are `noc:create`, `noc:edit`, `noc:submit`, `noc:record_decision`, `noc:approve`, `noc:close`, `noc:view`, `noc:view_fee`. The owner sign-off gate is an engine step with `noc:approve` (R-13a). Recording the authority outcome is `noc:record_decision` by the contractor PRO, never an engine step (AC-11). Expiry is system driven: a BullMQ repeatable job (daily, product default) reads `permits` with `status` in `active`, `expiring` and `expiry_date` and moves them, inserting into `permit_alerts_sent` with `ON CONFLICT DO NOTHING` first and sending only when the insert wins (exactly one alert per offset even if the job runs twice, AC-6). Status changes publish E-16 and update linked records' hold flags (R-10, R-11). Gate prerequisites are checked in the transition (R-3). All permit guards use the problem codes `PERMIT_CYCLE_OPEN` (AC-4), `PERMIT_OWNER_SIGNOFF_PENDING` (AC-10) and a validation failure naming the missing certificate (AC-5).The per-transition roles, SLAs and notifications stay in spec §5.1, and slices DC-11 and DC-12 implement them.

## 4. Workflow: how reviews and approvals use ADR-0014

### 4.1 Registered record types

Registration at boot (`registerRecordType`, ADR-0014 D1). A template that references a permission outside the catalogue fails startup.

| Record type | Template key | Source | Notes |
| --- | --- | --- | --- |
| `submittal` (kinds `mas`, `shop_drawing`, `drawing`, `specification`, `boq`) | `02.submittal_review` | INTEGRATION_MAP §2.1 | Serial chain, cycles, SLA, optional steps |
| `submittal` (kinds `method_statement`, `rams`) | `02.submittal_review_hse` | §2.1 | Consultant and HSE review in a parallel group, join `all`, worst code wins |
| `rfi` | `02.rfi` | §2.1 | Two steps, `answer` then `accept`. Clarification pause, deemed accept |
| `permit` (owner sign-off) | `02.permit_signoff` | §2.1 | One step, `noc:approve` |
| `correspondence` (letter, instruction, site memo) | `02.acknowledgement` | §2.1 | `for_information`, `correspondence:acknowledge` |
| `transmittal` | `02.transmittal_acknowledgement` (new key, ER-3) | | `for_information`, `transmittal:acknowledge`. A separate key per acknowledgement kind, because a step's default permission is declared per template and outcome-scoped permissions exist only inside a template (ADR-0014 ER-3, ER-4) |

### 4.2 The submittal template (default seed)

One step list, with optional steps controlled by `when` conditions over `facts` (the closed condition set of ADR-0014 D2). `facts` are ids and flags only: `kind`, `discipline_id`, `submitting_org_id`, `contractor_org_id`, `has_subcontractor`, `chain.pmc`, `chain.client`, `release`, `priced` (boolean, never the price). The seed (ADR-0014 D2 field names):

| Step key | Assignee rule | Permission | Outcomes | `when` | SLA (default) |
| --- | --- | --- | --- | --- | --- |
| `contractor_review` | role document controller or project manager in the contractor organisation | `submittal:check` (forward: A, B; return to submitting org: C, D) | A, B, C, D | `facts.has_subcontractor = true` | 2 working days. Overdue to the contractor PM |
| `consultant_review` | rule: consultant reviewer with `discipline = facts.discipline_id` | `submittal:review` (comments, step default), `submittal:approve` (A, B), `submittal:reject` (C, D) | A, B, C, D | always | 14 calendar days (MAS, shop drawing), 7 (MS, RAMS, project setting). 80% reminder, breach to the resident engineer then the consultant PM |
| `pmc_review` | role `pmc` participant | `submittal:review` (comments, step default), `submittal:approve` (A, B), `submittal:reject` (C, D) | A, B, C, D | `facts.chain.pmc = true` | 7 calendar days |
| `hse_review` | consultant HSE adviser | `submittal:review` (comments, step default), `submittal:approve` (A, B), `submittal:reject` (C, D) | A, B, C, D | `facts.kind` is `method_statement` or `rams` | 7 calendar days (project setting). Breach to the consultant PM |
| `acknowledge_comments` | submitting organisation handler | `submittal:edit` (interim, CR-3) | `for_information` | `steps.consultant_review.outcome = approved_with_comments` (ADR-0014 ER-1, read-only decision rows) | 3 working days |
| `client_approval` | role developer representative | `submittal:approve` (A), `submittal:reject` (C, D) | A, C, D | `facts.chain.client = true` | 7 calendar days. Breach to the project director |

Outcome-scoped permissions (ADR-0014 ER-4): the step's default `permission` is `submittal:review`, and `outcomes` maps `approved` and `approved_with_comments` to `submittal:approve` and `revise_and_resubmit` and `rejected` to `submittal:reject`. `contractor_review` is the exception: its default and every outcome are `submittal:check`, so the main contractor forwards or returns and never holds or applies an approval code. The policy service checks the permission of the chosen outcome, so the spec 02 split is central policy and not a module check. Every permission named is validated against the catalogue when the template is published.

**Chain configuration.** The project admin edits `review_chain_settings` (section 2.4.6): toggle `pmc` and `client` steps, set SLA days and calendar, name a specific user, reorder optional steps. Publishing validates the chain and maps it to a project-scope workflow template version (permission `workflow_template:publish`, Engine request ER-5: a port to publish a project-scope template from module-built definitions, because modules never write engine tables). A submittal pins the version of its cycle (ADR-0014 D3): the cycle in flight finishes on its version and a resubmission opens on the then-current version.

**Parallel group for MS and RAMS.** `consultant_review` and `hse_review` form a group with join `all`. The engine computes the group result from the template's `group_outcome` ranking (rejected, revise and resubmit, approved with comments, approved). Hooks see each member's decision read-only.

### 4.3 Instance, cycle, revision and round

`revision_no` is the module's own counter and is **not** the engine cycle. Rules (ADR-0014 D3, ER-9):

- The first submit calls `start` and creates instance 1, cycle 1.
- After code **C or D** (instance `awaiting_resubmission`), the new revision calls `resubmit` on the same instance: cycle n+1 on the then-current template version.
- After code **A or B** (instance `closed`, which is terminal), the new revision calls `start(previousInstanceId)`: a new instance, cycle 1, linked to the earlier one. The engine never reopens a closed instance.
- Each `submittal_revisions` row stores its `workflow_instance_id` and `workflow_cycle`. `UNIQUE (tenant_id, submittal_id, revision_no)` keeps the revision counter unique, and `UNIQUE (tenant_id, workflow_instance_id, workflow_cycle)` keeps the pairing unique.

A completeness return by the main contractor (spec: "Returned incomplete") is code C at `contractor_review`: it returns to the submitting organisation and consumes a revision number (question Q-7).

### 4.4 Record state handler

Registered once, idempotent, runs inside the engine's transaction, and does not call the engine write API (ADR-0014 D1). The engine provides six hooks (ADR-0014 D1, ER-6), all inside the transaction, read-only context, idempotent, bounded and with no engine write calls: `onStepOpened`, `onStepDecided`, `onStepCancelled`, `onReturned`, `onClosed` and `onUnassignable`.

| Hook | What the module does |
| --- | --- |
| `onStepOpened` | Upsert `submittal_review_steps` (state `open`, due date). Grant the step's organisation `reviewer` on the submittal and revision, plus the parent drawing revision when relevant. Set `state = in_review`. After the grants, issue the automatic transmittal for the hand-off through `Transmittals.issueAutomatic`: `submit` for the first step of a cycle, `forward` for a later step of another organisation, `return` when the step belongs to the submitting organisation (section 2.8). Steps that open together for one organisation share one transmittal |
| `onStepDecided` | Update the step row (semantic, letter snapshot, decider, `acting_for`). Check and consume the forwarding stamp or the review stamp of the step (consumption row, grants for the next organisation, section 2.4.4a). Seal the reviewer's layers and comments, create `review_actions`, widen layer grants (section 2.4.2). Publish E-10 |
| `onStepCancelled` | Recall, withdraw or a skipped step: revoke the grants of the organisations whose step will not open, discard draft layers and draft comments of the cancelled step, update the step row to `cancelled` |
| `onUnassignable` | Mark the step row `unassignable`, and show the ball in court on the tenant admin of the step's organisation (a work item through `WorkItemSource`) |
| `onReturned` (C or D) | Set `state = returned` or `rejected`, set revision `closed`, revoke the grants of organisations whose step did not open, leave the submitting organisation as originator. Issue the automatic `return` transmittals (section 2.8) |
| `onClosed` (approved, approved with comments, noted, withdrawn) | Issue the automatic `return` transmittals for an approved or approved-with-comments close (section 2.8). Set final state from `decisive_outcome` (a chain that ends with an acknowledgement after a B code is `approved_with_comments`, not an information-only close). On approved: publish E-11. For kind `drawing` and `shop_drawing`: create or link a `drawings` entry and a `wip` drawing revision from the approved file in the contractor's organisation for the document controller to share and publish (the file is the unstamped source file, never a stamped rendition), or link the approved revision of an existing drawing. Close the linked pins |

### 4.5 Registered work items

The engine publishes items for its steps (exact and in-transaction, ADR-0014 D7). This module implements the `WorkItemSource` port (ADR-0015) and publishes `work_item.upserted.v1` and `work_item.closed.v1` (E-03) through it for: open `review_actions` (assignee the handler user, due date, `record_ref` the submittal), resubmission pending after C or D, pin `needs_review`, permit expiry and renewal tasks, draft transmittals past a due date. `source` is `doc_control.<type>`, `source_id` the row id, and a monotonic `source_version` is the row's `row_version`.

### 4.6 SLA, escalation, calendars

SLA arithmetic comes only from the calendar service (ADR-0014 D4): `addBusinessTime` and `businessTimeBetween`. The module stores no weekend, holiday or working-hours logic. Each template names a `calendar_ref` (the project calendar by default, the consultant office calendar for the consultant step if the project sets it). Review action due dates use `addBusinessTime(now, 3 working days)`. A module-owned overdue check is not needed for engine steps. For `review_actions`, overdue is derived at read time (`due_at < now()`), and a periodic job publishes `work_item.upserted` once when an action turns overdue and notifies the submitting organisation's PM (mandatory notification class, spec 01 §5.3).

### 4.7 Engine requests: all answered by ADR-0014 (PR #43, `ae63a00`)

| ID | Request | Answer in ADR-0014 | Effect on this design |
| --- | --- | --- | --- |
| ER-1 | `when` reads earlier outcomes. A final `for_information` closes as `noted` | **Accepted.** `when` reads `steps.<key>.outcome` and `.decided`. `workflow.closed` also carries `decisive_outcome` | Section 4.2 `acknowledge_comments`, section 4.4 `onClosed` |
| ER-2 | Resume within the same cycle | **Accepted.** Outcome `request_clarification` (not a decision) plus a module call `reply`, `max_clarifications` (default 1, `422 CLARIFICATION_LIMIT_REACHED`) | RFI clarification (section 3.6) |
| ER-3 | One key per acknowledgement kind, or a permission from `facts.step_permission` | **Accepted in part.** One key per kind. The `facts.step_permission` option was **rejected** (it cannot be validated against the catalogue at publish time) | Two templates, one for correspondence acknowledgement and one for transmittal acknowledgement (names in section 4.1) |
| ER-4 | Outcome-scoped permissions | **Accepted** | Section 4.2 |
| ER-5 | Publish a project-scope template | **Accepted:** `publishProjectTemplate(tx, ...)` | Chain settings |
| ER-6 | Handler hooks | **Accepted and extended** to six hooks | Section 4.4 |
| ER-7 | Group result | **Accepted in a changed form:** the engine computes it from `group_outcome`. Handlers receive decisions read-only | Sections 3.3 and 4.2 |
| ER-8 | Project-scoped decision endpoint | **Accepted:** `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` | Section 5.2 |
| ER-9 | New instance after a closed one | **Accepted:** `start(previousInstanceId)`. Reopening a closed instance is **rejected** (closed is terminal) | Sections 3.3 and 4.3 |

No open engine request remains. D-5 is closed.

## 5. API

### 5.1 Conventions

- Base path `/v1/projects/{projectId}`. The route contract lives in `@pm/contracts` (`routes.ts` pattern, the `Route` decorator, OpenAPI generated from the same definition). The API refuses to start if a route lacks a declared permission (spec 01 §3.3).
- **Pagination:** cursor (keyset) lists, `limit` default 50 and hard maximum 200 (Standards §9). **Filters** are explicit query parameters. **Sort** is a fixed allow-list.
- **Mutations** carry `If-Match` (the `rowVersion` the client read) and an `Idempotency-Key` header on transitions and creates (platform store, section 3.1 rule 3). Responses carry `rowVersion` and an `ETag`. No version field is in a request body. JSON names are camelCase.
- **Every project-owned route** sits under `/v1/projects/{projectId}/`, including uploads, signatures and workflow decisions. Paths below omit the prefix.
- **Errors** are RFC 9457 problem details with `code` and `requestId`. The leader rulings, applied without exception:

| Situation | Status | Code |
| --- | --- | --- |
| Path id missing or hidden (including a record the caller's organisation has no grant on) | 404 | `NOT_FOUND` |
| Body id (for example `recipientId`, `drawingId`, `documentVersionId`) missing or hidden. Same response and same timing as a missing one | 422 | `REFERENCE_INVALID` |
| Forbidden action on a visible object | 403 | `FORBIDDEN` |
| Schema or field failure | 400 | `VALIDATION_FAILED` |
| Version mismatch | 409 | `STALE_VERSION` with `rowVersion` |
| Business rule | 422 | The codes below |
| Query-string id that scopes a read (for example `targetId`) missing or hidden | 404 | `NOT_FOUND` (same as a path id) |
| Concurrent-change family (the only 409s, R3) | 409 | `STALE_VERSION`, `STEP_NOT_OPEN`, `IDEMPOTENCY_IN_PROGRESS` |
| Every other business rule, duplicates and closed states included | 422 | Its own stable top-level code (`IDEMPOTENCY_KEY_REUSED`, `SEGREGATION_OF_DUTIES` per R3 with ADR-0014 to align, and the module codes below). There is no generic `CONFLICT`, `BUSINESS_RULE_VIOLATION` or `POLICY_DENIED` |

Module codes: `RESUBMISSION_ACTIONS_OPEN`, `STAMP_NOT_CONFIGURED` (owned by the signatures design), `REVIEW_STAMP_REQUIRED`, `REVIEW_STAMP_CODE_MISMATCH` (params: `submittalId`, `revisionNo`, `stepKey`), `PRE_SUBMISSION_CHECK_FAILED` (carries `errors[]`, section 2.4.7), `SPEC_SECTION_UNKNOWN` (params: `specSection`), `TRANSMITTAL_AUTOMATIC_IMMUTABLE`, `REVISION_IN_USE`, `REVISION_IN_REVIEW`, `DRAWING_NUMBER_TAKEN`, `PERMIT_CYCLE_OPEN`, `PERMIT_OWNER_SIGNOFF_PENDING`, `DRAWING_SUPERSEDED` (AC-25, returned by spec 04 through P-03), `SENSITIVITY_EXTERNAL_BLOCKED`, `TRANSMITTAL_RECIPIENT_NOT_ENTITLED`, `PRICING_NOT_AVAILABLE` (its own code), `FILES_UNCLASSIFIED`, `CLASSIFICATION_LOCKED`, `ROUTE_UNRESOLVED`, `ROUTE_AMBIGUOUS`, `BASELINE_LINK_REQUIRED`, `BASELINE_SET_FROZEN`, `UPLOADER_NOT_RESPONSIBLE_PARTY`, `CODE_LETTER_TAKEN`, `CHAIN_INVALID`, `AI_HINT_FILE_PRICE_BEARING`. **Owned here, for the API conventions §6.3 list (all 422):** `REVIEW_STAMP_REQUIRED` (params: `submittalId`, `revisionNo`, `stepKey`), `AI_HINT_FILE_PRICE_BEARING` (params: `targetKind`, `targetId`), `SUBMITTAL_CONTRACT_REQUIRED` (params: `kind`), `FILES_UNCLASSIFIED` (params: `submittalId`, `revisionNo`, `unclassifiedCount`, never file names or ids the caller cannot see), `CLASSIFICATION_LOCKED` (params: `submittalId`, `documentVersionId`), `RESUBMISSION_ACTIONS_OPEN`, `ROUTE_UNRESOLVED`, `ROUTE_AMBIGUOUS`, `BASELINE_LINK_REQUIRED`, `BASELINE_SET_FROZEN`, `UPLOADER_NOT_RESPONSIBLE_PARTY`, `TRANSMITTAL_RECIPIENT_NOT_ENTITLED`, `PRICING_NOT_AVAILABLE`. `STAMP_NOT_CONFIGURED` is owned by the signatures design and `MONEY_IN_TEXT` by the conventions. There is no `POLICY_DENIED` and no `WORKFLOW_STEP_NOT_FOUND`: a hidden step is `404 NOT_FOUND` and a visible step the caller may not act on is `403 FORBIDDEN`. All are added to the contracts catalogue with the API-conventions session (Q-2). The `ABAC_STATE_OR_OWNER` code that spec AC-31 names is replaced by the leader's `FORBIDDEN` (a reviewer not on the step gets 404 if the submittal is hidden to them, and 403 when it is visible).

### 5.2 Endpoints

Request and response bodies are Zod schemas in `@pm/contracts`. Every response of a record includes `id`, `ref`, `state`, `rowVersion`, `owner_org_id` and links. S0 fields only appear unless the caller holds the matching permission. Lists carry per-row `actions` (the transitions the caller may perform now), computed by the policy service, so the UI never guesses.

#### Numbering and configuration

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /numbering-schemes`, `PUT /numbering-schemes/{recordType}` | `drawing:view`, `drawing:manage_register` (CR-6) | A thin facade over `NumberingService`. `If-Match` for concurrent edits (`409 STALE_VERSION`) |
| `GET`, `PUT /review-code-labels` | `drawing:view`, `drawing:manage_register` (CR-6) | Four semantics, unique letters, `CODE_LETTER_TAKEN` |
| `GET`, `PUT /review-chains/{kind}`, `POST /review-chains/{kind}:publish` | `workflow_template:view`, `workflow_template:edit`, `workflow_template:publish` | `CHAIN_INVALID` with the failing step key |

#### Drawings and revisions

| Method and path | Permission | Request, response |
| --- | --- | --- |
| `POST /drawings` | `drawing:create` | `{titleEn?, titleAr?, disciplineCode, drawingType, phase?, locationNodeId?}` returns the drawing with its number. An imported number comes with the second slice |
| `GET /drawings`, `GET /drawings/{id}` | `drawing:view` | Register, newest change that every company sees first. Filters: discipline, type, container, words of the number or a title. The detail says whether a published revision exists that the company was not given. For the originator it also names the companies with a login that were not given the current revision (`currentRevisionMissing`), and the page offers to give it to them. `add-revision` is offered only while no revision is open |
| `POST /drawings/{id}/revisions` | `drawing:create` | `{reasonForIssue, statusCode?}` returns the revision with its generated code. The file follows as an attachment of the revision |
| `POST /drawings/{id}/issue-for-construction` | `drawing:publish` | Originating consultant only, design drawings only. `If-Match` (the drawing), `Idempotency-Key`. Returns the drawing, now `ifc` (section 2.3) |
| `POST /drawings/{id}/revisions/{revId}:share`, `:withdraw-to-wip`, `:publish`, `:withdraw` | `drawing:submit`, `drawing:submit`, `drawing:publish`, `drawing:publish` | `If-Match`. Body `{recipients?, reason?}`. `:publish` runs the publish transaction |
| `POST /drawings/{id}/revisions/{revId}:issue` | `drawing:publish` | Originating company only. Body `{recipientOrgIds}`. Gives the current published revision a `copy` grant for each active company that does not hold it; one audit entry `drawing_revision.issued` |
| `GET /drawings/{id}/revisions/{revId}/file?disposition=` | `inline` (default): `drawing:view`. `attachment`: `drawing:download`, checked against the drawing's discipline and location | Short-lived signed link carrying that disposition; an inline one lives a minute at most. Opening and saving follow the same states and company rules. A browser that shows a file has it, so the right to download is a rule of work, not a lock. An archived revision answers 404 until the watermarked rendition exists, never the original. The general attachment download refuses these files. Each saved link is a line in the audit chain; an inline one is only logged |
| `GET /drawings/{id}/revisions/{revId}/print` | `drawing:download` | Controlled print rendition (R-20) |
| `GET /drawings/{id}/currency` | `drawing:view` | The `DrawingCurrency` read for the UI |

#### Review stamp and classification

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST /submittals/{submittalId}/revisions/{revisionNo}/review-stamp` | the open step's permission (`submittal:check` at `contractor_review`, else `submittal:review`). Stamp permission interim, CR-10 | Body `{stepId, outcome}`. Applies the stamp of the open step before the decision: the main contractor's forwarding stamp at `contractor_review` (section 2.4.4) or the reviewer's review-code stamp (section 2.4.4a). The step key decides the kind. `If-Match`, `Idempotency-Key`. `STAMP_NOT_CONFIGURED` (signatures design) when no active stamp. Returns the stamp event, `202` while the rendition renders |
| `POST /submittals/{submittalId}/revisions/{revisionNo}:precheck` | `submittal:edit` | Dry run of the pre-submission checks (section 2.4.7). Draft revisions only. Returns `{results[], blocking, warnings}`. Writes only its own result rows |
| `GET /submittals/{submittalId}/revisions/{revisionNo}/prechecks` | `submittal:view` | The stored results of the latest run of each kind |
| `GET /precheck-settings`, `PUT /precheck-settings/{checkKey}` | `submittal:view`, `drawing:manage_register` (CR-14) | Per-project check settings. `PUT` takes `{enabled, severity, kinds, params}` and `If-Match` |
| `GET /spec-sections`, `GET /spec-sections/{id}/submittals` | `submittal:view` | The specification-section register (section 2.5.1b) |
| `POST /spec-sections`, `PATCH /spec-sections/{id}`, `POST /spec-sections:import` | `drawing:manage_register` (CR-14) | Maintain the section index. `:import` takes a CSV and upserts by `section_no` |
| `GET /submittals/{submittalId}/revisions/{revisionNo}/classifications` | `submittal:view` | Current classification per file version, from `submittal_file_classifications_all` (a non-party sees only the base rows) |
| `POST /submittals/{submittalId}/revisions/{revisionNo}/classifications/{documentVersionId}:confirm` | `submittal:check` (main contractor step) | Same-value supersede row, `price_bearing = true`. Audited |
| `POST .../classifications/{documentVersionId}:flip` | `submittal:check` | Tombstone plus base row, only while no child exists, else `422 CLASSIFICATION_LOCKED` |
| `POST .../classifications/{documentVersionId}:supersede` | the open step's permission (`submittal:check` at `contractor_review`, else `submittal:review`) | Append-only supersede after children exist. Moves nothing out of CON |

#### Baselines, routing and authority documents

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST /baseline-sets`, `GET /baseline-sets`, `GET /baseline-sets/{baselineSetId}` | `drawing:manage_register` (CR-6), `drawing:view` | Create a draft set. Authority-approved sets need `authorityKey`, `approvalReference`, `stampDate` (`VALIDATION_FAILED` otherwise) |
| `POST /baseline-sets/{baselineSetId}/items`, `:freeze`, `:supersede` | `drawing:manage_register` | `If-Match`. A frozen set refuses item changes with `422 BASELINE_SET_FROZEN` |
| `PUT /submittals/{submittalId}/revisions/{revisionNo}/baseline-links` | `submittal:edit` | `{links: [{baselineSetItemId, relation, note?}]}`. A body id that is missing or hidden is `422 REFERENCE_INVALID` |
| `GET /submittals/{submittalId}/revisions/{revisionNo}/baseline-compare?baselineItemId` | `submittal:view` | Two document versions and an optional compare rendition. A query id that is missing or hidden is `404 NOT_FOUND` |
| `GET /submittals/{submittalId}/route-preview?disciplineId` | `submittal:create` | The resolved chain before submit, or `ROUTE_UNRESOLVED` |
| `GET`, `PUT /review-routing-rules` | `drawing:view`, `drawing:manage_register` | Overrides |
| `GET /authority-requirements`, `POST /authority-requirements/{requirementId}/documents` | `noc:view`, `noc:create` | Upload with `referenceNo`, dates and `documentVersionId`. `UPLOADER_NOT_RESPONSIBLE_PARTY` |

#### Markups and comments

These apply to a submittal revision or a drawing revision.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `PUT /submittals/{id}/revisions/{n}/files/{documentVersionId}/layers/me` | the open step's permission (`submittal:check` at `contractor_review`, else `submittal:review`) | Create or replace the caller's draft layer: `{annotations: [{pageNo, kind, geometry, text?}]}`. Idempotent. A sealed layer returns `409 STEP_NOT_OPEN` |
| `GET /submittals/{id}/revisions/{n}/layers` | `submittal:view` | Layers the caller may see (own draft, sealed ones) |
| `POST /submittals/{id}/revisions/{n}/comments`, `PATCH .../comments/{commentId}` | the open step's permission (`submittal:check` at `contractor_review`, else `submittal:review`) | `{body, lang, anchor, requiresAction?, fromHintId?}`. Draft only |
| `GET /submittals/{id}/revisions/{n}/comment-trail` | `submittal:view` | The previous round's comments, actions, justifications, change refs and layers |

#### Submittals

| Method and path | Permission | Notes |
| --- | --- | --- |
| `POST /submittals` | `submittal:create` | `{kind, title*, wbsNodeId?, disciplineId, specSection?, locationNodeId?, subcontractorOrgId?, handlerUserId, pricing?, ...kind fields}` returns the draft |
| `GET /submittals`, `GET /submittals/{id}` | `submittal:view` | The register view: one row per submittal with per-party step status (section 2.5.2) |
| `PATCH /submittals/{id}` | `submittal:edit` | Draft only |
| `POST /submittals/{id}/revisions` | `submittal:create` | Starts revision n+1 after A, B, C or D. Submitting it is gated (section 3.5) |
| `POST /submittals/{id}:submit` | `submittal:submit` | `If-Match`. Runs the gate, stamps and engine start or resubmit. 422 `RESUBMISSION_ACTIONS_OPEN` |
| `POST /submittals/{id}:recall`, `:withdraw` | `submittal:submit`, `submittal:close` | |
| `GET /submittals/{id}/revisions/{revisionId}` | `submittal:view` | One revision the caller's company was given: files, decisions and comments, with the state that revision reached |
| `POST /review-actions/{id}:close` | `submittal:edit` | `If-Match`. Body `{justification, justificationLang, changeRef?}` |
| `POST /review-actions/{id}:verify` | `submittal:review` | `If-Match`. Body `{}`. Marks the closure verified |
| `POST /review-actions/{id}:reject-closure` | `submittal:reject` (interim, CR-11) | `If-Match`. Body `{reason}`. Reopens the action and adds a carry-forward comment. Its own permission, so a reviewer who may only comment cannot reopen work |
| `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` | The step's permission | Engine endpoint, project scoped (ER-8): a step outside this project or not visible to the caller is `404 NOT_FOUND`. Body `{outcome, comment?, formData?, signatureEventId?}`, headers `If-Match` and `Idempotency-Key`. `formData` (camelCase) carries the module `decisionSchema` (`letter`, `commentIds`) |
| `GET /ai-hints?targetKind&targetId&audience` | CR-8 | Hook. `404 NOT_FOUND` while `ai_hints_enabled` is false. A query-string id that scopes the read (`targetId`) behaves like a path id: missing or hidden returns `404 NOT_FOUND` |

**For M02-5a.** A withdrawal is read from `submittals.withdrawn_at`: every revision made before it reads as withdrawn. That is right only because an approved submittal cannot be withdrawn and cannot yet be revised. Once a revision after A or B exists, check what a company holding only the approved revision is told when a later revision is withdrawn.

**Notice of a withdrawal.** The people who held an open step are told that what waited for them was withdrawn, unless a newer round has reached them. No reason is captured by the command, so the notice carries none.

#### RFIs

`POST /rfis`, `GET /rfis`, `GET /rfis/{id}`, `PATCH /rfis/{id}`, `POST /rfis/{id}:issue`, `:answer` (through the engine step), `:request-clarification`, `:reply`, `:accept`, `:reject`, `:void`. Permissions as in section 3.6.

**As built (M02-9a, API).** `rfis` and `rfi_entries` (the clarification, the reply, each answer and why one was sent back), both reached by record grants: the company that asks from the draft on, the company asked from the sending on. From the sending on, the client's side and the consultants who read submittals (ledger L-083, RULINGS §32) hold a `copy` grant: they read and write nothing. They see the effect on time and whether there is one on cost; a request holds no amount. `document-control.share-rfis-on-activation` gives the sent requests to a company that joins later. The company that asked sends an answer back with a reason (`rfi:reopen`): a new round with the whole time to answer and one clarification again. Each answer stays as an entry with its effect on time and cost. An accepted request is closed for good. An answer's files hang on their own record (`rfi_answer`, table `rfi_answers`): the answering company opens it with `PUT /rfis/{id}/answer-files`, and at the sending the company that asked and the readers get it with the answer. An answer waits until each of its files is clean; a refused one is removed first. A subcontractor is named only when the contract register shows the asking company as its employer. When the company asked leaves the project, its grants go with it: the request is to be sent again (`:redirect`), with the whole time to answer, to another company or to the same one once it is back. Only the `addressee` grant counts: a company that returns as a reader is still to be asked again. `rfi:reopen` is held by every role that raises or closes a request, for its own company's requests. Where the build differs from section 3.6:

- **The module keeps the states itself.** `02.rfi` is not on the approval engine, which has no clarification pause yet (ER-2). A database trigger holds which company may make each move and freezes what was sent.
- The clock is 7 calendar days, or fewer if the sender says so, moved off a day off. A reply moves the due date by the calendar days the clock stood.
- Routes: `POST /rfis`, `GET /rfis`, `GET /rfis/{id}`, `PATCH`, and `/issue`, `/request-clarification`, `/reply`, `/answer`, `/close`, `/void`.
- Files are added by the company that asks, while the request is a draft.
- A request names its place, drawing and specification section in words. `GET /rfi-parties` lists who may be asked and for whom; the register has "waiting for us" and "late".
- Screens: the register, one request with its answer and a printed sheet (`apps/web/src/features/rfis`). Files open as on submittals: a picture is saved to be viewed, because the content policy shows no image from storage.
- Not built yet: a search of the register, a location picker,
- Also not built: the deemed close after 5 working days, the overdue event and escalation, a link to a blocker, drawing or activity.

#### Correspondence

`POST /correspondence`, `GET /correspondence`, `GET /correspondence/{id}`, `PATCH`, `POST /correspondence/{id}:issue`, `:acknowledge`, `:convert`, `:void`. Permissions as in section 3.7.

#### Transmittals

`POST /transmittals`, `GET /transmittals` (the one register: filters `origin`, `trigger`, `fromOrgId`, `purpose`, `submittalId`), `GET /transmittals/{id}`, `PATCH` (draft), `POST /transmittals/{id}:issue`, `:acknowledge`, `:void` (not for an automatic one), `POST /transmittals:from-list`, `POST /transmittals/{id}/links/{linkId}:revoke`. The public recipient endpoints (`GET /ext/t/{token}`, `POST /ext/t/{token}/otp`, `GET /ext/t/{token}/files/{fileId}`, `POST /ext/t/{token}/acknowledge`) belong to the platform `portal_link` service. They return one neutral "link no longer valid" page for unknown, expired, revoked and locked tokens (AC-42), rate limit, and lock after five wrong passcodes (AC-41).

#### Pins

`POST /drawings/{id}/pins`, `GET /drawings/{id}/pins?revisionId`, `PATCH /drawings/{id}/pins/{pinId}` (confirm or move), permissions `drawing_pin:create`, `drawing_pin:view`, `drawing_pin:edit`.

#### Permits

Permissions are `noc:*` as above.

`POST /permits`, `GET /permits`, `GET /permits/{id}`, `PATCH`, `POST /permits/{id}/submissions`, `PATCH /permits/{id}/submissions/{cycle}` (record outcome), `POST /permits/{id}:send-for-signoff`, `:confirm`, `:activate`, `:open-renewal`, `:close`, `:cancel`, `POST /permits/{id}/fees`, `GET /permits/{id}/fees` (needs `noc:view_fee`, masked otherwise).

#### Other

`GET /bim-links`, `POST /bim-links`, `PATCH /bim-links/{id}` (CR-5). Reports (`GET /reports/{reportKey}`, `:export`) follow spec §9, permission `report:view`, `report:export`, and every export is audited. The weekly meeting extract implements `AgendaSourceProvider` (P-06).

### 5.3 Ports provided and required

| Port | Direction | Notes |
| --- | --- | --- |
| P-03 `DrawingCurrency.status` | Provided | Section 3.2 |
| P-04 `ConstraintProvider.forActivity` | Provided (registers providers) | Permits (expired or cancelled), drawings (superseded), submittals (C or D), RFIs (open, critical). Spec 03 owns the interface |
| P-06 `AgendaSourceProvider.items` | Provided | Open RFIs, submittals due, permits expiring, overdue acknowledgements |
| `WorkflowEngine` | Required | `start`, `resubmit`, `recall`, `withdraw`, `registerRecordType` |
| `AuditService.record(tx, event)` | Required | Same transaction |
| `PolicyService` (`@pm/policy`) | Required | Authorisation and per-row `actions` |
| `CalendarService` | Required | `addBusinessTime`, `businessTimeBetween` |
| `DocumentsService` | Required | Document versions, derived renditions (stamp, watermark, markup flatten, controlled print), attachment links, signed URLs |
| `SignatureService` | Required | `signature:create` events for acknowledgements, sign-offs and stamps |
| `OutboxPublisher` | Required | ADR-0013 |
| `SubmittalChecks.findings(revisionId)` | Provided | The pre-submission findings of a revision, as `{checkKey, sheetRef}` for each failed check, with no file content (section 2.4.7). Read by the AI hint run as its exclusion list (`docs/design/ai-review-hints.md` section 3.2) |
| `Transmittals.issueAutomatic(tx, input)` | Provided (inside this module) | Section 2.8. Called by the engine hooks and the publish transaction. Idempotent on `auto_key` |
| `DocumentText.pageText(documentVersionId, page, region)` | Required (new, D-9) | Read-only text-layer read for the title-block and revision checks. Returns nothing for a scan, and the check then reports `not_checkable` |
| `NumberingService.allocateNumber` | Required | Section 2.2 |
| `Blockers` (design in PR #79) | Required | RFI critical path (section 2.6) |
| `DeviationRegister.raise` | Required (new, requested from the variations and deviations design) | Specification deviation found in review (section 2.13.2). This module does not build the register |
| `RulesService.list(keyFamily, jurisdiction, asOf)` | Required | `authority.required_documents.<emirate>` (section 2.13.4, ADR-0006 hook) |
| `AuthorityDocuments.readiness(projectId)` | Provided | Handover prerequisites (spec 04, L-040) |
| `registerNotificationType` (ADR-0015) | Required | Every notification type of section 7.4 is registered at boot. Types that can carry commercial content (priced BOQ comments, actions, steps) register `commercial: true`, and startup fails if such a type can reach the consultant or the client |
| `WorkItemSource` (ADR-0015) | Required | Section 4.5 |
| `RulesService` | Required | Authority catalogue, alert offsets defaults |

## 6. Events

Names, versions and the envelope follow `docs/product/INTEGRATION_MAP.md` §0 and §1 and ADR-0013 D6: thin payloads (ids, versions, status codes, S0 and S1 values), written to the outbox in the producing transaction, at-least-once, consumers idempotent on `event_id`. No price, fee amount, personal datum or comment text is in an event.

### 6.1 Produced

| ID | Event | Trigger | Thin payload | R1 consumers |
| --- | --- | --- | --- | --- |
| E-09 | `drawing.revision_published.v1` | Publish transaction | `drawing_id`, `revision_id`, `superseded_revision_id`, `discipline`, `location_scope`, `status_code` | Spec 03 (flag progress claimed against a superseded drawing), spec 04 (block new inspection request, P-03), spec 06 (R3) |
| E-10 | `submittal.reviewed.v1` | A step records a code | `submittal_id`, `kind`, `revision`, `code` (semantic) and `code_letter`, `final` (bool), `required_on_site_date`, `linked_activity_ref`, `linked_procurement_ref` | Spec 03 look-ahead, spec 06 (R3 flag), spec 04 |
| E-11 | `submittal.approved.v1` | Instance closed approved or approved with comments | `submittal_id`, `kind`, `revision`, `item_key` | Spec 04 (MAS for MIR, MS for ITP), spec 06 |
| E-12 | `rfi.answered.v1` | Addressee answers | `rfi_id`, `critical_path_flag`, `cost_impact_flag`, `time_impact_flag`, `location`, `answered_at` | Spec 03 agenda, spec 05 (R2) |
| E-13 | `rfi.overdue.v1` | SLA breach (from E-02) | `rfi_id`, `due_at`, `critical_path_flag`, `location` | Spec 03 agenda and constraints |
| E-14 | `instruction.issued.v1` | EI or AI issued | `instruction_id`, `kind`, `effect_flags`, `response_due_at` | Spec 05 (R2), spec 03 |
| E-16 | `permit.status_changed.v1` | Status or hold change | `permit_id`, `authority`, `gate`, `status`, `expiry_date`, `work_start_hold`, `linked_record_refs[]` | Spec 03 constraints, spec 05 (R2) |
| E-03 | `work_item.upserted.v1`, `work_item.closed.v1` | Section 4.5 | Per the catalogue | My Work |

Events about a CON row carry ids and status only and are consumed only by `contract_party`-scoped consumers. Events with a general audience carry at most a `has_cost` flag and the submittal id (R7). Not produced in R1: E-15 `letter.issued` (R2) and E-17 `permit_fee.paid` (R4). The fields exist.

### 6.2 Consumed

| ID | Event | Producer | What this module does |
| --- | --- | --- | --- |
| E-04 | `document.ready.v1` | Documents | Marks a revision file or stamped rendition ready, so a share, publish or submit can proceed. Fetches sheet size from `document_version` for pins |
| E-02 | `workflow.sla_breached.v1` | Engine | RFI to `overdue` (publishes E-13). Correspondence to `unacknowledged`. Submittal step marked overdue in `submittal_review_steps` |
| E-01 | `workflow.closed.v1` | Engine | Not consumed for state. The in-transaction handler does that. Used only for reconciliation checks in the nightly consistency job |
| none | `participant.activated.v1` | Tenancy | `document-control.issue-on-activation` gives the company the current published drawings, as each active originating company, and records each as the system (RULINGS §29). Nothing is replayed for activations that happen while document control is off |
| E-72 | `workflow.returned.v1` | Engine | Reconciliation only, as above |
| E-07 | `participant.status_changed.v1` | Tenancy | A suspended or removed participant: open steps go to reassignment (the engine does it), grants of a removed organisation are revoked by the tenancy function, open drafts of that organisation are flagged |
| E-08 | `project.status_changed.v1` | Projects | On closed: archive Published revisions with `project_closed` (AC-14), make records read-only |
| E-06 | `rule_pack.published.v1` | Rules | Invalidate the authority and alert-offset caches |
| E-25 | `meeting_action.changed.v1` | Spec 03 | Maintain the two-way link on the linked RFI or submittal |

### 6.3 Event requests

| ID | Request | Why |
| --- | --- | --- |
| EV-1 | `drawing.revision_withdrawn.v1` (or add `withdrawn` to E-09's `status_code` with its own name) | A Published revision archived as withdrawn must reach spec 03 and spec 04 consumers the same way a supersede does (Q-6) |
| EV-2 | `transmittal.issued.v1` with `transmittal_id`, `purpose`, `origin`, `trigger`, `meeting_id`, `recipient_participant_ids[]` | Spec 03 `mom_distribution` is a transmittal (glossary C-22) and needs the issue and acknowledgement signal (the acknowledgement is an engine step, so E-01 covers it) |
| EV-4 | Extend E-10 and E-11 `kind` with `drawing`, `specification`, `boq` and `material_sample` | The one engine handles these kinds (L-041), and consumers filter on `kind` |
| EV-3 | `review_action.overdue.v1` | Optional. R1 uses E-03 and a notification, so this is only needed if another spec wants it |

## 7. Attachments, audit, My Work, notifications, search

### 7.1 Attachments (L-016, ADR-0007)

File attachment depends on ADR-0007 attachments slice 2 (D-8): `attachment_link_grt` carries the parent's grant policy and `attachment_link_con` carries the CON policy. File metadata is returned only through a parent the caller can read, and a hidden parent is `404 NOT_FOUND`.

Every record here takes attachments through `attachment_link_grt` (the parent's grant policy) of the documents module, and `attachment_link_con` for price-bearing links (D-8) (`record_type`, `record_id`, `document_version_id`, `role`). No file is stored in a document-control table (R-40), enforced by a static check and a schema test that no column of type `bytea` and no URL-to-blob column exists. Roles used: `submittal_file`, `datasheet`, `compliance_statement`, `test_report`, `sample_photo`, `sample_submitted`, `sample_approved`, `hazard_summary`, `boq_quantities`, `boq_priced` (`attachment_link_con`), `drawing_file`, `application`, `authority_comments`, `fee_receipt`, `certificate`, `rfi_attachment`, `letter_attachment`. Attaching requires `attachment:add` plus another write or decide action on the record (spec 01 §3.3.1). Reading follows the parent record's permission plus `document:view`. Markup layers are not documents. They are annotation rows bound to a document version, and flattened renditions are derived documents with provenance.

### 7.2 Audit

Every state transition, grant change, access to a Published or Shared file, download, print, export, QR scan, external-link access and AI hint copy writes an `audit_event` through `audit.record(tx, event)` in the same transaction. Events hold identifiers and hashes only (spec 01 R-37): record id, record type, from and to state, actor, `acting_for`, organisation, device, request id, `row_version`, `document_version_id`, `file_sha256`, `code_semantic`. Never comment text, justification text, an email address, a price or a hint text. Action names are `<resource>.<verb>`: `drawing.shared`, `drawing.published`, `drawing.archived`, `drawing.downloaded`, `drawing.printed`, `submittal.submitted`, `submittal.stamped`, `submittal.recalled`, `submittal.withdrawn`, `markup.sealed`, `review_comment.sealed`, `review_action.created`, `review_action.closed`, `review_action.verified`, `rfi.issued`, `rfi.clarification_requested`, `rfi.answered`, `rfi.accepted`, `rfi.auto_closed`, `correspondence.issued`, `correspondence.acknowledged`, `transmittal.issued`, `transmittal.acknowledged`, `transmittal.link_created`, `transmittal.link_accessed`, `transmittal.link_revoked`, `pin.carried`, `pin.needs_review`, `qr.scanned`, `permit.status_changed`, `numbering.scheme_changed`, `review_codes.relabelled`, `ai_hint.copied`. Engine events keep the names in ADR-0014 D7. A denial of sensitive data and any WIP access attempt by a non-owner write an audit event (AC-15).

### 7.3 My Work and ball in court

Engine-sourced items (submittal steps, RFI answer, permit sign-off, acknowledgements) are exact and immediate. Module-sourced items are in section 4.5. The row's `ball_in_court_since`, `due_at`, `overdue` and `location` come from the record. The ball-in-court view (`ball_in_court:read`) lists, for each open item, who holds it: within the reader's own company the organisation and the person, for every other company only the organisation, never its people. The organisation is the open step's organisation for a submittal, the addressee for an RFI, the recipient for an acknowledgement, the contractor PRO, the authority (a record-only participant, with authority time shown separately from our time) or the design owner for a permit.

### 7.4 Notifications (U-09)

In-app and email in R1, registered with `registerNotificationType` (ADR-0015, `commercial: true` where a price-bearing record can be the subject, and then never delivered to the consultant or the client). Notifications are planned through the ADR-0015 planner and never sent directly. Event classes: assignment (mandatory), reminder at 80% elapsed, breach and escalation (mandatory), code recorded (to the submitter chain), comment actions assigned and overdue (mandatory), clarification requested and replied, answer accepted or rejected, auto-close, instruction issued, acknowledgement due and breached, transmittal issued, external link opened and downloaded (to the sender), link locked after wrong passcodes (to the sender), pin needs review, superseded revision published (to owners of open items on the old revision), permit expiry offsets and expiry. Bilingual templates, per-language by the recipient's locale. Notification bodies carry titles and references only.

### 7.5 Search fields (U-02)

A search document is written per record in the same transaction (a projection row, not a view) with the record's grant scope. A result is shown only if the caller passes the per-record `view` check, so a hidden record never appears (`search:query`).

| Record | Indexed fields (S0 or S1 text) | Excluded |
| --- | --- | --- |
| Drawing | Number, titles (EN, AR), discipline, type, phase, location, current revision code, container, issue date | WIP content of other organisations |
| Drawing revision text | OCR and extracted text of Published and Shared files, with page and region | WIP text (owner only) |
| Submittal | Reference, titles, kind, spec section, package, discipline, state, code letter, handler, subcontractor, required-on-site date | Priced files and their text. AI hints |
| Review comments | Text of sealed comments, visible to the submittal's grantees | Draft comments |
| RFI | Reference, subject, question, answer, discipline, location, state, critical flag | |
| Correspondence | Reference, kind, subject, body of issued items, recipients' organisations | Items not yet sent |
| Transmittal | Reference, purpose, recipient organisations, item references | External recipient email addresses |
| Permit | Reference, authority, service, gate, authority reference, status, expiry date | Fee amounts and receipts (S2) |
| Pins | Reference, label, linked record | |

## 8. Slice plan

Each slice is one PR (Standards §14), forward-only migration, tests written first. Common test set per slice, called **T-common**: (1) RLS: the registry lists every new table with one class, `FORCE` is on, the generated cross-tenant matrix `ST-02` runs select, insert, update, delete and `set_config` abuse as tenant B against tenant A rows and sees zero rows or a denial; (2) cross-party matrix `ST-05` for GRT, PRV and WSH tables (two organisations on one project); (3) hidden-record route tests: path id returns `404 NOT_FOUND`, body id returns `422 REFERENCE_INVALID`, a visible forbidden action returns `403 FORBIDDEN`, and the same body and timing for hidden and missing; (4) migration test applies the migration on a database with data and checks the restore note; (5) audit atomicity: a forced audit failure rolls the command back. Integration tests run in CI (in a cloud container, Docker runs only when started by hand).

Prerequisites from other work (not built here): tenancy core and the grant functions, audit log, `@pm/policy`, the documents module with `document_versions` and attachment links, the engine (ADR-0014, through "one real template end to end"), the calendar service, the outbox (ADR-0013), `projects` with `UNIQUE (tenant_id, id)`, WBS and LBS tables.

| Slice | Content | Migrations | Tests beyond T-common |
| --- | --- | --- | --- |
| DC-0 Foundations (depends on `projects` `UNIQUE (tenant_id, id)`) | Module skeleton. Problem codes in `@pm/contracts`. Registry entries. Registration of the record types with `NumberingService`. Static check forbidding `ref` writes elsewhere | `dc_numbering` | Integration with `NumberingService`: 50 parallel allocations, gap-free, rollback undoes the number, two scopes do not block, frozen pattern keeps old numbers (AC-44, AC-45) |
| DC-1 Register and revisions | `drawings`, `drawing_revisions`, containers, revision code generation, share and withdraw to WIP, the publish transaction, watermark and print renditions (through the documents port), `DrawingCurrency` P-03, E-09 | `dc_register` | Pure tests for code generation (numeric, alpha, `P` then `C`). Publish concurrency: two publishes of the same drawing leave one Published revision. Partial unique index holds under direct insert. Immutability triggers (published file and code cannot change, no DELETE). AC-12 to AC-16, AC-13 watermark with an unchanged hash. WIP invisibility to another organisation (AC-15) |
| DC-2 Markup, comments, stamp | `markup_layers`, `markup_annotations`, `review_comments`, `submittal_stamp_events` table (kinds `submission`, `forwarding`, `review`) and the stamp port, the `review-stamp` endpoint for both stamp kinds. Sealing triggers. Flatten job | `dc_markup` | The named review-stamp tests of section 2.4.4a (AC-60 to AC-62). Layer per reviewer uniqueness. Sealed rows reject UPDATE and DELETE for every role. Draft visible to the author organisation only, sealed visible to grantees. Stamp events record who, when, revision, both hashes. Geometry bounds (0 to 1) |
| DC-3a Pre-submission checks (before DC-3 submit) | `precheck_settings`, `submittal_precheck_results`, the four checks, the dry-run endpoint, `SubmittalChecks.findings`, `DocumentText` port (a fake in tests) | `dc_prechecks` | The seven named tests of section 2.4.7 (AC-66 to AC-71). The hash-before-and-after test. Linear-time pattern matcher test with a long hostile file name |
| DC-3b Routing and baselines (before DC-3 submit) | `review_routing_rules`, `resolveReviewRoute`, `baseline_sets`, `baseline_set_items` and `baseline_set_items_con`, `submittal_baseline_links` and `submittal_baseline_links_con`, `baseline-compare` read and compare job, `submittal_revision_notes`, deviation flag and the `DeviationRegister` port (null implementation until the register lands) | `dc_baselines_routing` | The two consultants, two contractors route test (section 2.13.3). Frozen set is immutable (trigger, mutation test). Authority-approved set needs authority, reference and stamp date. Baseline link required at submit. Compare returns neither file's CON data to a non-party. Deviation port called once per sealed flagged comment, with no CON ids |
| DC-3 Submittal core | `submittals`, `submittal_revisions`, `submittal_review_steps`, kinds MAS and shop drawing, record state handler, default chain seed `02.submittal_review`, submit, recall, withdraw, review decisions, E-10, E-11, register query, work items | `dc_submittals` | Engine integration: handler failure rolls back the decision. Grants widen on step open and narrow on recall. State matches engine status after every command. AC-26 to AC-28, AC-30, AC-31, AC-32. Recall versus decide: exactly one wins. Register shows every party's step status: named test `per_party_step_status_visible` (every party that sees the submittal sees every step's organisation, state, letter and due date, because delays are visible up the chain, L-039). L-039 scope: a contract-scoped comment, layer and action is invisible to a non-party, and a price-bearing file cannot be forwarded unclassified (`FILES_UNCLASSIFIED`). While `submittals.contract_id` has no FK (until DC-14), any priced content is rejected (`PRICING_NOT_AVAILABLE`, named test). Metadata side-channel test of section 2.5.6. Named `SUBMITTAL_CONTRACT_REQUIRED` test: an unpriced BOQ with a null `contract_id` gets `422 SUBMITTAL_CONTRACT_REQUIRED` before the insert, not a constraint error |
| DC-4 Actions and the gate | `review_actions`, action close and verify, the gate, `RESUBMISSION_ACTIONS_OPEN`, comment trail, `review_code_labels` | `dc_actions` | Gate: submit blocked with open actions, passes after closing, exact error body (members, cap of 50). Concurrent close and submit leave no bypass. Justification minimum length. Closed action immutable. Relabelled codes keep history. Letters unique per project (AC-34 for B). The three named gate tests of section 3.5 (B path, drawings-endpoint bypass, trigger with the domain check removed). Rejected closure reopens the action and blocks the next submit. Rejecting needs its own permission (403 for a reviewer without it, and the submitter cannot reject its own closure). Closure scope inheritance: a closure on a contract-scoped action is unreadable to a non-party (the "re-priced rate" scenario). Insert-bypass and the submitter-visibility tests of section 3.5 |
| DC-5 Chain settings and kinds | `spec_sections`, the index import and the section register (section 2.5.1b, AC-63 to AC-65), `submittal_kind_settings` and the kind-flagged `onClosed` publish hook through the `MaterialSamples` port, kind `material_sample` with pinned approved photos, `review_chain_settings`, project chain publish through ER-5, kinds `method_statement`, `rams` (`02.submittal_review_hse`, parallel, worst code), `drawing`, `specification`, `boq` (needs a contract header, so it is enabled when the contract header exists, `SUBMITTAL_CONTRACT_REQUIRED` until then), `acknowledge_comments` step (ER-1), approved drawing to register link | `dc_chains` | Pure worst-code table test (every combination). Optional steps on and off. Chain published and pinned per cycle (a mid-cycle publish does not change a running cycle, a resubmission uses the new one). AC-32, AC-33 |
| DC-6 RFIs | `rfis`, `rfi_responses`, `02.rfi`, SLA, clarification pause (ER-2), deemed accept, E-12, E-13 | `dc_rfis` | AC-35 to AC-37, AC-46, AC-47. Auto-close actor is System. Paused time recorded. Critical-path field rules. Due date can shorten and not extend |
| DC-7 Correspondence | `correspondence_items`, recipients, receipts, `02.acknowledgement`, E-14, memo conversion | `dc_correspondence` | AC-38, AC-39. Receipt timestamps write-once. Recipient grants. Memo not visible to other organisations before send |
| DC-8 Transmittals and distribution | `transmittals` (with `origin`, `trigger`, `auto_key`), items, recipients, `distribution_lists`, issue transaction, `Transmittals.issueAutomatic` wired to the submit transaction, the engine hooks and the publish transaction, receipts, acknowledgement template, one register | `dc_transmittals` | AC-40. AC-56 to AC-59: exactly one automatic transmittal per hand-off and recipient organisation, all four triggers, a failed transmittal rolls the hand-off back, and the register lists both origins. Idempotent on `auto_key` under a repeated hook call, and two parallel steps of one cycle (MS and RAMS) do not collide. AC-72: no other organisation can read an automatic transmittal. The per-project `TMT` counter is a row lock, so a busy project's submits and decisions contend on it: test 50 parallel hand-offs, and the slice reports the lock wait. Immutability after issue. Item entitlement per recipient (`TRANSMITTAL_RECIPIENT_NOT_ENTITLED`). Participants addressed separately within one organisation |
| DC-9 External links | `external_links`, integration with the platform `portal_link` service, sensitivity gate, watermark per recipient | `dc_external_links` | AC-41 to AC-43. Token only as a hash. Neutral page for all failure kinds with equal timing. Priced or internal-only file refused |
| DC-10 Pins and QR | `drawing_pins`, `drawing_pin_placements`, carry-forward inside the publish transaction (extends DC-1), `drawing_revision` QR target adapter | `dc_pins` | AC-17 to AC-24. Carry versus needs-review at the 0.5% threshold. Signed-out scan reveals nothing. Same uniform response for unknown, malformed and revoked. Old print resolves to Superseded for a permitted user |
| DC-11b Authority requirements | `authority_requirements`, `authority_documents`, the rule-pack hook call, readiness read | `dc_authority_docs` | Requirements follow the rule pack and refresh on E-06 without losing uploads. Reference number mandatory and unique per authority. Responsible-party check. Readiness lists missing and expired. The per-emirate list is test data only |
| DC-11 Authority catalogue and permits | `authorities` (private), `permit_templates`, `permits`, gates, submissions, fees, alerts, lifecycle without alerts | `dc_permits` | AC-1 to AC-5, AC-8 to AC-11. Fee masking (S2). Gate prerequisites. Cycle rules. Sign-off through the engine |
| DC-12 Permit expiry and renewal | Daily expiry job, alert offsets, E-16, renewal, supersede, hold flags, constraint provider | `dc_permit_alerts` | AC-6, AC-7, AC-9. A job run twice sends one alert per offset. Superseded copy of links |
| DC-13 BIM links, reports, weekly extract | `bim_links`, the nine register reports and exports, `AgendaSourceProvider`, `ConstraintProvider` registrations, AI hints hook (port, null provider, `ai_hints` table, copy-to-comment) | `dc_bim_reports` | Exports audited and permission scoped. Named test, both paths (a classified priced file, and a draft unclassified file on a priced submittal or role `boq_priced`): the provider mock is never called and no `ai_hints` row exists. A flip to non-priced lets later hints through for that version only. Hint text absent from search, audit, events, transmittals. Copy creates a draft comment with `source = ai_hint_copied` |
| DC-14 Priced BOQ (hard dependency D-1: the CON policy) | Enable `pricing = 'priced'`: CON file link, `contract_id` FK once `contract` exists, the L-039 test (section 2.5.5) | `dc_boq_pricing` | The full L-039 matrix across consultant, PMC, cost consultant, client |

Web slices (the register, review workspace with markup, submittal register, RFI, transmittal builder, pin viewer, permit board) follow their API slices and are planned in the web design.

## 9. Open questions, requests and spec edits

### 9.1 Open questions

| ID | Question | Proposed answer in this design | Who |
| --- | --- | --- | --- |
| Q-1 | When does priced BOQ approval switch on? It needs the CON policy and `contract_party` (ADR-0005 Amendment 4) | When D-1 ships, no later. Until then `PRICING_NOT_AVAILABLE`. DC-3 ships the columns and guards | Leader |
| Q-2 | Error code for the resubmission gate | `RESUBMISSION_ACTIONS_OPEN`, 422, with `openActions` (section 3.5). The leader ruled one stable top-level 422 code per business rule, so this is final unless renamed | Leader and the API-conventions session |
| Q-3 | Who may publish: spec §5.2 allows the consultant and the contractor for shop drawings and as-builts. The owner question (spec §13.1 item 3) is open | Both, by drawing type, as the spec says | Owner |
| Q-4 | Do comments on a code C create actions? L-041 names only B | Yes, and D creates none | Leader |
| Q-5 | May the developer issue instructions? Spec §3.2 allows it "if configured" | A project setting, default off | Leader |
| Q-6 | The spec has no Withdrawn container for a Published revision, but the QR page lists "Withdrawn" | Published to Archived with reason `withdrawn`, with an event (EV-1) | Leader |
| Q-7 | A completeness return by the main contractor consumes a revision number | Yes. Alternative: an internal pass counter | Leader |
| Q-8 | After code D, does the new proposal reuse the submittal number (revision n+1) or get a new number? Spec says "new proposal" | Same submittal, `reason = new_proposal` | Owner or leader |
| Q-9 | Should a reviewer's stamp exist in R1? | **Closed, reopened and closed again.** The first answer deferred the consultant's stamp. The owner's sign-off (L-052) puts review stamps in R1, so the consultant's review-code stamp is in R1 (section 2.4.4a) and the main contractor's forwarding stamp stays (section 2.4.4) | Closed (leader ruling on the sign-off) |
| Q-10 | Sheet-size tolerance for pin carry-forward and whether title-block detection is needed (spec §13.2 item 3) | 0.5% tolerance, no detection in R1 | Leader |
| Q-13 | Does a missing mandatory authority document block anything beyond handover readiness and the constraint list (for example starting a stage)? | No. It is a readiness item and a constraint, never a hard stop | Owner or leader |
| Q-14 | Is a tender BOQ with prices part of the baseline? | Only its quantities-only file for non-parties. The priced file is CON | Leader |
| Q-15 | Can one discipline have two reviewing consultants at once? | No. Two candidates need an explicit routing rule (`ROUTE_AMBIGUOUS`) | Leader |
| Q-12 | Main contractor forwarding stamp | **Closed, binding:** required for a forward outcome at `contractor_review` (section 2.4.4) | Closed |
| Q-16 | Can the documents module give the module a read-only text-layer read per page and region (`DocumentText.pageText`, D-9) at submit time within the request budget? | Yes: the text layer is extracted once at scan and cached with the document version. A scan has no layer, so the checks report `not_checkable`. UNVERIFIED until the documents design confirms the port and its latency | Leader |
| Q-17 | Does the review stamp of a code B at `consultant_review`, whose next step is `acknowledge_comments`, count as a forward or a return? | A return: the next step belongs to the submitting organisation (section 2.8) | Leader |
| Q-11 | Watermark and print stamp placement in the document pipeline and the latency target for large sets (spec §13.2 item 4) | Derived rendition keyed by hash, produced on first request and cached | Documents ADR |

### 9.2 Catalogue requests (permission strings missing from spec 01 §3.3)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

No new string is used in section 3 apart from interim mappings that are marked. These are requests to the spec 01 edit pass.

| ID | Request | Why | Interim |
| --- | --- | --- | --- |
| CR-1 | Decide whether `instruction` and `site_memo` are `correspondence` (this design) or separate resources | Spec 02 §3.2 names `instruction` and `site_memo`, the catalogue has `correspondence` (PARTIES §1.2 notes the same) | `correspondence:*` |
| CR-2 | `submittal:acknowledge` | The contractor's acknowledgement of code-B comments is neither review nor edit | `submittal:edit` |
| CR-3 | Same as CR-2 for the `acknowledge_comments` step permission | A step declares one permission | `submittal:edit` |
| CR-4 | `markup:create`, `markup:view` (or confirm `submittal:review` and `drawing:view`) | Markup layers are a separate record with their own visibility | `submittal:review` to write, `submittal:view` and `drawing:view` to read |
| CR-5 | `bim_link:view`, `create`, `edit` | Spec §3.2 lists `bim_link` and the catalogue has none | None. Slice DC-13 waits |
| CR-6 | `numbering_scheme:view`, `edit` and a permission for review code labels | Spec §3.2 lists `numbering_scheme`, spec §4.2 says `drawing:manage_register` | `drawing:manage_register` |
| CR-7 | `authority:view`, `create`, `edit` (tenant-private authorities) and `permit_template:view`, `create`, `edit` | Spec §3.2 lists `authority` custom entries | `noc:create`, `noc:edit` |
| CR-8 | A permission for AI hints (ADR-0008 amendment, in progress) | The hook | None. Hook returns 404 |
| CR-9 | `distribution_list:view`, `create`, `edit` | Distribution lists | `transmittal:create`, `transmittal:edit` |
| CR-11 | A `review_action` resource with `close`, `verify` and `reject_closure` | Rejecting a closure reopens work and must not ride on `submittal:review` | `submittal:edit`, `submittal:review`, `submittal:reject` |
| CR-13 | A port and a catalogue entry for `DeviationRegister` (owned by the variations and deviations design), with a source kind for a sample mismatch found on site (L-050) | Item 6 of L-045, L-050 | None. Null implementation |
| CR-12 | `blocker:*` (owned by spec 01, U-38) | A critical-path RFI raises or links a blocker through the `Blockers` port (R8) | None. The RFI keeps only `blocker_id` |
| CR-10 | `stamp:apply` for the organisation stamp (signatures design) | Applying a company or a review stamp | `submittal:submit` for the submission stamp, `submittal:check` for a forwarding stamp and `submittal:review` for a review stamp |
| CR-14 | `spec_section:view`, `create`, `edit` and `precheck_setting:view`, `edit` | The specification-section index and the pre-submission check settings | `drawing:manage_register` |

### 9.3 Dependencies on other work

| ID | Dependency |
| --- | --- |
| D-1 | **Hard dependency.** The CON policy (ADR-0005 Amendment 4, PR #62), ADR-0007's `attachment_link_con` (price-bearing links and renditions), ADR-0014's `work_item_con`, and ADR-0016's `search_entry_con` for CON search text. No slice that stores priced or price-bearing content ships before the CON policy. The documents module also derives renditions (stamp, watermark, flatten, print) with provenance and idempotent job keys, and exports `UNIQUE (tenant_id, id)` on `document_versions` |
| D-2 | The table registry and fitness test support GRT child tables that name their parent's record type and id column (section 2.1), and a money-column allow-list reason for `permit_fees` |
| D-3 | The tenancy slice names and ships the grant functions, and exposes participants (class and type) |
| D-4 | `projects` gains `UNIQUE (tenant_id, id)` (API core migrations, before DC-0) |
| D-5 | ADR-0014 accepted before DC-3 (all ER answered, section 4.7) |
| D-6 | The signatures design defines the stamp definition and the signature binding, which this design only references |
| D-7 | `work_item_con` (ADR-0014) holds work items of contract-scoped actions (R7, R9). `WorkItemSource` (ADR-0015) and the document jobs with `commercialScope` (ADR-0017) are used for notifications and renditions (R8) |
| D-9 | The documents module exposes a read-only text-layer read per page and region (`DocumentText.pageText`) and the file name of a document version. The pre-submission checks (section 2.4.7) use no other documents port |
| D-8 | **Attachments slice 2 (ADR-0007).** Every file here attaches to a GRT record (submittal files, sample photos, transmittal renditions). The DC slices that attach files wait for attachments slice 2: `attachment_link_grt` with the parent's grant policy, and `attachment_link_con`. File metadata (name, size, page count, hash, ETag) is returned only through a parent the caller can read, and is `404` otherwise. The `sample_approved` insert-only trigger sits on the `attachment_link_grt` sibling |

### 9.4 Assumptions to confirm

A-1: the platform document tables are `document_versions` with `sha256`, status and page metadata and an attachment link, as ADR-0007 summarises (the table names were not readable in full). A-2: ADR-0013 (not readable by this worker) provides an outbox publisher callable in the caller's transaction with thin signed events. A-3: the engine exposes `registerRecordType`, `start`, `resubmit`, `recall` and `withdraw` as ADR-0014 D1 describes, and ADR-0014 is accepted before DC-3.

### 9.5 Spec edits this design needs (for the leader's spec-edit pass)

| Spec 02 location | Edit |
| --- | --- |
| §4.1 `submittal` | Add kinds `drawing`, `specification`, `boq` and the `pricing` and `contract_id` fields (L-041, L-039). Add `handler_user_id` |
| §5.3 | Replace "Contractor check" and "Returned incomplete" with a main contractor review step that uses the four codes. Add the stamp at submission, the markup layers, the actions and the resubmission gate. Add the optional PMC and client steps |
| §4.1 `submittal_review` | Rename to the step projection, and add `review_comment`, `review_action`, `markup_layer`, `markup_annotation`, `submittal_stamp_event`, `review_code_label` |
| §4.1 `qr_token` | Remove as a spec 02 entity. The platform owns it (spec 01 R-24). Spec 02 keeps the drawing target adapter |
| §4.1 `transmittal_receipt` | Receipts are per recipient participant, not organisation (PARTIES §6). Add `distribution_list` |
| §3.2 | Map `instruction` and `site_memo` to `correspondence` (CR-1). Map `document_version` container actions to `drawing:*` strings, `portal_link`, `numbering_scheme` and `bim_link` to catalogue strings once CR-5 and CR-6 are decided |
| §5.2 | Add the Withdrawn archive reason, or state that a Published revision cannot be withdrawn (Q-6) |
| §6.3 | Add the rule for the resubmission gate and the code letters. Replace `ABAC_STATE_OR_OWNER` in AC-31 with `FORBIDDEN` or `NOT_FOUND` per the leader rulings |
| §6.4 R-37 and AC-40 | Use the prefix `TMT-` everywhere (glossary C-34) |
| §4.1 `transmittal`, §5.5 transmittal row, §12.6 | Add the automatic transmittal and its four triggers (U-43), the review stamp (U-47), the specification-section register (U-48a) and the pre-submission checks (U-49a). Done in L-052 gap closing: AC-56 to AC-73 |
| §10.3 | `02.transmittal_acknowledgement` (ER-3), and the template steps of section 4.2 |
| §2 and §4.1 | Add baseline sets (tender, authority-approved, issued-for-construction), submission baseline links, routing from discipline and contract structure, and authority documents from the rule pack (L-045). Add `participant_discipline_scopes` use |
| §3.3 and §12 | Add acceptance criteria for L-041: stamp recorded at submit (who, when, revision, hashes), a reviewer at step k sees the earlier sealed layers and codes, an approved-with-comments code creates one action per comment assigned to the submitting organisation and the handler, the gate blocks with `RESUBMISSION_ACTIONS_OPEN`, the next round shows comment, justification and change, relabelled review codes keep the fixed semantic, an AI hint never enters the record unless copied, and the L-039 price visibility matrix |
