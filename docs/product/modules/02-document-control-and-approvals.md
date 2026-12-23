# 02. Document control and approvals

- **Spec owner:** worker session (Sonnet)
- **Blueprint coverage:** sections §3 (Government, Municipality & Utility Approvals — NOC Matrix) and §4 (Engineering, BIM & Document Control) of `docs/product/source/uae-construction-pm-module-blueprint.md`
- **Upgrades covered:** U-05 (drawing pins), U-06 (QR revision check), and the document-control parts of U-03 (approval engine), U-08 (secure external transmittal links) and U-14 (basic signatures) (`docs/product/UPGRADES.md`)
- **Ledger:** L-016 (attachments everywhere), L-023 (developers and consultants are first-class), L-026 (role plus context access), L-039 (subcontract money hidden), L-042 and L-049 (scope ends at handover, no unit sales, and the tender stage), L-045 (owner and developer are one party type, review against the authority-approved drawings)
- **Status:** Draft

## 1. Purpose and outcomes

This module group is the controlled paper trail of the project: what the authorities allowed, what the design team issued, what the contractor submitted and what everyone answered, with a clock on every item. The client side, the consultant and the main contractor work on the same records (L-023).

**Record-only subcontractors (L-061, RULINGS §14).** A subcontractor or supplier has no user. The main contractor prepares and submits its documents, names it on the record (`subcontractor_org_id`) and uploads files that already carry its stamp. Nothing is sent to it. Where this spec says a subcontractor submits, sees or is notified, read this paragraph.

**Terminology (L-045).** The owner and the developer are one party type: whoever invests in the project. This spec writes "developer" for that party. The project's host is that party or the consultant (L-043). Selling units to buyers and everything after handover (the defects liability period and its helpdesk, the final account, the last retention release and the bond return) are outside the platform for now (L-042, L-049). Nothing in this spec depends on them.

| Party | What they get | Measurable outcome (R1 pilot target, to be baselined) |
| --- | --- | --- |
| Owner / developer (client) | One live view of every permit, NOC, submittal and RFI awaiting a decision, and a "ball in court" view that shows who is holding things up | Items waiting on the developer have an owner and due date (100%). Weekly overdue-items report needs no manual assembly |
| Consultant / PMC | A single review queue with review codes, SLA timers and a complete audit trail, instead of email and transmittal sheets | Consultant review SLA breaches visible per reviewer. Zero submittals reviewed against a superseded revision |
| Main contractor | Permit tracking with expiry alerts, a drawing register that always shows the current revision, and fast submission of submittals, RFIs and letters | No permit expires unnoticed (alert sent at every configured offset). Time to find the current drawing is under 30 seconds (measured in the pilot) |
| Subcontractor | No user (L-061). The main contractor enters and submits its documents and names it on each | Every record from a subcontractor names it, and the register filters by it |
| Authorities (indirect) | Not users. Their permits, comments, fees and expiry dates are tracked | Every government submission has a reference, cycle number, receipt and outcome on record |

Out of scope for this spec: payment certificates and variations (spec 05, `contracts`), schedule logic (spec 03), inspection requests WIR and MIR (spec 04), and procurement orders (spec 06, `supply-chain`). This spec defines the links to them.

## 2. Scope by release

Requirement IDs follow `docs/product/modules/TEMPLATE.md`. Releases follow the table in `docs/product/VISION.md`: document control and the NOC tracker are R1. BIM viewing and clash tracking come later (see §13 for the proposed split).

| Capability | Blueprint ref (BP-x.y.z) / Upgrade | Release (R1–R5) | Notes |
| --- | --- | --- | --- |
| Dubai authority and portal catalogue: DM, DDA, Trakhees (PCFC), Dubai South, Meydan, Nakheel and Emaar master-developer NOCs | BP-3.1.1 | R1 | Rule-pack data (ADR-0006). Master-developer NOCs are tenant-defined authorities, not statutory. R1 pilot emirate |
| Abu Dhabi authority catalogue: DMT, ADM, Al Ain Municipality, Al Dhafra, Aldar and Modon master-developer NOCs | BP-3.1.2 | R1 | Data entry in the rule-pack model from day one. Seeded and verified before the first Abu Dhabi customer |
| Sharjah and Northern Emirates catalogue: SM, Sharjah Town Planning, Ajman, RAK, Fujairah, UAQ municipalities | BP-3.1.3 | R1 | Same model. Seeding order follows customer demand |
| Utility authorities: DEWA, ADDC and AADC (now TAQA Distribution), SEWA, EtihadWE | BP-3.2.1 | R1 | See §7 for the ADDC and AADC naming change |
| Roads, transport and aviation: RTA, ITC (Abu Dhabi Mobility), DCAA and GCAA (crane and building-height clearances) | BP-3.2.2 | R1 | Crane-height and obstacle NOCs have their own template. ITC is catalogued separately with an optional parent authority (DMT), see UR-24 |
| Telecom NOCs: e& and du | BP-3.2.3 | R1 | Includes infrastructure-diversion and building-connection NOCs |
| Fire and life safety: DCD, ADCD, Sharjah Civil Defence, covering drawing approvals, material listings, periodic inspections and the final fire safety certificate | BP-3.2.4 | R1 | Material-listing evidence links to submittals |
| District cooling and gas: Empower, Tabreed, Emicool, Lootah BCGas, ADNOC Distribution | BP-3.2.5 | R1 | Tenant-extensible provider list |
| Permit stage-gate templates: soil investigation, shoring and piling, enabling works, main building permit, structural modification, utility connections, BCC | BP-3.3.1 | R1 | Configurable templates per emirate, authority and project type |
| Permit tracking fields: submission reference, portal, submission date, reviewer comments, resubmission cycle, government fee receipt, approval issue date, permit expiry date with renewal alerts | BP-3.3.2 | R1 | Expiry alerts at configurable offsets |
| Obtaining organisation: every permit, NOC and certificate records `obtained_by`. The consultant obtains design-stage approvals and the contractor construction-stage ones | L-045 (research `uae-approvals-and-inspections.md`, implication 3) | R1 | Replaces "the contractor PRO records everything" in §5.1. Rules R-41 and R-42 |
| Mandatory items per emirate, project type and stage, as rule-pack data. A missing mandatory item blocks the stage gate | ADR-0006 (research `uae-approvals-and-inspections.md`, implication 4) | R1 | Rule R-43. The design is `docs/design/authority-approvals-and-inspections.md` (branch `claude/p4-design-authority-approvals`, not yet on main) |
| Document-controller chain: a subcontractor's documents reach the consultant only through the main contractor, which enters them (L-061), and no document controller receives contract documents with money | L-039, L-061 (research `uae-g10-project-organisation.md`, implication 8) | R1 | Rules R-44 and R-45 |
| Tender stage: the register carries an "issued for tender" revision status for the consultant's tender drawings, specifications and documents | L-049 | R1 | Rule R-46. The tender design (packages, bidders, bids) is `docs/design/tender.md` (not yet on main). Bids and prices are not in this spec |
| CDE status containers: WIP, Shared, Published, Archived | BP-4.1.1 | R1 | ISO 19650 names. Built on the platform `documents` module (ADR-0007) |
| Revision control: auto numbering (`Rev 00`, `Rev 01`, `Rev A`), superseded watermarking | BP-4.1.2 | R1 | Revision scheme configurable per project |
| Redline markup tools | BP-4.1.2 | R1 | Basic PDF markup layers on web. Advanced tooling R2 |
| Drawing registers: concept, schematic, detailed design, IFC, shop drawings, as-built | BP-4.1.3 | R1 | Register is the controlled list of sheets and their current revision |
| BIM: external IFC, Revit and Navisworks viewer links | BP-4.1.4 | R1 | Link record only. No embedded viewer in R1 |
| BIM: embedded IFC viewer, model-to-record linking, clash-issue tracking | BP-4.1.4 | R3 | Proposed. Needs viewer licensing decision (§13) |
| BIM: 4D and 5D quantity extraction | BP-4.1.4 | R4 | Depends on schedule (R2) and BOQ (R2). Proposed |
| Material submittals (MAS): datasheets, compliance statements, country of origin, samples log, approval status A, B, C, D | BP-4.2.1 | R1 | Review codes in §5.3 |
| Shop drawings by trade: architectural, structural, HVAC, electrical, plumbing, ELV, facade, linked to procurement and site execution | BP-4.2.2 | R1 | R1 links are manual. Schedule-derived dates arrive with spec 03 in R2, procurement gating with spec 06 `supply-chain` in R3 (event E-10) |
| Method statements and RAMS required before high-risk or specialised activity | BP-4.2.3 | R1 | Hold flag on the linked activity. Permit-to-work enforcement is R2 (U-21) |
| RFIs with SLA countdown timers (for example 7 or 14 days) and critical-path flag | BP-4.2.4 | R1 | Manual critical-path flag in R1. Automatic from the schedule in R2 |
| Engineer's instructions, Architect's instructions, site memos, formal letters with transmittal receipts | BP-4.2.5 | R1 | Includes receipt acknowledgement |
| Drawing pins carried forward across revisions | U-05 | R1 | RFIs, NCRs, snags, observations and photos are pinned |
| QR currency check on printed drawings | U-06 | R1 | Signed-in feature. A scan asks for sign-in, then shows Current, Superseded by X, Withdrawn or Archived only if the policy service allows the user to view the drawing. No public status page (owner ruling 2026-12-07, ADR-0010) |
| Transmittals with receipt acknowledgement | BP-4.2.5, U-08 | R1 | Internal and external |
| Automatic transmittal on every hand-off between organisations | U-43 | R1 | Submit, forward, return with a review code, issue for construction. The document controller's manual transmittal stays for ad hoc sends |
| Review stamp with the code on the reviewed PDF | U-47 | R1 | Same stamp configuration as the company stamp |
| Specification sections in the same review chain, with a section register | U-48a | R1 | Spec sections carry no price |
| Pre-submission rule checks, no AI | U-49a | R1 | Title block, revision scheme, file name, stamp. Each `block` or `warn` per project |
| Secure external transmittal links for occasional recipients | U-08 | R1 | Expiring, revocable, audited |
| Configurable numbering conventions per project | Supports BP-4.1.2, BP-4.2.4, BP-4.2.5 | R1 | Not a blueprint bullet. Needed for every document type here |
| Approval chains: contractor submits, consultant reviews, developer approves where required | U-03 (uses platform engine) | R1 | Engine is owned by spec 01 |
| Basic signatures on approvals and letters | U-14 | R1 | UAE PASS signing is R4 |

## 3. Users, roles and permissions

Permissions follow ADR-0005 (L-026): **RBAC** grants the action, **ABAC** narrows the scope. Labourers are not users. The permission catalogue entries below use the `resource:action` form and are registered with spec 01.

### 3.1 Roles used by this module

Default role templates per party (tenants can customise them):

| Party | Roles |
| --- | --- |
| Owner / developer | Development manager, project director, developer's representative, document controller |
| Consultant / PMC | Project manager, discipline engineer (architect, structural, MEP and so on), resident engineer, document controller, approvals coordinator (obtains design-stage permits and NOCs) |
| Main contractor | Project manager, site engineer, document controller, permits liaison (PRO), planner, procurement officer |
| MEP consultant (appointed directly by the owner) | The Consultant / PMC roles, for the MEP disciplines. It reviews MEP submissions on the same footing as the main consultant (L-045) |
| MEP contractor (appointed directly by the owner) | The Main contractor roles. It is a main contractor in its own right, not a subcontractor, and its subcontractors report to it (L-045, R-44) |

### 3.2 Action matrix

Legend: **C** create, **V** view, **E** edit own draft, **S** submit or issue, **R** review and comment, **A** approve or reject (apply a review code), **X** close or void, **P** export. A dash means no access. "Scoped" means the ABAC conditions in §3.3 narrow it.

| Resource | Developer | Consultant / PMC | Contractor | Scope level |
| --- | --- | --- | --- | --- |
| `permit` (authority permit, NOC and certificate record) | V, A (owner sign-off step before submission, only where the gate template requires it). C, E, S, X where the developer is `obtained_by` | V, R. C, E, S, X, P where the consultant is `obtained_by` (design-stage approvals) | V. C, E, S, X, P where the contractor is `obtained_by` (construction-stage approvals) | Project. Recording a submission or an outcome needs `obtained_by` to be the actor's organisation (R-41) |
| `permit_fee` | V | V | C, E | Project, sensitivity: commercial |
| `authority` catalogue (rule pack) | V | V | V | Platform-wide, read-only for tenants |
| `authority` custom (master developer, private) | C, E (own org) | C, E (own org) | C, E (own org) | Organisation |
| `drawing` register entry | V, P | C, E, S (publish), X, P | C, E, V | Project |
| `document_version` WIP container | — | V, E (own org) | V, E (own org) | Organisation |
| `document_version` Shared | V | V, R | V, R | Project |
| `document_version` Published | V | V, S | V | Project |
| `submittal` (MAS, shop drawing, MS and RAMS) | V, A (where chain requires) | V, R, A | C, E, S, X | Project, discipline |
| `rfi` | V, A (where the developer is the responder) | V, R (answer), X | C, E, S, X | Project, discipline |
| `instruction` (EI and AI) | V, S (developer-issued if configured) | C, E, S, X | V, R (acknowledge, respond) | Project |
| `site_memo` | V | C, E, S | C, E, S | Project |
| `letter` (formal and contractual) | C, E, S | C, E, S | C, E, S | Organisation (author), project (recipient) |
| `transmittal` | C, S | C, S | C, S | Organisation (sender) |
| `portal_link:create` | C, S | C, S | C, S | Organisation |
| `drawing_pin` | C, V | C, V | C, V | Project, location |
| `qr_code:scan` (currency check) | Signed-in, with the same scope as `drawing:view` | Same | Same | Project, discipline, location. Decided by the policy service. A signed-out scan gets a sign-in prompt only |
| `qr_code:generate`, `qr_code:revoke` | Per spec 01 role templates | Per spec 01 role templates | Per spec 01 role templates | Project |
| `bim_link` | V | C, E | C, E, V | Project |
| `numbering_scheme` | — | — | C, E (host org admin) | Project (project admin) |

### 3.3 Attribute conditions (ABAC)

| Attribute | Effect in this module |
| --- | --- |
| Project membership | No access to any record of a project the user has not joined |
| Organisation / party | A subcontractor sees only submittals, RFIs and drawings addressed to or issued by its organisation. WIP documents are visible only to the owning organisation |
| Discipline / trade | A reviewer can act on submittals whose discipline is in the reviewer's discipline list (an MEP engineer reviews MEP items) |
| Location scope | Users assigned to Tower B see and act on Tower B drawings, pins and RFIs. Project-wide roles are unconstrained |
| Record ownership | Only the author edits a draft. Only the assigned reviewer reviews an item |
| Workflow state | `submittal:review` is allowed only when the item is `In review` and the user is the assigned reviewer or delegate. `document:edit` is blocked once Published |
| Sensitivity | Fee amounts and commercial attachments are hidden from users without `noc:view_fee`. Documents carry a sensitivity level that caps what can go on an external link |

Every grant, denial of sensitive data and approval writes to the audit log (ADR-0005).

## 4. Domain model

All tables are tenant-owned (`tenant_id`, RLS, ADR-0005). The **host organisation** is the tenant that hosts the project. Other parties are participants with their own organisation id. Files are never stored in these tables: they are referenced through the platform attachment link (ADR-0007).

### 4.1 Entities

| Entity | Key fields | Identifier / numbering | Notes |
| --- | --- | --- | --- |
| `authority` | key, names (en, ar), aliases, parent authority (optional), emirate, type (municipality, utility, civil defence, aviation, telecom, roads, cooling, master developer), portal name, portal URL, active period, source URL, date verified | Rule-pack key, for example `dxb.dm` | Statutory ones come from the rule pack. Tenants add private ones (master developers) |
| `authority_service` | authority, service key, name, stage-gate kind, typical inputs, expected duration (if sourced), validity period (if sourced) | `dxb.dm.building_permit` | Rule-pack data with source. Missing values stay empty, never guessed |
| `permit_template` | name, emirate, project type, ordered gate definitions, prerequisites, default `obtained_by` party per gate, mandatory-item list from the rule pack (R-43), required document checklist | Tenant or system template | Versioned. A project copies a template |
| `permit` | project, authority, service, gate, host org, responsible org, `obtained_by` organisation (the applicant, R-41), status, plot or building location, owner user, current cycle, issue date, expiry date, authority reference | `PRM-<project>-<seq>` | One record per application to one authority. Takes attachments, links, location |
| `permit_gate` | permit group, gate key, order, status, work-start hold flag | Child of a project permit plan | Gate N+1 can depend on gate N |
| `permit_submission` | permit, cycle number, submitted date, portal, authority submission reference, submitted by, outcome, outcome date, authority comments (text and attachment) | `PRM-…-C<cycle>` | One row per submission or resubmission |
| `permit_fee` | permit, `amount_minor` (integer minor units), `currency` (AED by default), receipt number, paid date, paid by organisation, reimbursable flag | Child of permit | Amount is sensitive. Publishes `permit_fee.paid` (E-17). Spec 07 adds source type `PERMIT_FEE` to `actual_cost` (G-17), R4 |
| `permit_alert_rule` | permit or template, offsets in days, recipients, escalation | Child | Defaults in R-9 |
| `numbering_scheme` | project, record type, pattern, sequence scope, padding, reset rule | Project-level config | See §4.2 |
| `drawing` | project, drawing number, title, discipline, type (concept, schematic, detailed design, IFC, shop drawing, as-built), phase, location scope, originator org, current revision id | Scheme default `<PROJ>-<ORG>-<DISC>-<TYPE>-<SEQ>` | The register row. Number is unique per project |
| `drawing_revision` | drawing, revision code, status container, suitability or status code, issue date, issued by, supersedes, document version id, reason for issue | `<drawing>-<REV>` | Append-only. The file is a `document_version` (ADR-0007) |
| `document` / `document_version` | See ADR-0007 | Platform-owned | Document control adds status container and revision code |
| `markup_layer` | document version, author, annotations, created at | Child | Redlines are separate layers, never changes to the original |
| `transmittal` | origin (automatic, from list, manual), trigger, project, from org, to parties, purpose (for information, for approval, for construction, for record), items, issued at, response required by | `TMT-<project>-<seq>` | Immutable once issued. Receipt tracked per recipient. The weekly minutes distribution (spec 03) is a transmittal with purpose "for information" (glossary C-22) |
| `transmittal_item` | transmittal, record type and id, document version id, revision | Child | Records exactly the version sent |
| `transmittal_receipt` | transmittal, recipient, sent at, delivered at, first viewed at, acknowledged at, acknowledged by | Child | Server timestamps |
| `external_link` | transmittal, recipient email, token hash, expiry, passcode flag, max downloads, revoked at | Child | Token stored hashed. See §5.5 |
| `submittal` | project, kind (MAS, shop drawing, MS, RAMS), work package (`wbs_node_id` of type package), discipline, spec section, title, contractor org, subcontractor org (optional), status, current revision, required-on-site date, linked procurement ref, linked activity (`wbs_node_id` in R1, optional `schedule_activity_id` from R2) | `SUB-<project>-<kind>-<seq>` | Takes attachments, links, location |
| `submittal_revision` | submittal, revision number, submitted at, documents, compliance statement, country of origin, sample log | `…-R<n>` | One per resubmission |
| `submittal_review` | submittal revision, step, reviewer, organisation, review code (A, B, C, D), comments, reviewed at, signature | Child | One row per review step |
| `rfi` | project, subject, question, discipline, location, raised by, addressed to (org and role), response due date, SLA days and basis, critical-path flag, cost-impact flag, time-impact flag, status | `RFI-<project>-<seq>` | Takes attachments, links, location, pins |
| `rfi_response` | rfi, responder, answer text, attachments, responded at, accepted or not | Child | Re-open creates a new response |
| `instruction` | project, kind (EI, AI), issued by, addressed to, subject, content, effect flags (cost, time, scope), response due date, status | `EI-<project>-<seq>` / `AI-<project>-<seq>` | Cost or time effect flag creates a link to a variation in R2 |
| `site_memo` | project, from, to, subject, body | `MEMO-<project>-<seq>` | Informal. Not a contractual notice unless converted |
| `letter` | project, from org, to org, subject, body, contractual notice flag, notice clause reference, `contract_notice_id` (set from spec 05 `contracts` after event E-15), response due date, reply-to letter | `LTR-<project>-<org>-<seq>` | Bilingual output (principle 6) |
| `drawing_pin` | project, `drawing_id` (stable across revisions), `created_on_revision_id`, anchor x and y as fractions of sheet size, carried flag, linked record type and id | `PIN-<project>-<seq>` | Owned by this spec (glossary C-3). Spec 01 `location_ref` holds `drawing_pin_id`. See R-32 and R-33 |
| `qr_token` | `drawing_revision_id`, `token_hash` (SHA-256, unique index), `key_id`, class marker, created at, `revoked_at` | Token shown once at print time, never stored in clear | Resolves only for a signed-in user the policy service allows. A reprint issues a new token for the same drawing revision and old tokens keep resolving. Revocable with `qr_code:revoke`. Format per ADR-0010 D2 |
| `bim_link` | project, model name, discipline, format (IFC, Revit, Navisworks), URL or document id, version, federated model flag | Child of project | R1 stores a link. R3 adds embedded viewing |
| `clash_issue` | project, model, element ids A and B, severity, status, assigned to, pin or viewpoint | `CLH-<project>-<seq>` | R3 |

### 4.2 Numbering conventions

Numbering is configured per project and per record type by the project administrator (permission `drawing:manage_register`). Defaults are provided and may be changed until the first number of that type is issued. After that, a change applies only to new numbers.

| Token | Meaning | Example |
| --- | --- | --- |
| `{PROJ}` | Project code | `AZR` |
| `{ORG}` | Originator organisation code | `MEC` |
| `{DISC}` | Discipline code | `ARC`, `STR`, `MEP` |
| `{TYPE}` | Record or drawing type code | `DWG`, `RFI`, `MAS` |
| `{ZONE}` | Zone or building code | `TWB` |
| `{LEVEL}` | Level or floor code | `L03` |
| `{SEQ:n}` | Sequence, zero-padded to n digits | `{SEQ:4}` gives `0042` |
| `{YY}` | Two-digit year | `26` |
| `{YYYY}` | Four-digit year | `2026` |
| `{REV}` | Revision code (drawings only) | `C01` |

Rules for numbering:

- A project that follows the ISO 19650 field order writes `{PROJ}-{ORG}-{ZONE}-{LEVEL}-{TYPE}-{DISC}-{SEQ:4}`. Zone and level are printed for drawings and submittals only. For a record that spans several, or has none, the module supplies the project's own placeholder code (ISO 19650 uses `ZZ` and `XX`).
- The year is the year in Asia/Dubai when the number is issued. A new year does not restart the sequence.

- The sequence scope is configurable: per project and type, or per project, type and discipline, or per originator organisation.
- A number is assigned when the record is issued, not when a draft is created. Drafts show a temporary id.
- Numbers are unique within scope. A voided record keeps its number and is marked void. Numbers are never reused.
- Allocation is atomic (row lock on the counter), so two users submitting at the same moment never get the same number.
- Default patterns: `RFI-{PROJ}-{SEQ:4}`, `SUB-{PROJ}-{TYPE}-{SEQ:4}`, `TMT-{PROJ}-{SEQ:4}`, `LTR-{PROJ}-{ORG}-{SEQ:4}`, `EI-{PROJ}-{SEQ:4}`, `AI-{PROJ}-{SEQ:4}`, `MEMO-{PROJ}-{SEQ:4}`, drawing `{PROJ}-{ORG}-{DISC}-{TYPE}-{SEQ:4}`.
- Drawing numbers can also be imported unchanged from the design team, when the project uses the consultant's scheme (a project-level option).

### 4.3 Attachments, links, location and audit (VISION principles 1–4)

| Entity | Attachments | Links (both directions) | Location | Audit |
| --- | --- | --- | --- | --- |
| `permit`, `permit_submission` | Yes (application, comments letter, fee receipt, certificate) | Yes (to drawings, submittals, work activities, DSR constraints later) | Plot, zone, building | Yes |
| `drawing_revision`, `document_version` | The file itself, plus markup layers | Yes (RFIs, submittals, NCRs, pins) | Zone, building, floor | Yes, including every view and download of Published and Shared files |
| `submittal`, `submittal_revision` | Yes (datasheets, samples photos, test reports) | Yes (drawings, specs, PO and schedule refs, permits for material listing) | Zone, building, floor | Yes |
| `rfi`, `rfi_response` | Yes | Yes (drawings, submittals, delay events later) | Yes, and drawing pin | Yes |
| `instruction`, `site_memo`, `letter` | Yes | Yes (RFIs, variations later, meeting items) | Optional | Yes |
| `transmittal` | Items are references to versions | Yes | N/A | Yes, including every external-link access |
| `drawing_pin` | Photos and notes through the pinned record | The pinned record | The pin is the location | Yes |
| `bim_link`, `clash_issue` | Yes | Yes | Yes | Yes |

## 5. Workflows and states

All workflows run on the platform approval engine (U-03, spec 01). Roles below are the default templates. SLA durations are product defaults, configurable per project, and are not statutory. Where a state change writes to the audit log, the entry records user, organisation, device, timestamp, from and to state, and the document or record version seen.

### 5.1 Permit and NOC lifecycle

**Applicant (R-41).** In this section the *applicant* is the permits liaison of the organisation named in `obtained_by`: the contractor's PRO for construction-stage permits, the consultant's approvals coordinator for design-stage ones. "Applicant's PM" is that organisation's project manager. The workflow is the same whoever the applicant is.

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Preparing: Applicant creates from template
    Preparing --> Awaiting_owner_signoff: Applicant sends for sign-off (gate needs developer authorisation)
    Awaiting_owner_signoff --> Preparing: Developer representative returns with comments
    Awaiting_owner_signoff --> Ready_to_submit: Developer representative approves via approval engine
    Preparing --> Ready_to_submit: Applicant confirms (no owner sign-off required)
    Ready_to_submit --> Submitted: Applicant submits to authority (cycle 1)
    Submitted --> Under_review: Applicant records authority acknowledgement
    Under_review --> Comments_received: Applicant records authority comments
    Comments_received --> Preparing: Applicant starts resubmission (cycle n+1)
    Under_review --> Approved: Applicant records approval and issue date
    Under_review --> Rejected: Applicant records rejection
    Rejected --> Preparing: Applicant starts new application cycle
    Approved --> Active: Fee receipt attached, certificate attached
    Active --> Expiring: System at alert offset
    Expiring --> Expired: System at expiry date
    Active --> Superseded: System when linked renewal permit becomes Active
    Expiring --> Superseded: System when linked renewal permit becomes Active
    Expired --> Superseded: System when linked renewal permit becomes Active
    Active --> Closed: Applicant closes, work complete, BCC issued
    Preparing --> Cancelled: Contractor PM cancels with reason
    Closed --> [*]
    Cancelled --> [*]
    Superseded --> [*]
```

Renewal is **not** a state of the original permit. From an Active, Expiring or Expired permit the applicant runs the action "Open renewal", which creates a new linked `permit` record (R-12) in Draft, with `renews_permit_id` pointing at the original. The new permit runs this same lifecycle from the start. When it becomes Active, the system moves the original to Superseded (original expiry date, history and attachments unchanged) and copies the open links to the new permit. If the renewal is rejected or cancelled, the original keeps its state (Expiring or Expired).

| Transition | Allowed role | SLA clock and escalation | Notifications | Audit writes |
| --- | --- | --- | --- | --- |
| Preparing to Awaiting owner sign-off | Applicant | Sign-off due date default 3 working days. Breach notifies the developer's project director | Developer representative | Package version sent for sign-off |
| Awaiting owner sign-off to Ready to submit | Developer representative (`noc:approve`, scoped to the gate and project) | Same | Applicant, consultant | Approval record from the platform approval engine, signature (U-14) |
| Awaiting owner sign-off to Preparing | Developer representative | None | Applicant | Return comments |
| Preparing to Ready to submit | Applicant | Only when the gate template does not require owner sign-off | None | Confirmation |
| Ready to submit to Submitted | Applicant, applicant's PM | Internal prepare-by date per gate. Overdue goes to the applicant's PM | Consultant and developer reps (information) | Authority, portal, submission reference, cycle, document versions submitted |
| Submitted to Under review | Applicant | None | None | Authority acknowledgement reference |
| Under review to Comments received | Applicant | Resubmission due date set by the applicant (default 5 working days). Overdue goes to PM then developer rep | Consultant (to address design comments), developer rep | Comments text and attachment, cycle |
| Comments received to Preparing | Applicant | Same as above | Assigned design owner | New cycle number |
| Under review to Approved | Applicant, with the issue date taken from the authority document. The authority is the approver. This is a recording step, not a developer approval | None | All project parties with `noc:view` | Issue date, expiry date, authority reference, certificate version |
| Approved to Active | Applicant | Fee receipt and certificate required (R-6) | None | Receipt id |
| Active to Expiring | System | Alert offsets per R-9 | Owner, Applicant, PM. Escalates to developer rep at the final offset | Alert sent record |
| Expiring to Expired | System | At the expiry date. Linked active work flagged (R-10) | PM, developer rep, consultant resident engineer | Expiry event |
| Open renewal (action) | Applicant | Renewal target date default 30 days before expiry (R-9 offsets apply) | Owner, PM | New permit id, `renews_permit_id` |
| Active, Expiring or Expired to Superseded | System, when the renewal permit becomes Active | None | Owner, Applicant, PM, developer rep | Successor permit id, original expiry kept, links copied |

A permit's **ball in court** is the party that must act: applicant (preparing or resubmitting), authority (submitted, under review), design owner (comments). Authority time is shown separately from our time, so delay reports are factual.

### 5.2 CDE status containers and revisions

```mermaid
stateDiagram-v2
    [*] --> WIP
    WIP --> Shared: Author org document controller shares for coordination
    Shared --> WIP: Author org withdraws for rework
    Shared --> Published: Authorised issuer publishes (consultant, or contractor for shop drawings)
    Published --> Archived: Superseded by a new published revision
    Published --> Archived: Project closeout, no superseding revision
    Archived --> [*]
```

| Rule | Detail |
| --- | --- |
| WIP | Visible only to the owning organisation. Editable. Never to be used on site |
| Shared | Visible to project parties in scope for coordination and comment. Not for construction |
| Published | Issued for the stated purpose (for example IFC, or "issued for tender" for the consultant's tender package, R-46). Immutable. Shown as current in the register |
| Archived | Superseded or closed. Kept and retrievable. Watermarked SUPERSEDED (naming the superseding revision) when archived by a new revision, or ARCHIVED, PROJECT CLOSED with the closeout date when archived at project closeout |
| Publish authority | Consultant document controller (design drawings). Contractor document controller (shop drawings and as-builts, after approval). Role `drawing:publish` |
| Publish effect | Previous Published revision of the same drawing moves to Archived in the same transaction (R-17). Users with open items on the old revision are notified |
| Audit | Container change, revision code, who, when, reason for issue, and the transmittal that carried it |

### 5.3 Submittals: MAS, shop drawings, MS and RAMS

Review codes (blueprint): **A** Approved. **B** Approved with comments. **C** Revise and resubmit. **D** Rejected.

```mermaid
stateDiagram-v2
    state fork_review <<fork>>
    state join_review <<join>>
    [*] --> Draft
    Draft --> Submitted: Contractor submits
    Submitted --> Contractor_check: Contractor document controller checks completeness
    Contractor_check --> Returned_incomplete: Contractor rejects the package
    Returned_incomplete --> Draft: Main contractor revises
    Contractor_check --> In_review: Forward to consultant (MAS and shop drawings)
    Contractor_check --> fork_review: Forward to consultant and HSE reviewer (MS and RAMS)
    fork_review --> Consultant_review
    fork_review --> HSE_review
    Consultant_review --> join_review: Consultant reviewer records code
    HSE_review --> join_review: HSE reviewer records code
    join_review --> Review_A: Worst code is A
    join_review --> Review_B: Worst code is B
    join_review --> Review_C: Worst code is C
    join_review --> Review_D: Worst code is D
    In_review --> Review_A: Consultant reviewer codes A
    In_review --> Review_B: Consultant reviewer codes B
    In_review --> Review_C: Consultant reviewer codes C
    In_review --> Review_D: Consultant reviewer codes D
    Review_B --> B_acknowledged: Contractor acknowledges comments
    Review_B --> Draft: Contractor resubmits for record (project setting)
    B_acknowledged --> Developer_approval: Chain requires developer
    B_acknowledged --> Closed_approved: No developer step
    Review_A --> Developer_approval: Chain requires developer
    Review_A --> Closed_approved: No developer step
    Developer_approval --> Closed_approved: Developer approves
    Developer_approval --> Review_C: Developer rejects with comments
    Review_C --> Draft: Contractor resubmits new revision
    Review_D --> Draft: Contractor resubmits as new proposal
    Closed_approved --> [*]
```

| Transition | Allowed role | SLA (default) and escalation | Notifications |
| --- | --- | --- | --- |
| Draft to Submitted | Main contractor site engineer or document controller | None | Consultant document controller, contractor document controller |
| Contractor check | Contractor document controller | 2 working days. Overdue goes to the contractor PM | The contractor's preparer on return |
| In review | Assigned consultant reviewer (discipline match) | 14 calendar days for MAS and shop drawings, 7 for MS and RAMS (project setting, contract-driven). 80% elapsed warns the reviewer. Breach notifies resident engineer, then consultant PM | Reviewer assigned and reminded. Contractor sees the countdown |
| B acknowledged | Contractor site engineer or document controller | 3 working days default. Breach notifies the contractor PM | Consultant reviewer |
| Developer approval | Developer representative | 7 calendar days default. Breach notifies the project director | Developer rep, consultant |
| Resubmission (C or D) | Contractor | Resubmission target default 7 calendar days. Linked required-on-site date shown at risk | Consultant reviewer |

Rules specific to review codes:

- **A**: work and ordering may proceed. **B**: work and ordering may proceed, comments must be incorporated, and the contractor acknowledges them. Projects can switch B to "resubmit for record" if the contract requires it.
- **C** and **D**: the linked procurement order and the linked site activity must not start (R-26). A **D** begins a new proposal. A **C** is a new revision of the same submittal.
- A submittal returning to Draft creates revision n+1 and keeps the whole review history visible.
- A multi-party chain is configured per submittal kind. Example: MAS for finishes: contractor to consultant (architect) to developer (for sample finishes), then closed. MS and RAMS: contractor to consultant and to the HSE reviewer in parallel (fork and join in the diagram). The worst code applies, in the order D, then C, then B, then A, so one reviewer's C makes the result C.

### 5.4 RFIs with SLA timers

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Open: Contractor issues
    Open --> Answered: Consultant answers
    Open --> Clarification_requested: Consultant returns for clarification (clock paused)
    Clarification_requested --> Open: Raiser replies (clock resumes)
    Answered --> Closed: Raiser accepts answer
    Answered --> Closed: System auto-closes after 5 working days
    Answered --> Open: Raiser rejects answer with reason
    Open --> Overdue: System at SLA expiry
    Overdue --> Answered: Consultant answers late
    Open --> Voided: Raiser withdraws with reason
    Clarification_requested --> Voided: Raiser withdraws with reason
    Overdue --> Voided: Raiser withdraws with reason
    Closed --> [*]
    Voided --> [*]
```

| Item | Detail |
| --- | --- |
| SLA basis | Per project, 7 or 14 days (or any number) and calendar or working days, taken from the contract. The working calendar comes from the project calendar (rule pack). Clock starts at issue and pauses only if the consultant returns the RFI for clarification and the raiser has not yet replied |
| Clarification pause | The consultant can return an RFI for clarification once per cycle with a reason. The SLA clock pauses in Clarification requested and resumes when the raiser replies. Paused time is recorded and shown, so delay reports separate it from consultant time |
| Auto-close | An Answered RFI with no accept or reject action after 5 working days is closed by the system (R-31), with a notification to the raiser and the answerer. The audit entry records the actor as System |
| Timer states | Green: under 50% used. Amber: 50% to 100%. Red: breached. Shown to every party |
| Critical-path flag | Set by the raiser when the RFI blocks work. R1: a manual flag plus the date work is blocked. R2: computed from the schedule, flagging when the blocked activity has float below a threshold. Flagged RFIs appear on the developer dashboard and in the weekly meeting agenda |
| Escalation | 80% elapsed: reminder to the answerer. Breach: notify consultant PM and developer rep. Critical-path RFI breach: also notify the contractor PM |
| Cost and time effect | The responder can flag possible cost or time impact. In R2 this creates a prompt to start a variation or notice (spec 05 `contracts`, event E-12). The flag is a record of the response, not a claim |
| Notifications | In-app and email in R1 (U-09). WhatsApp in R2 |
| Audit | Issue, assignment, answer text and version, acceptance or rejection reason, SLA state transitions |

### 5.5 Instructions, memos, letters and transmittals

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Issued: Author issues with transmittal
    Issued --> Delivered: System records delivery
    Delivered --> Acknowledged: Recipient acknowledges receipt
    Delivered --> Unacknowledged: System at ack due time
    Unacknowledged --> Acknowledged: Recipient acknowledges
    Acknowledged --> Responded: Recipient replies or acts
    Responded --> Closed: Author closes
    Acknowledged --> Closed: No response required
    Closed --> [*]
```

| Item | Detail |
| --- | --- |
| Instruction (EI, AI) | Issued by the consultant, or by the developer when the contract says so. The contractor acknowledges receipt, then states cost or time effect (flags) within the contract notice period set on the project. In R2 the flag becomes a variation or notice record (spec 05 `contracts`, event E-14) |
| Site memo | Informal site communication. Can be converted into a letter or instruction. Not a contractual notice |
| Formal letter | Contractual notice flag and clause reference are optional fields. R1 records the response-due date manually. Automatic notice deadlines come with the contracts module in R2 |
| Acknowledgement due | Default 2 working days after delivery. Breach notifies the author and escalates to the author's PM |
| Receipt | `sent_at`, `delivered_at`, `first_viewed_at` and `acknowledged_at` are server-side timestamps and are never editable. The acknowledgement carries the recipient's signature (U-14 basic) |
| Document-controller chain | A subcontractor's document is entered by the main contractor (L-061), checked by its document controller and forwarded under the main contractor's stamp. The consultant receives only that forwarded transmittal (R-44) |
| Transmittal | An immutable list of document versions with purpose, sent from one organisation to one or more recipients. Issuing a transmittal is the only way to formally issue a controlled document to another organisation |
| Automatic transmittal (U-43) | The system creates it, already issued, each time a document or submittal passes between organisations: on submit, on forward by the main contractor, on return with a review code, and on issue for construction. It has a number, the sender and recipient organisations, the exact document revisions, the purpose and a link to the workflow step. It starts no acknowledgement and sends no notification of its own. The document controller's manual and from-list transmittals stay for ad hoc sends, and both appear in one register |

**Secure external transmittal links** (U-08) are for occasional recipients with no account, such as an authority, a supplier or a neighbouring consultant:

| Control | Rule |
| --- | --- |
| Token | Random, at least 128 bits, stored only as a hash |
| Expiry | Default 14 days, hard maximum 90 days, set by the sender within the tenant policy (product defaults, configurable) |
| Access check | Optional passcode, or a one-time code sent to the recipient's email |
| Scope | Only the files in that transmittal. Only documents whose sensitivity allows external release (R-36) |
| Limits | Optional maximum number of downloads. Rate limited. Files are malware-scanned (ADR-0007) |
| Watermark | Per-recipient watermark on PDF downloads where configured |
| Revoke | The sender or project admin can revoke at any time. A revoked or expired link shows a neutral message |
| Receipt | First open and each download are logged. A button acknowledges receipt and records the time |
| Audit | Every access: timestamp, IP address, user agent, file, action |

### 5.6 Drawing pin lifecycle

| State | Meaning |
| --- | --- |
| Placed | A user placed a pin on revision X of a sheet and attached or linked a record |
| Carried | A new revision was published. The pin moved to the same coordinates on the new revision |
| Needs review | The new revision has a different sheet size or frame, or the pinned region changed enough to require a person to confirm (R-33) |
| Resolved | The linked record closed. The pin stays on the old revision as history and is hidden on current views by default |

## 6. Business rules and validations

Cross-module integrity (VISION principle 9) is marked **XM**.

### 6.1 Permits and NOCs

1. **R-1.** A permit must reference an authority from the catalogue, a service, a project location and an owner user. An authority name cannot be free text, except for tenant-defined private authorities.
2. **R-2.** Each submission to an authority is a separate `permit_submission` with a unique cycle number starting at 1. Cycles are consecutive and cannot be deleted. A resubmission cannot be created while the previous cycle has no recorded outcome.
3. **R-3.** A gate cannot reach Approved unless its prerequisite gates are Approved or Not applicable (with a reason), per the template. A gate also cannot reach Approved while a mandatory item for its stage is missing (R-43).
4. **R-4.** The approval issue date cannot be before the first submission date and cannot be in the future.
5. **R-5.** If a project has an expiry date requirement for the service (from the rule pack or the template), an Approved permit cannot become Active without an expiry date. If the authority issues no expiry, the user records "No expiry" with a reason.
6. **R-6.** A permit cannot become Active without the authority certificate attached. A fee receipt is required whenever a fee amount is recorded.
7. **R-7.** Fee `amount_minor` is a positive integer in minor units with a `currency` code, and the receipt number is unique per authority.
8. **R-8.** A permit template version is frozen when a project starts using it. Template changes do not alter existing permits.
9. **R-9.** Expiry alerts default to 60, 30, 14, 7 and 1 days before expiry (product defaults, configurable per tenant and per permit). The last alert escalates to the developer's representative.
10. **R-10.** **XM.** When a permit is Expired or Cancelled, every work activity or record linked to that permit is flagged, and the permit shows on the constraints list used by lookahead planning (spec 03). This spec registers a provider for the `ConstraintProvider` port (P-04, G-04) and publishes `permit.status_changed` (E-16).
11. **R-11.** **XM.** A work-start hold flag on a gate means the linked activities show "permit not issued". The system warns on the daily site report when work is recorded against a held activity (spec 03, event E-16).
12. **R-12.** Renewal creates a new linked permit record. The original keeps its expiry and history.
13. **R-13.** Master-developer and other private NOCs use the same lifecycle but carry no statutory validity unless the tenant enters one.
14. **R-13a.** Developer sign-off on a permit package is a separate approval step run through the platform approval engine (spec 01), never a comment. It is required only where the gate template sets "developer authorisation required". The authority's approval is recorded by the applicant (R-41) from the authority document and is not a developer approval.

### 6.2 CDE, drawings and revisions

1. **R-14.** A drawing number is unique per project (within the scheme). Duplicate numbers are rejected.
2. **R-15.** Revision codes follow the project scheme. The scheme is one of: numeric (`Rev 00`, `Rev 01`), alphabetic (`Rev A`, `Rev B`), or a preliminary-then-contract scheme (`P01`, `P02`, then `C01`, `C02`). Codes must be strictly increasing and are generated by the system, not typed.
3. **R-16.** Only the issuing organisation can create a new revision of its drawing. A new revision must cite a reason for issue.
4. **R-17.** **XM.** Publishing revision N of a drawing archives revision N-1 in the same transaction. There is never more than one Published revision per drawing. The same transaction publishes `drawing.revision_published` (E-09).
5. **R-18.** A Published revision is immutable. Corrections need a new revision.
6. **R-19.** Archived revisions download and print with a diagonal watermark. A revision archived because a newer revision was published reads SUPERSEDED and shows the superseding revision and date. A revision archived at project closeout (no superseding revision) reads ARCHIVED, PROJECT CLOSED and shows the closeout date. The stored original is not altered (ADR-0007).
7. **R-20.** Controlled print: every print of a Published drawing carries the drawing number, revision, print date and time, printing user and a QR code, with an "uncontrolled when printed" notice.
8. **R-21.** **XM.** Linked site activities, inspection requests (spec 04) and procurement lines that reference a drawing show a warning on the register and an alert to the owner when the referenced revision is superseded. A new inspection request cannot be raised against a superseded revision. Spec 04 checks this through the `DrawingCurrency.status` port (P-03), which this spec implements.
9. **R-22.** Markup layers are stored as separate versions of annotations. Original files are never modified.
10. **R-23.** The register shows, for each drawing, the status container of its latest revision, the Published revision and the date it was issued, and any open RFI or pin count.

### 6.3 Submittals and RFIs

1. **R-24.** A submittal kind has required fields: MAS needs datasheet, compliance statement and country of origin. A shop drawing needs trade and drawing reference. MS and RAMS need the activity and the hazard summary reference. Submission is blocked until required fields are filled.
2. **R-25.** A review needs a review code (A, B, C or D). C and D need comments. Only the assigned reviewer or delegate for the current step can review.
3. **R-26.** **XM.** C or D on a MAS blocks release of the linked procurement line (flag in R1, hard gate in R3). Spec 06 `supply-chain` receives event E-10 `submittal.reviewed` and keeps a `procurement_hold` on the MR and PO line (integration map G-07). C or D on a shop drawing, MS or RAMS blocks the linked site activity from being marked ready in lookahead.
4. **R-27.** **XM.** Required-on-site date is stored on each submittal. In R2 it derives from the linked schedule activity start minus procurement lead time and review SLA. A submittal that cannot meet it shows "at risk".
5. **R-28.** A submittal revision cannot be created while the previous revision is still In review.
6. **R-29.** An RFI needs a subject, question, discipline, addressee and response due date. The due date derives from the SLA setting and can be shortened but not extended by the raiser.
7. **R-30.** A critical-path RFI needs the blocked activity or description and the date the work is blocked from.
8. **R-31.** An answered RFI stays Answered until the raiser accepts or rejects. An RFI left Answered for 5 working days is auto-closed with a notification (project setting).

### 6.4 Pins, QR, transmittals, numbering

1. **R-32.** A pin is stored as x and y fractions (0 to 1) of the sheet, so it holds across rendering sizes. It records the revision on which it was placed.
2. **R-33.** When a revision is published, pins are carried to the new revision. If sheet size or aspect ratio differs, the pin status becomes Needs review and the owner is notified.
3. **R-34.** A QR token resolves only for a signed-in user. A signed-out scan shows the sign-in prompt and nothing else: no drawing number, revision, project or status. After sign-in the policy service allows the view only if the user's role and project, discipline and location scope grant `drawing:view` and `qr_code:scan` for that drawing. If allowed, the page shows the drawing revision and its status (Current, Superseded by revision X, Withdrawn, or Archived at project closeout) and opens the revision. If not allowed, the user sees a denial with no drawing data. Tokens are opaque and stored only as a SHA-256 hash, and an unknown, malformed or revoked token gets the same neutral response. A reprint issues a new token for the same revision, and old tokens keep resolving, so an old print resolves to Superseded for a signed-in user. Every scan, valid or not, is written to the access log. There is no public drawing status page (owner ruling 2026-12-07, ADR-0010).
4. **R-35.** **XM.** For a signed-in, permitted user, scanning a superseded revision shows a red banner and offers the current revision if that user may view it. If the user has an open task on that drawing, the system suggests opening the current revision. If the user may not view the current revision, only the status is shown.
5. **R-36.** A document whose sensitivity is above the external level cannot be placed on an external link. An external transmittal needs an expiry date and at least one recipient email.
6. **R-37.** An issued transmittal is immutable. A correction is a new transmittal that references the old one.
7. **R-38.** Receipt timestamps are set by the server and cannot be edited by any role.
8. **R-39.** Numbers are allocated atomically at issue and are unique per scheme scope. Voided numbers are not reused.
9. **R-40.** Every record type takes attachments, links and a location, and writes to the audit log (VISION principles 1–4). The module rejects any code path that stores a file outside the documents module.

### 6.5 Rules added for approvals by party, mandatory items, the document chain and tender

1. **R-41.** **Obtaining organisation.** Every permit, NOC and certificate has an `obtained_by` organisation. The permit template gives a default per gate: the consultant for design-stage gates (for example soil investigation, design approvals, the building-permit application) and the contractor for construction-stage gates (for example enabling works, night-work permits, utility connections). The defaults are product defaults, not statutory. The host can change `obtained_by` with a reason, and the change is audited. Only users of the `obtained_by` organisation record submissions, authority comments and outcomes. Every other party sees the record, without fees (§3.2).
2. **R-42.** A permit that moves from design stage to construction stage keeps its history. A renewal (R-12) starts with the `obtained_by` of the original, and the host can hand it over to the contractor with a reason.
3. **R-43.** **XM.** **Mandatory items.** The rule pack (ADR-0006) marks each authority service, NOC or certificate as mandatory per emirate, project type and stage, as effective-dated data with a source. A mandatory item with no Approved or Active record shows as Missing on dashboards and blocks the stage gate it belongs to (R-3). The host can mark an item Not applicable only with a reason and a second approval, both audited. An item whose source is UNVERIFIED cannot be seeded as mandatory (§7 seeding rule): it shows as "to be confirmed" and never blocks. The design is `docs/design/authority-approvals-and-inspections.md`; spec 04 calls this gate for the Taking-Over Certificate request (spec 04 R-45).
4. **R-44.** **Document-controller chain.** A subcontractor's documents reach the consultant only through the main contractor. The subcontractor has no login (L-061): the main contractor's team enters the document, names the subcontractor as originator and submits it to the main contractor's document controller, who reviews and forwards under the main contractor's stamp (L-041). The subcontractor's own stamp is part of the uploaded file. The consultant's inbox and register show the main contractor as the sender, and the subcontractor only as the originator named on the forwarded transmittal. A contractor appointed directly by the developer (for example an MEP contractor) is a main contractor in its own right and sends to the consultant directly. The same chain applies below it. A consultant appointed directly by the developer (for example an MEP consultant) receives submissions for its own disciplines like the main consultant, and the main contractor and the MEP contractor each send to the consultant of the matching discipline (L-045).
5. **R-45.** **Contract documents with money.** The document-controller role, in any organisation, gives no access to contract documents that carry money (contract sums, priced BOQs, payment certificates, variation valuations, subcontract prices). Those documents belong to the contract scope of spec 05 (L-039) and need the commercial permission. A transmittal that includes one cannot be issued to a recipient without that permission.
6. **R-46.** **Issued for tender.** The consultant's tender drawings, specifications and documents are published with the revision status "issued for tender". Such a revision is immutable, an addendum is a new revision, and the status is superseded by "issued for construction" at award. Invited bidders see only the revisions of their own tender package, never WIP or Shared documents. The tender package, bidders, clarifications and bids are designed in `docs/design/tender.md`.
7. **R-47.** **Review against the authority-approved drawings (L-045).** The consultant reviews a contractor's drawing, specification or submittal against the authority-approved (stamped) baseline drawings. The register marks which published revisions carry the authority approval, linked to the permit record (§5.1). Each review records the authority-approved revision it was checked against, and the review form shows that reference beside the submission. If the discipline has no authority-approved baseline yet, the form shows "no authority-approved baseline" and the reviewer must acknowledge it. A review code A or B on a submission that departs from the approved drawing needs the departure recorded as a deviation (spec 04 NCR and the deviation register).

## 7. UAE regulatory rules

This module tracks **authority processes**; it does not define the law. Authority names, portals, stage lists and validity periods are rule-pack data (ADR-0006), versioned with a source URL and date verified. Statutory parameters are not editable by tenants.

Verification basis, checked on **2026-12-07** (the date this spec was written):

- **VERIFIED**: the official page was fetched and read in full for the cited fact.
- **PARTIAL**: found by web search on an official domain, or in the search engine's excerpt, but the page was not fetched. Re-fetch before seeding a rule pack.
- **UNVERIFIED**: not confirmed from an official source. Never seed as a value.

| # | Jurisdiction | Rule or fact | Parameter | Official source | Date verified | Status | Rule pack? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| UR-1 | DXB | Approved engineering drawings validity can be extended within 1 working day if the building permit is not issued within 9 months | 9 months, 1 working day | <https://www.dm.gov.ae/dubai-municipality-services/> | 2026-12-07 | VERIFIED | Yes (`dxb.dm.drawings_validity`) |
| UR-2 | DXB | Building demolition permit from DM is valid for 3 months | 3 months | <https://www.dm.gov.ae/dubai-municipality-services/> | 2026-12-07 | VERIFIED | Yes |
| UR-3 | DXB | Geodetic data report for survey and construction is valid for 6 months | 6 months | <https://www.dm.gov.ae/dubai-municipality-services/> | 2026-12-07 | VERIFIED | Yes |
| UR-4 | DXB | A completion certificate can be obtained without contractor or consultant approval in 7 working days. Changing the consultant before building permit issuance takes 3 working days | 7 and 3 working days | <https://www.dm.gov.ae/dubai-municipality-services/> | 2026-12-07 | VERIFIED | Yes |
| UR-5 | DXB | DM runs the Dubai Building Permit System (DBPS) for building permits. DEWA building NOCs for DM-permit projects are submitted through DBPS by enrolled consultants and contractors | Portal and routing | <https://dewa.gov.ae/en/about-us/service-guide/builder-services/building-no-objection-certificate> | 2026-12-07 | PARTIAL (search excerpt) | Yes (portal catalogue) |
| UR-6 | DXB | DEWA merged electricity and water NOC submissions in its 2024 guidelines. For free-zone and other licensing entities (Trakhees, DDA and others) the construction power NOC is processed through DEWA's website | Routing | <https://dewa.gov.ae/-/media/Files/PDF/NOC-Submission-Guidelines-Version-2024.ashx> | 2026-12-07 | PARTIAL | Yes |
| UR-7 | DXB | RTA eNOC covers works in the right of way. For building projects under DM, shoring, external paving and temporary fence NOCs go through DBPS only. Governing resolution: Executive Council Resolution No. (54) of 2021 | Routing and legal basis | <https://noc.rta.ae/RTAeNOC/WebPages/Common/InformationalLinks/Announcements.aspx> and <https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Executive%20Council%20Resolution%20No.%20(54)%20of%202021.html> | 2026-12-07 | PARTIAL | Yes |
| UR-8 | DXB | Trakhees (PCFC): a concept design NOC precedes the building permit. Consultant registers the project online to get a building permit application ID | Stage order | <https://pcfc.ae/en/Service%20Documents/PCFC-TRK-CED-PS-CP-01,%20Client%20procedure%20for%20Obtaining%20Building%20Permits.pdf> | 2026-12-07 | PARTIAL (PDF fetched but is image-only, text not extracted) | Yes |
| UR-9 | DXB | Trakhees building permit revalidation: up to three revalidations of six months each, otherwise the permit is treated as cancelled | 3 × 6 months | Search excerpt only, no official page read | 2026-12-07 | UNVERIFIED | Do not seed |
| UR-10 | DXB | DDA fit-out permit is valid for 6 months. If the building has no completion certificate, an NOC from the main contractor, main consultant and plot owner is required | 6 months | <https://dda.gov.ae/planning-development/construction/permits-nocs/fit-out-permit> | 2026-12-07 | VERIFIED (page fetched and read) | Yes |
| UR-11 | DXB | DM building permit validity (reported as 2 years from issue) | 2 years | Search excerpt only. The fetched DM services page does not state it | 2026-12-07 | UNVERIFIED | Do not seed. Permit expiry is entered from the issued permit |
| UR-12 | DXB | DCAA NOC for new structures above 90 m, under a memorandum between DM and DCAA | 90 m | Khaleej Times report, undated and secondary | 2026-12-07 | UNVERIFIED | Do not seed |
| UR-13 | AUH | DMT is the municipalities and transport authority. Building permits go through TAMM, and the Binaa platform was launched for permit processes. ADM appears as an entity under the DMT portal | Names, portals | <https://www.dmt.gov.ae/en/Media-Centre/News/Binaa-Construction-Permits-Platform-Launched> | 2026-12-07 | PARTIAL | Yes |
| UR-14 | AUH | Estidama minimum pearl rating needed for a permit: two pearls for government-funded and one pearl for privately funded projects | 2 and 1 pearls | Gulf News (secondary) | 2026-12-07 | UNVERIFIED | Spec 04 owns this. Do not seed here |
| UR-15 | AUH | Mandatory clearances from external authorities (including Abu Dhabi Civil Defence Authority) remain required for Abu Dhabi projects | Principle | Khaleej Times report on a 2026 DMT directive (truncated excerpt) | 2026-12-07 | UNVERIFIED | Do not seed |
| UR-16 | AUH | ADDC and AADC operate under the unified brand TAQA Distribution since January 2025. The catalogue must keep ADDC and AADC as aliases of TAQA Distribution | Naming | <https://www.addc.ae/en-US/residential/Pages/Merger.aspx> | 2026-12-07 | PARTIAL (search excerpt) | Yes (authority aliases) |
| UR-17 | SHJ | SEWA issues NOCs for road works, excavation and construction through a smart system. Permanent connection needs approved drawings and building permission | Process | <https://www.wam.ae/en/article/byr4n55-sewa-issues-8385-nocs-updates-gis-for-24000> (the document list itself is from secondary blogs) | 2026-12-07 | UNVERIFIED for document list | No |
| UR-18 | SHJ | Sharjah Civil Aviation Department publishes a crane NOC form (blueprints of crane and company letter) | Form exists | <https://dca.shj.ae/images/ContentItem/N.O.C%20Construction%20mobile%20crane.pdf> | 2026-12-07 | PARTIAL | Yes (form template) |
| UR-19 | Federal | GCAA is the aviation authority for emirates without their own authority. Construction affecting airspace falls under CAR-AAA (Activities Affecting Airspace, Issue 03) | Authority and regulation | <https://www.gcaa.gov.ae/en/epublication/EPublications/Civil%20Aviation%20Regulations%20(CARs)/CAR%20VIII%20-%20AIR%20NAVIGATION%20SERVICES%20REGULATIONS/CAR-AAA%20-%20ACTIVITIES%20AFFECTING%20AIRSPACE%20-%20ISSUE%2003.pdf> | 2026-12-07 | PARTIAL | Yes (authority and form) |
| UR-20 | Federal | Electronic signatures are regulated by Federal Decree-Law No. 46 of 2021 on Electronic Transactions and Trust Services. Its executive regulation is Cabinet Resolution No. (28) of 2023, whose title page names that Decree-Law | Law and regulation references | <https://tdra.gov.ae/-/media/About/Trust-Services/Laws-and-regulations/Cabinet-Resolution-No-28-of-2023-Regarding-the-Executive-Regulation-of-the-Federal-Decree-Law-EN.ashx> (TDRA copy, 22 pages, title page and preamble read). The Decree-Law page: <https://u.ae/en/about-the-uae/digital-uae/regulatory-framework/electronic-transactions-and-trust-services-law> | 2026-12-07 | VERIFIED for the resolution title and the law it implements. PARTIAL for the Decree-Law's own text (the uaelegislation.gov.ae page returned HTTP 403, so the official gazette text was not read). Signature-level provisions not extracted | Yes (signature level policy, with spec 01) |
| UR-21 | Federal | Contractor and supervising engineer decennial liability for 10 years from delivery under the Civil Transactions Law. The Civil Transactions Law (Federal Decree-Law No. 25 of 2025) is in force from 1 June 2026; the liability is in its Articles 821 to 824 | 10 years, Arts 821 to 824 | <https://www.tamimi.com/law-update-articles/decennial-liability-in-the-uae-a-commentary> (secondary) | 2026-12-07 | Official source named, not yet confirmed by a professional. Use a retention default of at least 10 years from handover, configurable | Yes (retention floor, after legal review) |
| UR-22 | Federal | Civil Defence fire and life safety drawing approval and certificate of conformity for fire products. Process details differ by emirate | Process | No current official step list found | 2026-12-07 | UNVERIFIED | Authority and service entries only, no timings |
| UR-23 | DXB, AUH, others | Names and portals for EtihadWE (Northern Emirates), e&, du, Empower, Tabreed, Emicool, Lootah BCGas, ADNOC Distribution, Ajman, RAK, Fujairah and UAQ municipalities, Al Ain Municipality, Al Dhafra, Dubai South, Meydan, Nakheel, Emaar, Aldar and Modon | Names and portals | Not confirmed from official sources in this pass. Empower's chilled-water NOC is applied for by the main contractor per a document hosted on a third-party site | 2026-12-07 | UNVERIFIED | Names only after verification. No timings |
| UR-24 | AUH | ITC (Integrated Transport Centre) and DMT. The DMT site describes ITC inside DMT's transformation programme: in 2024 ITC introduced "Abu Dhabi Mobility" as a new brand with an expanded mandate covering land transport, aviation, maritime and driver and vehicle licensing. The page does not say whether ITC is a division of DMT or a separate legal entity | Names, brand | <https://www.dmt.gov.ae/en/Media-Centre/News/DMT-Two-Year-Transformation> | 2026-12-07 | VERIFIED for the statement quoted. The legal relationship is not confirmed (open question 13.2) | Yes, as a separate catalogue entry with an optional parent authority DMT, pending confirmation |
| UR-25 | DXB | Dubai Local Order No. (3) of 1999. Art. 8: a construction works permit is valid for six months from issue and can be renewed up to three times for the same period. Art. 9(c): the Director General may cancel a permit where works have not started within three months of issue, or have been suspended for more than three consecutive months. The six months in Art. 8 is the permit's validity, not a deadline for starting work | 6 months validity, 3 renewals. 3 months to start, 3 months suspension | <https://dlp.dubai.gov.ae/Legislation%20Reference/Local%20Order%20No.%20(3)%20of%201999%20Regulating%20Construction%20Works.html> | 2026-12-07 | VERIFIED (English text on the Dubai Legal Portal fetched and read; amending legislation not checked) | Yes (`dxb.dm.permit_cancellation_no_start_months`, `dxb.dm.permit_cancellation_suspension_months`) |

Rule-pack seeding rule: only VERIFIED or fully fetched PARTIAL entries enter a production rule pack. UNVERIFIED rows stay as tenant-editable notes until a reviewer confirms them from an official source.

## 8. Screens and user journeys

### 8.1 Journeys by party

| Party | Journey | Steps | Screens |
| --- | --- | --- | --- |
| Contractor PRO, or consultant approvals coordinator (the `obtained_by` organisation) | Obtain a permit | Pick template, adjust gates, upload application, record portal reference, record authority comments, resubmit, record approval, attach certificate and fee receipt | Permit plan (gate board), permit detail, submission cycle form, expiry calendar |
| Contractor | Raise an RFI from site | Open the drawing, long-press to place a pin, choose RFI, write question, attach photo or voice note, pick addressee, issue | Drawing viewer, RFI form, My Work |
| Contractor | Submit MAS | Create submittal from spec section, attach datasheet and compliance statement, add origin and samples, select chain, submit | Submittal wizard, submittal detail |
| Consultant | Review submittals | Open My Work, filter by discipline, open item, compare to spec, mark up PDF, code A, B, C or D, sign, send | Review queue, document viewer with markup, review form |
| Consultant approvals coordinator | Obtain a design-stage approval | The same steps as the PRO, for the gates whose `obtained_by` is the consultant. The mandatory-item list shows what is still missing (R-43) | Permit plan, permit detail, mandatory-items panel |
| Consultant | Issue drawings | Upload new revision to WIP, share, publish, send transmittal | Register, publish dialog, transmittal builder |
| Consultant | Issue the tender package | Publish the tender drawings, specifications and documents as "issued for tender" (R-46), then issue them to the invited bidders through the tender design | Register, publish dialog, tender package screen (`docs/design/tender.md`) |
| Owner / developer | Monitor approvals | Open dashboard, drill into overdue items, open critical-path RFIs, approve developer step | Developer dashboard, ball-in-court view, approval screen |
| Any signed-in user on site | Check a printed drawing | Scan the QR with the phone camera, sign in if asked, see Current, Superseded by X, Withdrawn or Archived and open the revision, only if allowed | Drawing QR status, behind sign-in |
| Document controller | Send documents to an authority | Build external transmittal, set expiry and passcode, send, watch receipt | External transmittal screen |
| Project admin | Configure numbering and chains | Edit schemes and review chains per record type | Settings |

### 8.2 Field and mobile needs

R1 is responsive web designed for phones (VISION). Native offline arrives in R2.

| Need | Requirement |
| --- | --- |
| Sunlight | High-contrast mode and large touch targets (at least 44 px) for review codes and pin placement |
| Gloves | Primary actions reachable with one thumb and no small controls |
| Camera and QR | Camera access for photos and QR scan through the phone's own camera and the web app. A scan needs a signed-in session and a connection in R1. Signed-out scans see a sign-in prompt only. Offline QR use is an open point for R2 (ADR-0010) |
| Basements and poor signal | R1: pages cache the last viewed drawing PDF in the browser where permitted, with a "may be outdated" banner. Offline capture is an R2 native feature |
| Large drawings | Tiled rendering of PDF sheets. A sheet opens at the previewed page in under 3 seconds on a typical mobile connection (pilot target to be baselined) |
| Arabic | RTL layout and bilingual titles. Bilingual letter templates |

## 9. Reports, dashboards and outputs

| Report | Audience | Contents | Filters | Format | Language | Official format? |
| --- | --- | --- | --- | --- | --- | --- |
| Permit and NOC register | PM, developer, consultant | Every permit: authority, status, cycle, submitted, approved, expiry, fee | Authority, emirate, status, expiry window, location | PDF, Excel | Bilingual headers | No |
| Permit expiry calendar | PRO, PM | Upcoming expiries by date with owners | Window, authority | In-app, PDF | Bilingual | No |
| Authority delay analysis | Developer, PM | Time spent with authority versus time spent with us per permit and gate | Authority, period | PDF, Excel | Bilingual | No |
| Drawing register | All parties (scoped) | Number, title, discipline, current revision, status container, issue date | Discipline, type, status, location | PDF, Excel | Bilingual headers | Consultant's format option |
| Superseded drawings in use | PM, QA/QC | Open records referencing superseded revisions | Project, owner | In-app, Excel | Bilingual | No |
| Submittal log | Consultant, contractor, developer | Per submittal: kind, revision, status, code, reviewer, SLA state | Kind, discipline, status, reviewer, date | PDF, Excel | Bilingual headers | Commonly asked by consultants |
| Review SLA performance | Consultant PM, developer | Reviews on time versus late per reviewer | Period, discipline | PDF, Excel | Bilingual | No |
| RFI log | All parties | Number, subject, raiser, responder, due, answered, days, critical-path flag | Status, discipline, overdue, critical | PDF, Excel | Bilingual headers | Yes. The project RFI log is a standard contract record |
| Transmittal register | Document controllers | Each transmittal, recipients, items, receipt state | Party, date, purpose | PDF, Excel | Bilingual | Standard transmittal sheet |
| Instruction and letter log | PM, QS later | EI, AI, memos, letters with response due and effect flags | Type, status | PDF, Excel | Bilingual | No |
| Document control dashboard | PM, developer | Counts and ageing of items by owner and ball in court | Party, discipline | In-app | Bilingual | No |
| Weekly meeting extract | Meeting chair | Open RFIs, submittals due, permits expiring, overdue acknowledgements, for the weekly meeting (spec 03). Implements the `AgendaSourceProvider` port (P-06, G-11) and respects the viewer's permissions | Meeting date | In-app, PDF | Bilingual | No |

All exports respect the permission model (ABAC). The export of an item is audited.

## 10. Integrations

| System | Data | Direction | Format | Release |
| --- | --- | --- | --- | --- |
| Authority portals (DBPS, TAMM and Binaa, DEWA, RTA eNOC, Trakhees e-permit and so on) | Submission references, outcomes and certificates are keyed in manually | Manual (no integration) | None | R1. Direct integration is not available publicly and is out of scope until verified |
| BIM authoring and viewers (Revit, Navisworks) | Link to model location, model version, viewpoints | Outbound links in R1 | URL, IFC reference | R1 (links), R3 (embedded viewer) |
| IFC | Model files and element ids for clash issues | Import | IFC 2x3, IFC 4 (to be confirmed at R3 design) | R3 |
| BCF | Clash issue exchange | Import and export | BCF 2.1 and 3.0 (to be confirmed at R3 design) | R3 |
| Email | Notifications and external link delivery | Outbound | SMTP via the platform notification hub | R1 |
| Schedule (spec 03) | Activity ids, dates | Inbound references | Internal | R2 |
| Procurement (spec 06 `supply-chain`) | PO line status, `procurement_hold` | Link both ways, events E-10 and E-11 | Internal | R3 |
| Platform documents module (ADR-0007) | Files, previews, OCR | Internal | Internal | R1 |
| UAE PASS | Legally strong signing | Outbound | Platform spec | R4 |
| Migration (U-12) | Drawing registers and logs from Aconex, Procore and Excel | Inbound | Excel templates and CSV | R2 |

### 10.1 Events published

Names, payloads and consumers are defined in `docs/product/INTEGRATION_MAP.md` §1.2. Event transport is the subject of a future ADR (ADR-0013) and is referenced here only.

| ID | Event | Trigger in this spec | Release |
| --- | --- | --- | --- |
| E-09 | `drawing.revision_published` | A revision is published and the previous one archived (R-17) | R1 (spec 06 `supply-chain` R3) |
| E-10 | `submittal.reviewed` | A reviewer records a code A, B, C or D (R-26) | R1 (spec 06 R3) |
| E-11 | `submittal.approved` | A submittal reaches Closed approved | R1 |
| E-12 | `rfi.answered` | A consultant answers an RFI | R1 (spec 05 `contracts` R2) |
| E-13 | `rfi.overdue` | The SLA expires on an open RFI | R1 |
| E-14 | `instruction.issued` | An EI or AI is issued | R1 (spec 05 R2) |
| E-15 | `letter.issued` | A letter flagged as a contractual notice is issued | R2 |
| E-16 | `permit.status_changed` | A permit becomes Active, Expiring, Expired, Cancelled or Superseded, or its hold changes (R-10, R-11) | R1 (spec 05 R2) |
| E-17 | `permit_fee.paid` | A fee is paid and its receipt recorded | R4 |

### 10.2 Ports

| ID | Port | This spec | Release |
| --- | --- | --- | --- |
| P-03 | `DrawingCurrency.status(drawingRef, revision)` | Owns the interface and implements it. Spec 04 calls it (R-21) | R1 |
| P-04 | `ConstraintProvider.forActivity(ref, window)` | Registers providers for permits, drawings, submittals and RFIs. Spec 03 owns the interface | R1 manual, R2 generated |
| P-06 | `AgendaSourceProvider.items(...)` | Registers the weekly meeting extract (section 9). Spec 03 owns the interface | R1 |

### 10.3 Approval-engine registrations

Spec 01 §5.1 defines the engine. Template keys follow `docs/product/INTEGRATION_MAP.md` §2.1. Review codes map to engine outcomes: A to `approved`, B to `approved_with_comments`, C to `revise_and_resubmit`, D to `rejected`.

| Record type | Template key | Notes |
| --- | --- | --- |
| Permit developer sign-off | `02.permit_signoff` | Single step, only where the gate template requires it (R-13a) |
| Submittal (MAS, shop drawing) | `02.submittal_review` | Serial chain, B acknowledged by `for_information` step |
| Submittal (MS, RAMS) | `02.submittal_review_hse` | Parallel consultant and HSE review, worst code wins |
| RFI | `02.rfi` | One step, SLA, clock pause on clarification, auto-close after 5 working days |
| Instruction, letter, transmittal acknowledgement | `02.acknowledgement` | `for_information` step with a due time |

## 11. AI assistance opportunities

AI (ADR-0008) suggests and drafts. People decide. The module keeps the following data now so later features work:

| Opportunity (upgrade) | What the module must keep |
| --- | --- |
| Title-block extraction and register auto-fill, revision comparison (U-31) | Every drawing file with page raster, text and OCR layers, with provenance of source version, page and region (ADR-0007) |
| Submittal-versus-specification checks with cited clauses (U-33) | Spec sections as documents with clause-level text. Each submittal linked to a spec section. Review comments and codes as structured data |
| Bilingual drafting of letters and RFIs (U-34) | Structured letter and RFI fields, with templates and prior correspondence linked to their records |
| Questions over project data (U-35) | A consistent entity glossary, statuses and timestamps as queryable fields, not only PDF text |
| Late-answer prediction and ball-in-court nudges | Complete SLA clock history per item and reviewer |
| Duplicate RFI detection | Normalised question text and drawing and location links |
| Expiry risk | Authority cycle durations per permit type and authority (this module's data) |
| AI review hints on drawings, specifications and submittals (U-49b, ADR-0008 Amendments 1 and 2) | The submitting and reviewing organisation of every file version. The project's code basis: each applicable code with its edition in force at the permit date, and the permit date. Hint records owned by one organisation, with mode, check id, clause references and corpus version. Hint feedback (useful, wrong, dismissed) with no document or hint text |
| Project assistant (ADR-0008 Amendment 2) | Statuses, review codes, open actions, due dates and responsible parties as queryable fields, so an answer can name the scope and date range it searched |

AI never changes a review code, a revision status or sends a letter without a named person confirming.

An AI hint is never a review code or a comment. It is private to the organisation that asked for it (the submitter before submission, the reviewer during review) until a person adopts it as a comment, and the adopted comment then follows the review-chain visibility. A hint that claims a code requirement cites a clause from the project's code basis, or it is labelled "General engineering practice, not a code citation" (ADR-0008 Amendment 2, H2 and H4).

The project assistant is a chat widget at the bottom of every screen for every R1 login party (L-049). It answers from the records the asker may see, through the same read services as the screens, and kiosk users and record-only parties get none (ADR-0008 Amendment 2, E3 and A2.5). Hints follow the phasing in ADR-0008 Amendment 2, H3: class (a) document hygiene in the demo and R1, with code citations from the free government corpus only when a clause was retrieved, class (b) in R1 only if its accuracy gate passes, and classes (c) and (d) in R2 or later.

## 12. Acceptance criteria (R1 / next release)

Each criterion is a testable Given, When, Then.

### 12.1 Permits and NOCs

1. **AC-1.** Given a Dubai DM project and the Dubai building-permit template, when the PRO creates the permit plan, then the seven gate records exist in template order with prerequisite links.
2. **AC-2.** Given a permit in Under review, when the PRO records authority comments, then the status becomes Comments received, the cycle remains 1, the design owner is notified and a resubmission due date is required.
3. **AC-3.** Given a permit in Comments received, when the PRO starts a resubmission, then cycle 2 is created, cycle 1 stays read-only and the history shows both cycles in order.
4. **AC-4.** Given a permit in Under review, when the PRO tries to resubmit before recording an outcome, then the request is rejected with code `PERMIT_CYCLE_OPEN`.
5. **AC-5.** Given a permit in Approved, when the PRO tries to set it Active without the certificate attached, then the request is rejected with a message naming the missing certificate.
6. **AC-6.** Given an Active permit with expiry date D and default alert offsets, when the system date reaches D minus 30, then an alert is sent to the owner, PRO and PM, and exactly one alert exists for that offset even if the job runs twice.
7. **AC-7.** Given an Active permit, when the system date passes the expiry date, then the permit becomes Expired, linked activities are flagged and the developer rep is notified.
8. **AC-8.** Given a user without permit fee permission, when the user opens the permit register, then fee amounts are hidden. A subcontractor has no user (L-061).
9. **AC-9.** Given an Active permit P1 with expiry D, when the PRO runs "Open renewal", then a new permit P2 in Draft is created with `renews_permit_id` = P1, and P1 keeps its state and expiry. When P2 becomes Active, then P1 becomes Superseded with its expiry date, history and attachments unchanged, open links are copied to P2, and both records show the link.
10. **AC-10.** Given a Preparing permit whose gate template requires developer authorisation, when the PRO sends it for sign-off, then the permit moves to Awaiting owner sign-off and only the assigned developer representative can approve or return it through the approval engine. A PRO attempting to submit to the authority from this state is rejected with code `PERMIT_OWNER_SIGNOFF_PENDING`.
11. **AC-11.** Given an Under review permit, when the PRO records the authority's approval, then no developer approval step is created and the record shows the PRO as the recorder and the authority document as the source.

### 12.2 CDE, drawings, QR and pins

1. **AC-12.** Given a drawing at Published revision C01, when the consultant publishes C02, then C01 becomes Archived and C02 is the only Published revision, within one transaction and with an audit entry for each.
2. **AC-13.** Given an Archived revision, when any user downloads or prints it, then the output carries a SUPERSEDED watermark naming C02, while the stored file hash is unchanged.
3. **AC-14.** Given a Published drawing revision at project closeout with no superseding revision, when the project is closed, then the revision becomes Archived, and any download or print carries an ARCHIVED, PROJECT CLOSED watermark with the closeout date, and its QR page reads "Archived at project closeout".
4. **AC-15.** Given a WIP document owned by the consultant, when a contractor user searches or opens it by id, then access is denied and the denial is audited.
5. **AC-16.** Given a project with scheme `P01..` then `C01..`, when a user creates a new revision, then the next code is generated by the system and cannot be edited.
6. **AC-17.** Given a printed Published drawing with a QR code and a newer revision C02, when a signed-in user whose role, project and location scope allow `drawing:view` scans it, then the page shows "Superseded by C02" with the date, offers the current revision, and the scan is written to the access log.
7. **AC-18.** Given a current revision, when a signed-in permitted user scans its QR code, then the page shows "Current" with drawing number and revision and opens the revision, and the scan is logged.
8. **AC-19.** Given a printed drawing QR and a signed-out phone, when it is scanned, then only the sign-in prompt is shown and the response contains no drawing number, revision, project or status.
9. **AC-20.** Given a signed-in user with no access to the drawing's project, when they scan its QR code, then they get a denial with no drawing data and the attempt is logged.
10. **AC-21.** Given an unknown, malformed or revoked QR token, when anyone scans it, then the response is the same neutral message for all three and the attempt is logged.
11. **AC-22.** Given a drawing revision whose QR was reprinted, when a signed-in permitted user scans the old print, then it still resolves to the correct status of its revision, and when a user with `qr_code:revoke` revokes the old token, then the old print gives the neutral response and the new print still resolves.
12. **AC-23.** Given an RFI pinned at (0.42, 0.31) on revision C01, when C02 with the same sheet size is published, then the pin appears at the same coordinates on C02 with status Carried.
13. **AC-24.** Given a pin on C01 and a C02 with a different sheet size, when C02 is published, then the pin is flagged Needs review and the owner is notified.
14. **AC-25.** Given a new inspection request against drawing C01 after C02 was published, then the request is rejected with code `DRAWING_SUPERSEDED`.

### 12.3 Submittals

1. **AC-26.** Given a MAS missing country of origin, when the contractor submits, then the system rejects it and names the missing field.
2. **AC-27.** Given a MAS In review with consultant reviewer R, when R codes B with comments, then the submittal moves to the next step (developer approval or acknowledgement) according to the chain and the comments are visible to the contractor.
3. **AC-28.** Given a MAS coded C, when the contractor creates the resubmission, then revision 2 is created, revision 1's review history is read-only and the review SLA restarts.
4. **AC-29.** Given a MAS coded C or D, when a user tries to release the linked procurement line, then the line shows a blocking flag naming the submittal.
5. **AC-30.** Given a submittal In review for 11 of 14 days, when the clock passes 80%, then the reviewer is warned, and when it passes 14 days the resident engineer and consultant PM are notified and the item turns red for all parties.
6. **AC-31.** Given a reviewer who is not assigned to the step, when they try to apply a code, then the request is denied (`ABAC_STATE_OR_OWNER`) and audited.
7. **AC-32.** Given a MAS with a chain of contractor, consultant and developer, when the consultant codes A, then developer approval is requested before the submittal can close as approved.
8. **AC-33.** Given an MS and RAMS chain with parallel consultant and HSE reviewers, when one codes A and the other codes C, then the result is C and the contractor is told which review needs changes.
9. **AC-34.** Given a MAS coded B with a chain of contractor, consultant and developer, when the contractor acknowledges the comments, then the submittal moves to Developer approval and the acknowledgement timestamp and user are recorded. Given the project setting "resubmit for record", then B instead returns the submittal to Draft as revision n+1.

### 12.4 RFIs, instructions and transmittals

1. **AC-35.** Given a project SLA of 7 calendar days, when an RFI is issued at time T, then the due date is T plus 7 days and the timer shows green until 50% elapsed.
2. **AC-36.** Given an RFI flagged critical-path with a blocked date, when its SLA is breached, then the contractor PM, consultant PM and developer rep are notified and the RFI appears in the developer dashboard "critical delays" list.
3. **AC-37.** Given an answered RFI, when the raiser rejects the answer, then the RFI returns to Open with the rejection reason and a new SLA cycle starts.
4. **AC-38.** Given an Engineer's Instruction issued to the contractor, when the contractor opens it, then `first_viewed_at` is stamped by the server, and when they acknowledge it, `acknowledged_at` is stamped and cannot be edited.
5. **AC-39.** Given an instruction with the cost-effect flag, when it is saved, then the flag is visible in the instruction log and the log can filter on it.
6. **AC-40.** Given a transmittal with three document versions, when it is issued, then it lists exactly those versions, becomes immutable and a correction requires a new transmittal referencing it.
7. **AC-41.** Given an external transmittal link with a 14-day expiry and passcode, when the recipient opens it with the wrong passcode five times, then access is locked and the sender is notified, and when the correct passcode is used within limits the files download and each download is audited.
8. **AC-42.** Given an expired or revoked link, when anyone opens it, then a neutral "link no longer valid" page shows and no file is served.
9. **AC-43.** Given a document marked internal-only, when the sender adds it to an external transmittal, then the system blocks it with code `SENSITIVITY_EXTERNAL_BLOCKED`.
10. **AC-44.** Given the default RFI numbering, when two users issue RFIs simultaneously, then the numbers are consecutive, unique and gap-free, and a voided RFI keeps its number.
11. **AC-45.** Given a project that changes the RFI pattern after RFI-AZR-0010 was issued, when a new RFI is issued, then it uses the new pattern and the old RFI keeps its number.
12. **AC-46.** Given an Open RFI with 4 days used of 7, when the consultant returns it for clarification, then the SLA clock pauses at 4 days, and when the raiser replies, then the RFI returns to Open and the clock resumes at 4 days used with the paused time recorded.
13. **AC-47.** Given an Answered RFI with no raiser action, when 5 working days pass, then the system closes it, notifies the raiser and the answerer, and the audit entry names System as the actor.

### 12.5 Approvals by party, mandatory items, document chain and tender

1. **AC-48.** Given a permit for a design-stage gate with `obtained_by` the consultant, when a contractor user tries to record an authority outcome on it, then the action is denied and audited, and the contractor sees the record without fees (R-41).
2. **AC-49.** Given a stage gate with one mandatory item without an Approved or Active record, when the user tries to approve the gate, then it is blocked and the missing item is named. Given the item is marked Not applicable with a reason and a second approval, then the gate can be approved (R-43).
3. **AC-50.** Given a rule-pack item whose source is UNVERIFIED, when the stage gate is evaluated, then the item shows "to be confirmed" and does not block (R-43).
4. **AC-51.** Given a submittal that names a subcontractor, when the main contractor submits it, then it appears in the main contractor's document-controller queue only. When it is forwarded, the consultant sees the main contractor as sender and the subcontractor as originator (R-44).
5. **AC-52.** Given a transmittal that includes a priced BOQ, when the sender adds a recipient without the commercial permission, then issue is blocked, and a document controller's role alone does not grant access (R-45).
6. **AC-53.** Given a tender drawing published as "issued for tender", when the consultant issues an addendum, then a new revision exists, the old one stays immutable, and an invited bidder sees only the revisions of their own tender package (R-46).
7. **AC-54.** Given a shop drawing submitted for review and an authority-approved revision of the same discipline in the register, when the consultant opens the review, then the approved revision is shown beside it and recorded on the review when a code is applied. With no approved baseline, then the reviewer must acknowledge "no authority-approved baseline" before coding (R-47). Given a code A on a submission that departs from the approved drawing, then saving is blocked until a deviation is recorded.
8. **AC-55.** Given an MEP contractor appointed directly by the developer and one of its subcontractors, when the MEP contractor submits a document that names that subcontractor, then it goes to the MEP contractor's document controller only. When forwarded, the owner-appointed MEP consultant receives it, and the main consultant does not unless the discipline matches (R-44).

### 12.6 R1 sign-off additions (L-052): U-43, U-47, U-48a, U-49a

Design: `docs/design/02-document-control.md` sections 2.8, 2.4.4a, 2.5.1b and 2.4.7. The criteria adopt the proposed lines of `docs/product/gap-analysis-L041.md` section 5.5.

1. **AC-56.** Given the main contractor submits a revision that names a subcontractor, when the submit succeeds, then exactly one transmittal with trigger `submit` exists for the main contractor organisation when the receiving organisation differs from it (when sender and recipient are the same organisation, none is created and the submission record says so), with a number from the numbering service, the sender and recipient organisations, the exact file versions sent, the purpose `for_approval` and a link to the opened step. A repeated hook call creates no second one. (U-43 line 1)
2. **AC-57.** Given a transmittal created by a hand-off, when the recipient first opens an item, then `first_viewed_at` is set by the server. No role can edit `sent_at`, `delivered_at` or `first_viewed_at`, and an automatic transmittal cannot be edited or voided (`TRANSMITTAL_AUTOMATIC_IMMUTABLE`). (U-43 line 2)
3. **AC-58.** Given the main contractor forwards a code A or B, or the consultant returns a code, or a drawing revision is published with the issue-for-construction code, when each action succeeds, then one transmittal exists with trigger `forward`, `return` or `issue_for_construction` per recipient organisation. When creating the transmittal fails, the hand-off rolls back.
4. **AC-59.** Given automatic and manual transmittals exist, when a document controller opens the transmittal register, then both appear in one list and the list filters by origin and trigger. An automatic transmittal sends no notification of its own unless the project turns `auto_transmittal_notify` on.
5. **AC-60.** Given a submitted PDF, when the submit succeeds, then the file carries the sender organisation's stamp with its date and signer, the stamp is part of the file version's hash (the stamped rendition is its own version with its own hash), and the stamp event records the hash of the source and of the stamped file. A user who is not an authorised signatory of the organisation's stamp cannot apply it. (U-47 lines 1 and 2)
6. **AC-61.** Given a consultant step with a review stamp required, when the consultant records a code with the matching review stamp, then the reviewed PDF carries a stamp showing the code letter and label, the reviewer, the organisation and the date. The decision with no stamp is refused (`REVIEW_STAMP_REQUIRED`), and a stamp for another code is refused (`REVIEW_STAMP_CODE_MISMATCH`). (U-47 line 3)
7. **AC-62.** Given a reviewing organisation with no active stamp, when a reviewer applies the review stamp, then the request is refused with `STAMP_NOT_CONFIGURED`, the same code as for the company stamp.
8. **AC-63.** Given a specification section in the project's index, when the contractor submits it, the consultant codes C with a comment, then the resubmission is blocked until the action is closed and accepted (`RESUBMISSION_ACTIONS_OPEN`) and then passes. A section number that is not in the index is refused (`SPEC_SECTION_UNKNOWN`). (U-48a line 1)
9. **AC-64.** Given a project with a section index, when a user opens the specification-section register, then each section shows its number, title, submittal count and status of the latest submittal, and a section with none shows `not_submitted`. (U-48a line 2)
10. **AC-65.** Given a user who may see only some submittals, when they open the register, then the counts include only those submittals.
11. **AC-66.** Given a drawing whose title block has no revision and a project with `title_block_present` at `block`, when the user submits, then the submit is refused with `PRE_SUBMISSION_CHECK_FAILED`, every failing check is listed in `errors[]`, and the findings are stored on the revision. The same holds for `stamp_present` at `block` when the submitting organisation has no active stamp. (U-49a line 1)
12. **AC-67.** Given the same drawing and the check set to `warn`, when the user submits, then the submit succeeds and the finding is returned as a warning.
13. **AC-68.** Given a file whose revision marking is not the next code of the project's revision scheme, when the check runs, then `revision_scheme` fails. Given a file name that does not match the project's pattern, then `file_name_convention` fails.
14. **AC-69.** Given a file with no text layer, when the checks run, then the title-block and revision checks report `not_checkable` and never block.
15. **AC-70.** Given any run of the checks, when it finishes, then the file's hash is unchanged and no new file version exists. (U-49a line 2)
16. **AC-71.** Given a failed check, when the AI hint run asks for the findings, then it receives only the check names and sheet numbers.
17. **AC-72.** Given the main contractor's submit and its forward, when the transmittals are created, then only the sender and the recipient organisation can read each one. The consultant cannot read the `submit` transmittal.
18. **AC-73.** Given a review stamp applied more than 30 minutes before the decision, or a step reassigned after stamping, when the decision is recorded, then it is refused with `REVIEW_STAMP_REQUIRED`.

## 13. Open questions

### 13.1 For the owner (business)

1. Which authorities and emirates are in the R1 pilot? This spec assumes Dubai first, with DM, DDA and Trakhees jurisdictions all seeded.
2. Does the owner have a preferred drawing numbering and revision scheme from a current project? A real sample would replace the defaults in §4.2.
3. Who may publish and issue drawings in a typical project: the design consultant only, or also the contractor for shop drawings? This spec allows both.
4. Which BIM tools do target customers use (Revit, Navisworks, BIM 360 or others)? This decides the R3 viewer approach.
5. Should the developer approve every MAS or only selected categories (for example finishes and facades)? The default chain is configurable.
6. Typical RFI and submittal review times in current contracts: 7 or 14 days, and calendar or working days?
7. Will customers need authority-issued permit fees reimbursed through the developer? This affects the finance link in R4.
8. Is an Abu Dhabi or Sharjah customer expected in the first year?
9. Out of scope (L-042, L-049): the platform ends at handover. There is no occupant or unit-QR defect reporting, no unit sales to buyers and no post-handover phase for now. This spec issues QR tokens for drawings only.

### 13.2 For the leader (technical)

1. **Release split for BP-4.1.4.** Proposal: BIM viewer links in R1, embedded IFC viewing and clash tracking in R3, and 4D/5D extraction in R4. This does not move any R1 item out.
2. **QR access (closed).** Owner ruling 2026-12-07: there is no public drawing status page. A scan requires sign-in and the policy service allows the view (R-34, ADR-0010). Hosting follows ADR-0012. Nothing is left to decide here.
3. **Sheet registration for pin carry-forward.** R1 uses normalised coordinates and flags size changes. Is a title-block or frame detection needed in R1, or can it wait for U-31?
4. **Watermark and print stamp pipeline.** Where is the stamping job placed in the ADR-0007 pipeline, and what is the maximum acceptable download latency for large drawing sets?
5. **Retention floor.** Confirm the default of at least 10 years from handover (see UR-21) after legal review of the new Civil Code articles.
6. **Authority catalogue ownership.** Who verifies and maintains the rule-pack catalogue (authority names, portals, aliases such as ADDC, AADC and TAQA Distribution)?
7. **Cross-spec links (integration map G-04, G-07).** Spec 03 owns the `ConstraintProvider` port (P-04) and this spec registers its providers (R-10). Spec 06 `supply-chain` keeps a `procurement_hold` on MR and PO lines, driven by event E-10 (R-26). Spec 04 rejects inspection requests on superseded drawings through P-03 (R-21). Spec 01 exposes approval chains for cross-organisation steps.
8. **ITC and DMT.** Is ITC (Abu Dhabi Mobility) a division of DMT or a separate legal entity, and which one issues road and transport NOCs for building projects? The DMT site shows ITC inside DMT's transformation programme but does not state the legal relationship (UR-24). The catalogue keeps both until confirmed.
9. **UNVERIFIED rules.** UR-9, UR-11, UR-12, UR-14, UR-15, UR-17, UR-21, UR-22 and UR-23 need an official-source check, ideally by a UAE construction-law professional, before they enter a rule pack.
