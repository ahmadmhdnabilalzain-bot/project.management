# 01. Platform core

- **Spec owner:** worker session (Sonnet)
- **Blueprint coverage:** sections §1 and §17 of `docs/product/source/uae-construction-pm-module-blueprint.md`
- **Upgrades covered:** U-01, U-02, U-03, U-04, U-05, U-06, U-07, U-08, U-09, U-10, U-11, U-12, U-13, U-14 (`docs/product/UPGRADES.md`)
- **Ledger:** L-016, L-020, L-023, L-026 (also L-017 for AI-ready data and L-021 for proprietary code)
- **Status:** Draft

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. The role and permission tables still list the subcontractor roles; the record-only slice removes them together with the catalogue. This paragraph prevails over the text below.

**One installation per client (L-059, L-060, RULINGS §13).** Each client has its own server, database, object store, identity service and keys, and an installation holds exactly one tenant: the host. There is no shared server, no operator plane for many clients and no sign-in across installations. The operator permissions and operator-plane rules of this spec are not built. The API refuses to serve when it finds a second tenant outside the `local` and `demo` profiles. A client copy of the repository is a private duplicate made from a tagged release, and a client adjustment is a setting, not code: theme, translations, form fields and a module on/off switch.

**Staff and company documents (L-057).** The `verify` actions on staff and company documents are unused (L-057); the catalogue slice removes them.

## 1. Purpose and outcomes

The platform core is the shared foundation that every other module group builds on. It owns tenants, organisations, projects, participants, identity, permissions, the approval engine, documents and attachments, notifications, search, dashboards, audit, localisation and the integration surface. It has no construction business logic of its own.

| Party | Outcome | Measure |
| --- | --- | --- |
| Developer / client | Sees every approval waiting on them and the live state of the project without asking for reports | Median time from "I need a status" to answer under 1 minute (dashboard); 100% of pending approvals visible in My Work |
| Consultant / PMC | Reviews and approves in one queue across all projects and contractors, with a visible SLA clock | Overdue reviews are flagged automatically; zero approvals done outside the system |
| Main contractor | Onboards a project, invites every party and starts submitting within one working day | Time from tenant signup to first submitted record under 1 working day (pilot) |
| Subcontractor | Joins a contractor's project as a guest with scoped access and no extra licence | Subcontractor sees only its own packages in 100% of access tests |
| All parties | Every record carries attachments, links, location and an immutable history | 100% of R1 entities in section 4 support the four capabilities |

Principles applied (from `VISION.md`): 1 attachable, 2 linkable, 3 located, 4 auditable, 5 owner and clock, 6 bilingual, 7 works on site, 8 UAE rules are data, 10 AI-ready.

## 2. Scope by release

Releases follow the table in `VISION.md`. Nothing in R1 is moved out. One release change comes from a leader ruling (ADR-0010 decision D6, integration map G-26): the device credential model, the ingest API and kiosk mode ship in R2 with the worker slice, and biometric, face and turnstile adapters stay in R3. The BP-17.3.3 row and the `attendance_device` catalogue entries show it. Other proposed changes are in section 13.

| Capability | Blueprint ref / Upgrade | Release | Notes |
| --- | --- | --- | --- |
| Organisation types: main contractor / EPC (party type `contractor`) | BP-1.1.1 | R1 | Execution side. Its commercial and labour features are in specs 05 and 06 |
| Organisation types: subcontractor | BP-1.1.2 | R1 | Recorded as a participant without a login (L-061). The main contractor submits its WIRs and MIRs (spec 04) |
| Organisation types: developer / client | BP-1.1.3 | R1 | First-class approver and monitor (L-023). Handover is in spec 05. Escrow is out of scope (L-055) |
| Organisation types: consultant / PMC | BP-1.1.4 | R1 | First-class reviewer and certifier (L-023) |
| Party model v2: nine party classes and 23 party types per project appointment, appointment lifecycle, contract-scoped commercial visibility (class `CON`), per-party-type dashboards and project picker | L-023, L-026, L-038 | R1 (model, ceilings, picker, dashboards for the R1 types), R2 to R3 (types listed below) | Sections 3.7, 3.6, 4.2, 4.6, 5.5, 8.8. Catalogue in `docs/product/PARTIES.md`. Release assignments are **proposed**. The leader sets the R1 party set after the UAE project lifecycle research (L-044) |
| Party types PMC and cost consultant (PQS), in the ownership tier and class `developer` under the client's delegated authority | BP-1.1.3, BP-1.1.4, L-040 | R1 | Section 3.7, delegation record in section 4.6 |
| Party types lead consultant (Engineer of Record), MEP consultant (owner-appointed, L-045), design sub-consultants (architecture, structural, geotechnical, MEP, facade, acoustic, vertical transport, fire and life safety, sustainability, BIM), supervision consultant | BP-1.1.4, L-038 | R1 | Class `consultant`, narrowed per type (section 3.7) |
| Party types enabling works contractor, nominated subcontractor, domestic subcontractor | BP-1.1.2, L-038 | R1 (enabling contractor, nominated and domestic subcontractor) | Nominated subcontractor lifecycle in section 5.5. Subcontract commercial flow is spec 05 R2 |
| Party types supplier and manpower supply agency | L-038 | R3 | Class `supplier`. No users in any release: they are records kept by the main contractor (L-061, RULINGS §14) |
| Party types testing laboratory, third-party inspection agency (TPI), independent commissioning agent (CxA) | L-038 | R1 record-only (the contractor or supervisor uploads for the laboratory and TPI), login from R2 (upload only for requests assigned to them), R3 (commissioning agent), later (hotel operator, brand standards reviewer) | New class `verifier`. Detail in specs 04 and 06 |
| Party types government authority or utility | L-038 | R1 (record-only) | New class `authority`. **`authority` is record-only (L-040): the main contractor uploads its records.** The escrow bank is out of scope (L-055) |
| Party type facilities management (FM) operator | L-038, L-042 | record-only permanently | New class `operator`, **record-only** (L-042). A recipient of handover documents (O&M manuals, as-builts, training records). No login and no FM features. The product covers start to handover only, with no rentals, residents or facility management |
| Company / group level: consolidated dashboards, cross-project pooling | BP-1.2.1 | R1 (dashboards), R3 (labour and plant pooling), R4 (finance consolidation) | Group node and portfolio dashboards in R1. Pooling is owned by spec 06 and finance by spec 07 |
| Emirate / jurisdiction profile with configurable rule sets | BP-1.2.2 | R1 | Profile selects rule packs (ADR-0006). Dubai and Federal packs seeded first |
| Project / plot / zone / building / floor / unit breakdown, WBS and LBS | BP-1.2.3 | R1 (LBS and project structure), R2 (WBS cost and schedule use) | LBS is platform-owned. WBS is defined here as an entity and used by spec 03 |
| Bilingual English and Arabic UI with RTL; bilingual official outputs | BP-17.1.1 | R1 | Arabic and English are mandatory for R1 UI and official outputs |
| Gregorian primary with Hijri holiday awareness for working days and overtime | BP-17.1.2 | R1 | Calendar service with Hijri-aware holiday packs. Overtime maths is spec 06 |
| Native iOS and Android apps for site roles | BP-17.2.1 | R2 | R1 is a responsive web app designed for phones. Requirements in section 8.10 |
| Offline-first sync (DSRs, WIRs, NCRs, snags, observations) | BP-17.2.2 | R2 | Requirements only (section 8.10). Technology chosen by the R2 spike ADR |
| ERP and accounting connectors (SAP, Oracle Fusion, Dynamics 365, Odoo) | BP-17.3.1 | R4 | Via public API and webhooks (U-13) from R2. Native connectors in R4 per VISION |
| Planning and BIM interoperability (P6, MS Project, ACC, Procore, Aconex) | BP-17.3.2 | R2 (P6, MSP, Procore and Aconex import via U-12), R4 (ACC and ERP-grade sync) | Schedule import detail is spec 03. BIM viewing is spec 02 |
| Hardware: biometric devices, weighbridges, GPS trackers, QR scanners | BP-17.3.3 | R1 (QR scanning by signed-in users only), R2 (device credentials, signed ingest API, kiosk mode), R3 (biometric, face and turnstile adapters, weighbridges, GPS) | Credential model and ingest API are defined here (section 10, ADR-0010). The device registry and device logic are spec 06 (`workforce`). Hardware scanners are peripherals on an authenticated console |
| Immutable audit trail: history, timestamps, device, digital signatures (UAE PASS readiness); no IP address (ADR-0018 O6) | BP-17.3.4 | R1 (audit, basic signatures), R4 (UAE PASS) | Audit is a platform guarantee for every module |
| Universal attachments, previews, OCR, bulk upload | U-01 | R1 | ADR-0007. Voice notes and video included |
| Universal search | U-02 | R1 | Postgres full text first (ADR-0004) |
| Configurable approval engine | U-03 | R1 | Section 5.1 |
| My Work inbox | U-04 | R1 | Section 5.2 |
| Drawing pins (platform part) | U-05 | R1 | The `drawing_pin` entity and its lifecycle are owned by spec 02 (glossary C-3). The platform keeps `location_ref.drawing_pin_id` and the carry-forward rule in section 8.9 |
| QR codes (platform part) | U-06 | R1 | Generic QR resolver here. Every scan needs sign-in (section 8.9). Drawing currency check is spec 02 |
| Forms builder | U-07 | R1 (basic), R2 (advanced) | Section 8.7 |
| Party portals and secure transmittal links | U-08 | R1 | Section 3.6 |
| Notifications hub | U-09 | R1 (in-app, email), R2 (push, WhatsApp Business) | Section 5.3 |
| Dashboards and scheduled reports | U-10 | R1 (core), R2 (BI, OData) | Section 9 |
| Multilingual worker content (platform part) | U-11 | R2 | Content-translation model and 6 worker languages. Toolbox talk content is spec 04 |
| Data import and migration kit | U-12 | R2 | Excel templates first, then tool importers |
| Public API and webhooks | U-13 | R2 | R1 API is internal but already OpenAPI-described (ADR-0004) |
| Digital signatures | U-14 | R1 (basic), R4 (UAE PASS) | Drawn and typed signature with evidence record |
| Permission catalogue and role templates | BP-1.1.1 to BP-1.1.4, L-026 | R1 | Section 3. Realises the RBAC and ABAC remark in the §1 preamble (no BP ID) |
| Tenant, project and participant lifecycle | L-020, L-023 | R1 | Section 4.2 |
| Rules-module interface | ADR-0006 | R1 | Section 6.9 and 10 |

BP coverage: §1 has 7 bullets (BP-1.1.1 to BP-1.1.4, BP-1.2.1 to BP-1.2.3). §17 has 8 bullets (BP-17.1.1, BP-17.1.2, BP-17.2.1, BP-17.2.2, BP-17.3.1 to BP-17.3.4). Total 15 of 15 listed above.

## 3. Users, roles and permissions

### 3.1 Model (ADR-0005)

- Identity is one login in the identity provider, and each tenant keeps its own directory rows linked to that identity (section 4.5, ADR-0005 Amendment 1 (pending)). Authorisation is **RBAC for actions plus ABAC for scope** (L-026). Deny by default. One policy service evaluates every request (R-1).
- **Labourers are records, not users.** They are personnel records managed by authorised staff. From R2, attendance and sign-offs are recorded at enrolled kiosks, QR or biometric devices against the worker record without a login (device model in section 10 and ADR-0010). In R1 the presenter records toolbox-talk attendance. Everyone else on site, including foremen, storekeepers and inspectors, is a user.
- **Labourers report hazards through their foreman.** Every group of labourers has a foreman, who raises the observation or incident for the crew. No kiosk or QR touchpoint lets a labourer report a hazard, an incident or a defect.
- A role is a named set of `resource:action` permissions. A **role assignment** binds a user to a role in a scope (tenant or project) with optional ABAC conditions.
- Scope levels: **tenant** (organisation-wide, for example user administration), **group** (consolidated views), **project** (most permissions).

### 3.2 ABAC condition types

| Code | Condition | Example |
| --- | --- | --- |
| A1 | Project membership | User acts only on projects they are a member of |
| A2 | Party and organisation | Subcontractor sees only records where `owner_org` or `assigned_org` is its own |
| A3 | Discipline or trade | MEP engineer acts on `discipline_id` = MEP. Site crews are scoped by `trade_id`. Both come from the reference lists in section 4.2 |
| A4 | Location scope | Acts only inside assigned plots, zones or buildings (LBS subtree) |
| A5 | Record ownership | Edit own drafts only (`created_by = me`) |
| A6 | Workflow state and assignment | Reviewer acts only when the step is open and assigned to them or their role |
| A7 | Sensitivity class | Needs the matching sensitivity clearance (section 3.5) |
| A8 | Confidentiality tag | Record is tagged `restricted` and the user is on its access list |
| A9 | Own crew | `record.crew_id` is one of the principal's crews. Crews come from spec 06 `workforce` and exist from R2. **Until crews exist, A9 fails closed**: a permission that carries A9 matches no record. A5 keeps its meaning (`created_by = me`). **A9 is attached to individual permission strings, not to a whole template,** and only to strings on crew-scoped records (for example `worker:view` for a foreman). Every other foreman string carries A1, A2 and A4 only, so an R1 foreman can still file daily reports, raise observations for the crew and run toolbox talks |

### 3.3 Permission catalogue

Format `resource:action`. Standard actions: `view`, `create`, `edit` (this catalogue uses `edit`, never `update`), `delete` (soft), `submit`, `review`, `approve`, `reject`, `close`, `reopen`, `export`, `comment`, `assign`, `admin`. Project-scoped unless marked **T** (tenant), **G** (group) or **O** (operator plane). **O** is the platform operator's plane (tenant provisioning and break-glass, ADR-0019): an (O) string is in no party ceiling and in no role template, the policy service always denies it on the tenant plane (reason `OPERATOR_PLANE_ONLY`), and a unit test fails if any role template holds one. (G) is not modelled yet, so a (G) string also always denies: do not mark a string (G) unless it is only ever used at group level. The catalogue is the single source of truth, kept in `packages/contracts`, and the API refuses to start if a route lacks a declared permission.

Columns: **Owner** is the module spec that defines the meaning of the resource (specs 02 to 07 define their own resources, spec 01 owns the platform ones). **Release** is the earliest release in which the resource exists. A permission whose release is later than the running release is inert and grants nothing. Names use lower-case letters, digits and underscores only.

Non-standard actions are kept only where the act is distinct in law or in contract practice:

- `certify`: a legal certification by a certifier (consultant or engineer), distinct from `approve`. Used by `ipc:certify`, `progress_report:certify`, `toc:certify` and `dlc:certify`.
- `instruct` (`variation:instruct`): issue a binding variation instruction to the contractor.
- `respond` (`back_charge:respond`, and `rfi:respond`, `ncr:respond`): answer a record raised against the actor's organisation.
- `authorise` and `issue` (on `ptw`): the two separate roles of the permit-to-work four-eyes rule (spec 04).

| Resource | Actions | Owner | Release | Notes |
| --- | --- | --- | --- | --- |
| `tenant` | `view`, `admin` (T), `export` (T), `offboard` (T) | 01 | R1 | Subscription, branding, retention policy |
| `organisation` | `view`, `create`, `edit`, `admin` (T), `export` (T) | 01 | R1 | Company records, trade licences. `export` is a guest exporting its own party data, own organisation only (A2). Default holder: Organisation admin (3.4.3) |
| `user` | `view`, `invite`, `edit`, `suspend`, `admin` (T), `invite_batch` (T) | 01 | R1 | Memberships. `invite_batch` sends up to 200 invitations in one request. The tenant admin invites organisations and people to the host tenant. An organisation admin batch-invites only its own organisation's staff (A2). Single invitations stay under `invite` |
| `role` | `view`, `create`, `edit` (T), `assign` (T, or project when held in project scope) | 01 | R1 | Custom roles. A project manager holds `role:assign` only for their own project (A1) |
| `project` | `view`, `create`, `edit`, `edit_site_settings`, `archive`, `admin` | 01 | R1 | Settings, calendars, hierarchy. `edit_site_settings` is narrower than `edit`: the site reporting settings (design 03), which the host company and the client change, and a contractor only where the project has one main contractor |
| `participant` | `view`, `invite`, `edit`, `remove`, `accept` | 01 | R1 | Parties on a project. `accept` is the invited organisation admin accepting an additional appointment. Default holder: Organisation admin (3.4.3) |
| `lbs` | `view`, `edit` | 01 | R1 | Location hierarchy |
| `wbs` | `view`, `edit` | 01 | R1 | Work breakdown |
| `calendar` | `view`, `edit` (T and project) | 01 | R1 | Business calendars |
| `rulepack` | `view`, `admin` (G) | 01 | R1 | Statutory packs: platform staff only. Tenants see, not edit |
| `document` | `view`, `create`, `edit`, `delete`, `download`, `export`, `legalhold` | 01 | R1 | Files and attachment links (ADR-0007) |
| `attachment` | `view`, `add`, `remove`, `annotate` | 01 | R1 | Inherits parent record permissions plus these. `annotate` draws on the annotation overlay and is not an attachment add |
| `workflow_template` | `view`, `create`, `edit`, `publish` | 01 | R1 | Approval chains |
| `approval_step` | `review`, `approve`, `reject`, `delegate`, `reassign` | 01 | R1 | Acts on assigned steps (A6) |
| `form_template` | `view`, `create`, `edit`, `publish`, `retire` | 01 | R1 | Forms builder |
| `form_submission` | `view`, `create`, `submit`, `approve`, `edit`, `export`, `withdraw` | 01 | R1 | Filled-in forms from the forms builder (U-07). `approve` decides a submission that feeds a workflow |
| `notification` | `view` | 01 | R1 | Own in-app feed: the recipient is always the caller (ADR-0015) |
| `notification_pref` | `view`, `edit` | 01 | R1 | Own preferences |
| `dashboard` | `view`, `create`, `edit`, `share`, `export` | 01 | R1 | Includes portfolio (G). `export` produces Excel or PDF (section 9) |
| `report` | `view`, `export` | 01 | R1 | Standard reports (section 9). Export obeys sensitivity classes. Specs 05 and 07 use `report:export` for commercial and finance exports |
| `report_schedule` | `view`, `create`, `edit` | 01 | R1 | Emailed reports |
| `my_work` | `read` | 01 | R1 | Own My Work inbox (section 5.2) |
| `ball_in_court` | `read` | 01 | R1 | Ball-in-court view across the project (section 5.1). Result rows are still filtered by A2 |
| `search` | `query` | 01 | R1 | Results filtered by per-record `view` |
| `audit_log` | `view`, `export` | 01 | R1 | Admin and compliance roles |
| `api_key` | `view`, `create`, `revoke` (T) | 01 | R2 | U-13 |
| `webhook` | `view`, `create`, `edit` (T) | 01 | R2 | U-13 |
| `import_job` | `create`, `view`, `commit` | 01 | R2 | U-12 |
| `signature` | `create`, `verify`, `revoke` | 01 | R1 | U-14. `revoke` is maker-checker for financial and contract templates |
| `drawing_pin` | `view`, `create`, `edit` | 02 | R1 | U-05. Owned by spec 02 (glossary C-3): the pin anchors to a `drawing` and survives revisions |
| `qr_code` | `view`, `generate`, `scan`, `revoke` | 01 | R1 | U-06. `scan` governs the signed-in redirect. `revoke` retires a token and is audited (ADR-0010 D2) |
| `portal_link` | `create`, `revoke`, `view` | 01 | R1 | Secure external links (U-08). Spec 02 external transmittal links use `portal_link:create` |
| `drawing` | `view`, `create`, `edit`, `submit`, `approve`, `publish`, `download`, `manage_register` | 02 | R1 | `publish` moves a revision to the Published container. `manage_register` administers the register and its numbering scheme |
| `transmittal` | `view`, `create`, `edit`, `send`, `acknowledge`, `void` | 02 | R1 | Formal issue of documents between parties |
| `submittal` | `view`, `create`, `edit`, `submit`, `review`, `approve`, `reject`, `close`, `acknowledge`, `check`, `send_subcontractor` | 02 | R1 | Material, shop-drawing and method-statement submittals. `review` comments, `approve` and `reject` apply a review code. `acknowledge` is the submitter's acknowledgement of code B comments. It is neither review nor edit. `check` is the main contractor's forward or return of a subcontractor submittal and never applies the consultant's approval codes `send_subcontractor` emails a decided revision to a record-only subcontractor of one's own company (L-083). |
| `subcontractor_contact` | `view`, `manage` | 02 | R1 | The people at record-only subcontractors who may be written to, private to the main contractor. A new contact is confirmed by a second person |
| `rfi` | `view`, `create`, `edit`, `submit`, `respond`, `close`, `reopen` | 02 | R1 | Requests for information. `respond` answers an RFI raised to the actor, `close` ends it, `reopen` returns it to open |
| `correspondence` | `view`, `create`, `edit`, `send`, `acknowledge` | 02 | R1 | Letters and instructions |
| `noc` | `view`, `create`, `edit`, `submit`, `record_decision`, `approve`, `close`, `view_fee`, `accept` | 02 | R1 | Authority permit and NOC record. `approve` is the owner sign-off before submission. `view_fee` reveals permit fees (S2). `accept` is the consultant or PMC acceptance for `needsAcceptance` (authority approvals design) |
| `dsr` | `view`, `create`, `edit`, `submit`, `review`, `approve`, `export` | 03 | R1 | Daily site reports. `edit` on a draft is limited to the author (A5) for the Foreman and the Surveyor only. A site engineer, the project manager and a consultant engineer may finish a colleague's draft. `approve` is the consultant or developer counter-signature |
| `progress` | `view`, `edit`, `verify` | 03 | R1 | `edit` enters claimed physical progress. `verify` is the consultant verification or adjustment |
| `progress_report` | `view`, `edit`, `submit`, `certify`, `record_submission`, `export`, `acknowledge` | 03 | R1 | Live report in government formats. `submit` sends it for certification, `certify` is the consultant certification, `record_submission` records filing with an authority. `acknowledge` is the developer's receipt |
| `report_profile` | `view`, `edit` | 03 | R1 | Authority report formats. `edit` is the tenant cosmetic layer only (ADR-0006) |
| `meeting` | `view`, `create`, `edit`, `acknowledge` | 03 | R1 | Weekly site meetings. `create` schedules the series. `edit` covers agenda and attendance. `create` and `edit` need the caller's organisation to be the chair of the series (chair rule, meetings design) |
| `minutes` | `view`, `create`, `issue`, `comment`, `approve` | 03 | R1 | Minutes of meeting. `create` drafts, `issue` is the configured issuer: the caller's organisation is the organisation the series names as issuer. `approve` is the series approver: the caller's organisation is the organisation the series names as approver (chair or consultant) |
| `meeting_action` | `view`, `create`, `edit`, `close`, `assign` | 03 | R1 | `edit` is limited to own items where the spec says so (A5). `assign` reassigns. `edit` also applies to an item assigned to the caller or the caller's organisation (assignee rule) |
| `evidence` | `view_original` | 03 | R1 | Download the original untouched photo or file (U-18) |
| `schedule` | `view`, `import`, `baseline` | 03 | R1 | Import schedules and create or lock baselines. R1 covers the CSV baseline only (baseline-lite). Import from P6 and MSP and the other schedule features stay R2 |
| `evm` | `view_progress`, `view_cost` | 03 | R2 | `view_cost` is S2 |
| `delay_event` | `view`, `create`, `edit`, `link_evidence` | 03 | R1 | Delay events and their evidence chain (U-23) |
| `itp` | `view`, `create`, `edit`, `submit`, `approve` | 04 | R1 | Inspection and test plans. `edit` covers templates |
| `wir` | `view`, `create`, `edit`, `submit`, `inspect`, `approve`, `reject`, `close`, `release_hold` | 04 | R1 | `release_hold` signs off a hold point. `inspect`: the inspector is not the person who raised the WIR (R-54) |
| `mir` | `view`, `create`, `edit`, `submit`, `inspect`, `approve`, `reject`, `close` | 04 | R1 | Material inspection requests. `inspect` records the inspection result, `approve` and `reject` apply it |
| `ncr` | `view`, `create`, `edit`, `issue`, `respond`, `verify`, `close`, `reopen`, `accept_capa`, `view_cost`, `decide_cost` | 04 | R1 | `view_cost` reveals cost and back-charge fields (S2). `close`: not the person who raised the CAPA (R-54). `decide_cost` records the cost decision on an NCR (yes or no, reason), with or without a subcontract (quality design request I, pending #139). It belongs to the organisation that appoints subcontractors and to the developer side for nominated subcontractors: the contractor QA/QC roles, the developer representative and the PMC. No consultant-class and no subcontractor-class role holds it. It reveals no amount (L-039). `ncr:edit` stays out of the developer ceiling |
| `labtest` | `view`, `create`, `edit`, `review` | 04 | R1 | Laboratory test records |
| `hse_observation` | `view`, `create`, `edit`, `assign`, `close` | 04 | R1 | Safety observations |
| `heat_log` | `view`, `create` | 04 | R1 | Heat-stress readings and controls. Entries naming a worker are health data (class H, section 3.5) |
| `midday_schedule` | `manage`, `approve` | 04 | R1 | The summer midday-break schedule and its exemptions. `approve` is the HSE manager's exemption approval (spec 04 R-30, product policy) |
| `man_hours` | `view`, `create` | 04 | R1 | Man-hours per organisation and period, entered in R1 and later fed from timekeeping |
| `ptw` | `view`, `create`, `edit`, `submit`, `issue`, `authorise`, `renew`, `suspend`, `close` | 04 | R1 | Permit to work. `issue` and `authorise` are separate roles (four-eyes rule) |
| `incident` | `view`, `create`, `edit`, `investigate`, `close`, `export`, `view_person`, `notify_authority`, `view_medical`, `resume_work` | 04 | R1 | `view_person` reveals injured-person identity (S3). `view_medical` reveals health details (class H): the employer's HSE manager and its medical or HR officer only. It is narrower than `view_person`, which the consultant HSE adviser also holds. `resume_work` ends a stoppage: the main contractor HSE manager or project manager |
| `tbt` | `view`, `create`, `edit`, `record_attendance`, `view_attendance` | 04 | R1 | Toolbox talks and inductions. `record_attendance` also records induction results (the presenter rule applies) |
| `hsekpi` | `view`, `export` | 04 | R1 | HSE KPI dashboard |
| `green` | `view`, `create`, `edit`, `approve` | 04 | R4 | Sustainability credits |
| `waste` | `view`, `create` | 04 | R4 | Waste log |
| `envlog` | `view`, `create` | 04 | R4 | Environmental log |
| `tc` | `view`, `create`, `execute`, `witness` | 04 | R4 | Testing and commissioning |
| `snag` | `view`, `create`, `edit`, `assign`, `fix`, `verify`, `close` | 04 | R1 | `close` is the final acceptance |
| `toc` | `view`, `create`, `submit`, `review`, `certify`, `approve` | 04 | R1 | Taking-over certificate (handover design). `create` and `submit` are the contractor. `review` is the consultant's inspection and recommendation. `certify` is a legal certification and is never reused for an inspection. `approve` is the developer acceptance |
| `dlc` | `view`, `create`, `certify` | 04 | R4 | Defects liability completion certificate |
| `warranty` | `view`, `create`, `edit` | 04 | R4 | Warranty and O&M data |
| `closeout` | `view`, `create`, `edit`, `submit`, `review`, `approve`, `reopen`, `admin` | 04 | R1 | Close-out items and the handover package (handover design). `review` is the contractor check and the consultant review. `approve` is the employer side (waive, not applicable). `admin` is the handover settings |
| `dlp` | `view`, `create`, `edit`, `classify`, `close` | 04 | R4 | **No role holds it (L-049: no post-handover phase).** Kept until spec 04 is edited. Defects liability helpdesk tickets |
| `cobie` | `export` | 04 | R4 | COBie handover export (U-28) |
| `facility_asset` | `view`, `create`, `edit` | 04 | R4 | Handover asset (`FAS-`), source of the COBie export. Not a plant asset (spec 06) |
| `boq` | `view`, `create`, `edit`, `view_price`, `edit_price`, `submit`, `review`, `approve` | 05 (`boq`) | R2 | S2. Consultant roles see items and quantities, never rates: rates sit in their own private rows behind `view_price` and `edit_price`, which no consultant holds (L-062, design `bill-of-quantities.md`) |
| `rate_buildup` | `view`, `create`, `edit` | 05 (`boq`) | R2 | Owner organisation only (S1) |
| `tender` | `view`, `create`, `edit`, `submit`, `approve` | 05 (`boq`) | R2 | S1. `approve` is bid approval |
| `bid_decision` | `view`, `create`, `approve` | 05 (`boq`) | R2 | Bid or no-bid scorecard (S1) |
| `rfq` | `view`, `create`, `edit`, `submit`, `approve`, `close`, `issue`, `evaluate`, `recommend`, `award` | 05 (`boq`) | R2 | One RFQ engine owned by 05 `boq`, with `purpose` = `tender`, `purchase` or `subcontract` (leader ruling, integration map G-39). 05 defines the first six actions. 06 `supply-chain` (R3) adds `issue`, `evaluate`, `recommend`, `award`. Supplier prices are confidential until close (S2) |
| `contract` | `view`, `create`, `edit`, `approve`, `close`, `view_value` | 05 (`contracts`) | R1 (`view`, `create`, `edit`, `view_value`), R2 (`approve`, `close`) | Contract register (S2). `view` shows the register without amounts. `view_value` is the contract value: only the employer's and the contractor's commercial roles of that contract, never a consultant role; row security still decides which contract (contracts design) |
| `contract_notice` | `view`, `create`, `edit` | 05 (`contracts`) | R2 | Contract notices in both directions (glossary C-19) |
| `contract_event` | `view`, `create` | 05 (`contracts`) | R2 | Manual taking-over and defects-period-end events (integration map G-09) |
| `ipc` | `view`, `create`, `edit`, `submit`, `certify`, `approve`, `export`, `view_amount` | 05 (`contracts`) | R1 | Payment claim status. Every action but `view_amount` opens the status record only, never an amount (spec 05 §5.0, L-062). `view_amount` reads the amount row, which belongs to the raising contractor. `certify` is the consultant step and `approve` the client step |
| `subcontract` | `view`, `create`, `edit`, `approve`, `close` | 05 (`contracts`) | R2 | S2 |
| `subcontract_payment` | `view`, `create`, `edit`, `submit`, `review`, `approve` | 05 (`contracts`) | R2 | Subcontract payment certificates |
| `variation` | `view`, `create`, `edit`, `submit`, `review`, `approve`, `reject`, `instruct` | 05 (`contracts`) | R1 | `instruct` issues a variation instruction |
| `eot_claim` | `view`, `create`, `edit`, `submit`, `review`, `approve`, `reject` | 05 (`contracts`) | R1 | Extension of time claims. `ContractDates.get` is read under `project:view` and returns dates only, never amounts. `eot_claim:view` shows the claim (its time part is WSH, its cost part is a CON row) |
| `back_charge` | `view`, `create`, `edit`, `approve`, `close`, `respond` | 05 (`contracts`) | R2 | `respond` is the subcontractor response |
| `bond` | `view`, `create`, `edit`, `close` | 05 (`contracts`) | R2 | Bonds and guarantees |
| `insurance_policy` | `view`, `create`, `edit` | 05 | R2 | Policy numbers are S2 |
| `risk` | `view`, `create`, `edit`, `close` | 05 | R2 | Risk register |
| `dispute_matter` | `view`, `create`, `edit`, `close` | 05 | R4 | Disputes vault (own side only) |
| `feasibility_model` | `view`, `create`, `edit`, `approve` | 05 | R4 | Developer pro-forma (S1). Release set by spec 05 BP-2.1.1 (R4) |
| `mobilisation` | `view`, `create`, `edit`, `approve` | 05 (`contracts`) | R2 | Site handover certificate and facilities. Release set by spec 05 BP-2.3.1 (R2) |
| `jv_venture` | `view`, `create`, `edit`, `approve` | 05 | R4 | Joint ventures and shares (S1) |
| `cashflow_forecast` | `view`, `create`, `edit`, `export` | 05 | R2 | Forecast versions (S1) |
| `worker` | `view`, `create`, `edit`, `view_identity`, `view_wage`, `offboard`, `export` | 06 (`workforce`) | R2 (`offboard`, `export`: R3) | Personnel records (S3 and S4). Labourers have no login. The minimal worker core (name, employer, trade, status) ships in R2, and until then R1 spec 04 records use named-person fields (ADR-0010 D6, G-26) |
| `worker_document` | `view`, `create`, `edit`, `verify` | 06 (`workforce`) | R3 | `verify` must be a different user from the creator |
| `worker_certificate` | `view`, `create`, `verify`, `revoke` | 06 (`workforce`) | R3 | Skill and trade certificates |
| `competency_requirement` | `view`, `edit` | 06 (`workforce`) | R3 | Competency matrix (S1) |
| `attendance_device` | `view`, `manage`, `approve` | 06 (`workforce`) | R1 | Device registry (06) and device credentials (01). `approve` activates a pending device and must be a different user from the enroller (ADR-0010 D1). Moved to R1 by L-053 (RULINGS section 6, device attendance) |
| `attendance_review` | `view`, `decide` | 06 (`workforce`) | R1 | Review queue for unverified device events. `decide` confirms or rejects an event. Decisions on events from a revoked device need a security supervisor who is not the device enroller (ADR-0010 D4). The contractor's project manager may also decide, so a site without a timekeeper or security supervisor can clear the queue (the main contractor acts for its record-only subcontractors). No consultant or developer class holds it. Nobody decides on an event of their own |
| `attendance_event` | `view`, `create`, `approve` | 06 (`workforce`) | R1 | Append-only attendance events and the ingest side (ADR-0010 D6, G-26). `create` enters a manual or corrective event, and a manual event needs `approve` from a supervisor who is not its recorder (ADR-0010 D3, R-52). Device events arrive through the ingest API and need no permission |
| `attendance_day` | `view`, `correct`, `approve` | 06 (`workforce`) | R3 | Attendance days built from confirmed events. Attendance days, timesheets and payroll are R3 |
| `timesheet` | `view`, `allocate`, `approve` | 06 (`workforce`) | R3 | Hours allocated to WBS or variation |
| `payroll` | `view`, `prepare`, `approve`, `export` | 06 (`workforce`) | R3 | S4. `prepare` and `approve` need different users |
| `wps` | `generate`, `submit`, `view_ack` | 06 (`workforce`) | R3 | SIF generation and bank submission (S4) |
| `camp` | `view`, `manage` | 06 (`workforce`) | R3 | Camps, beds, manifests |
| `mr` | `view`, `create`, `submit`, `review`, `approve`, `close` | 06 (`supply-chain`) | R3 | Material requisitions |
| `po` | `view`, `create`, `submit`, `approve`, `issue`, `amend`, `cancel`, `close` | 06 (`supply-chain`) | R3 | Purchase orders. Approval depends on value tier |
| `shipment` | `view`, `create`, `edit`, `close` | 06 (`supply-chain`) | R3 | Shipments and customs tracking |
| `landed_cost` | `view`, `finalise` | 06 (`supply-chain`) | R3 | Landed-cost sheet |
| `vendor` | `view`, `create`, `prequalify`, `approve`, `suspend`, `score` | 06 (`supply-chain`) | R3 | Vendor master and scorecards |
| `grn` | `view`, `create`, `inspect`, `accept`, `reject` | 06 (`supply-chain`) | R3 | Goods received notes |
| `stock` | `view`, `issue`, `transfer`, `adjust`, `count` | 06 (`supply-chain`) | R3 | Stock movements |
| `pour` | `view`, `create`, `approve`, `record`, `close` | 06 (`supply-chain`) | R3 | Concrete pour requests and load logs. `create` requests a pour |
| `plant` | `view`, `create`, `edit`, `hire`, `assign` | 06 (`supply-chain`) | R2 | Plant register and hire |
| `plant_certificate` | `view`, `create`, `verify` | 06 (`supply-chain`) | R2 | Plant inspection certificates |
| `booking` | `view`, `create`, `approve`, `check_in` | 06 (`supply-chain`) | R2 | Site logistics booking (U-19) |
| `lesson` | `view`, `create`, `review`, `publish` | 06 | R3 | Lessons learned (U-30) |
| `budget` | `view`, `edit`, `approve`, `override` | 07 | R4 | `override` allows over-commitment with a reason |
| `commitment` | `view` | 07 | R4 | Committed cost |
| `actual` | `view` | 07 | R4 | Actual cost |
| `forecast` | `view`, `submit`, `approve` | 07 | R4 | Forecast and cost to complete |
| `revenue` | `run`, `approve` | 07 | R4 | Revenue recognition run |
| `wip` | `view` | 07 | R4 | WIP and over or under billing |
| `taxinvoice` | `view`, `create`, `issue`, `cancel`, `review`, `correct` | 07 | R4 | Tax invoices and credit notes. `review` clears a draft flagged for tax review and `correct` opens and decides the correction of a rejected e-invoice (spec 07 R-31). Maker-checker: the Tax officer makes with `review` and `correct`, and the Finance manager checks with `issue`, which approves a draft and the credit path (spec 07 5.1). `cancel`: the creator of the invoice cannot approve its cancellation (R-54) |
| `vendorinvoice` | `capture`, `approve` | 07 | R4 | Vendor invoice and input VAT |
| `trn` | `view`, `verify`, `override` | 07 | R4 | TRN registry. `override` needs a reason and a second approver, and the overrider is not the user who captured the vendor invoice (R-54) |
| `vat` | `view` | 07 | R4 | VAT ledger |
| `vatreturn` | `prepare`, `approve` | 07 | R4 | VAT return worksheet |
| `rcm` | `review`, `approve` | 07 | R4 | Reverse charge |
| `ct` | `tag`, `approve` | 07 | R4 | Corporate tax tags and schedule |
| `tp` | `view`, `manage` | 07 | R4 | Transfer pricing register |
| `fx` | `manage`, `revalue`, `approve` | 07 | R4 | FX rates and revaluation |
| `payment` | `view`, `create`, `approve` | 07 | R4 | Receipts and payments, including those created when a PDC clears (spec 07 5.3). `create` is the maker and `approve` is the checker, who must not be the creator (R-53). Spec 07 has no payment approval step yet, so a spec change is required (threat model D-13). Payments out are also checked upstream by `vendorinvoice:approve` |
| `bank_profile` | `view`, `edit` | 07 | R4 | Bank clearing lag, cut-off time and banking calendar. Changes keep a history (spec 07). Spec 07 states no second approver, so none is defined |
| `pdc` | `view`, `create`, `edit`, `early_deposit` | 07 | R4 | Post-dated cheque register. `edit` updates status |
| `journal` | `review`, `approve`, `export` | 07 | R4 | Journal batches. `approve`: the preparer cannot approve (R-54) |
| `erp` | `configure` | 07 | R4 | ERP connector and account mapping |
| `period` | `close`, `reopen` | 07 | R4 | Period close and lock |
| `margin` | `view` | 07 | R2 (tender margin), R4 (finance) | High-sensitivity margin, EAC, CTC and rates (S1) |
| `vatpolicy` | `configure` | 07 | R4 | Retention VAT mode and finance policy settings |
| `blocker` | `view`, `create`, `edit`, `acknowledge`, `assign`, `close` | 01 | R1 | Cross-party blocker register (U-38). Site status, WSH, no amounts. `edit` and `close` carry the blocking-side and blocked-side rules of the blocker design section 4; `acknowledge` is taking on and clearing a blocker your own company holds |
| `deviation` | `view`, `create`, `edit`, `submit`, `review`, `approve`, `reject` | 05 | R1 | Deviation register (variations and deviations design). `create` by the owner side (developer, PMC, PQS) and by the `subcontractor` class is limited to kind `sample_mismatch`: the register returns `403 FORBIDDEN` for any other kind (a resource attribute, not an action). `approve` and `reject` are for the owner and for consultant types that hold the `engineer` contract role. The WSH row carries no amount, the cost is a CON row |
| `authority_inspection` | `view`, `comment`, `create`, `edit`, `record_result`, `close_action`, `action_done` | 04 | R1 | Authority inspections and their comment actions (authority approvals design). `view` is in the 3.3.1 baseline. `comment` is not in the baseline: consultant-class and developer-class roles only. `create`, `edit` and `record_result` are contractor-side. `action_done` is the action owner's organisation (A2). Replaces the interim use of the WIR permissions in the quality design |
| `soil_investigation` | `view`, `create`, `edit`, `witness` | 04 | R1 | Soil investigation record. `view` is in the baseline. `witness` is the supervision consultant |
| `site_certified_item` | `view`, `create`, `edit` | 04 | R1 | Site items that need a statutory certificate. `view` is in the baseline |
| `periodic_report` | `view`, `create`, `edit` | 04 | R1 | Periodic authority or consultant reports. `view` is in the baseline |
| `org_chart` | `view` | 01 | R1 | Project organisation chart: names, roles and companies only (staff documents design). In the baseline |
| `approved_sample` | `view`, `edit`, `tag`, `withdraw`, `retract` | 02 | R1 | Approved material samples (material samples design). WSH, no amounts. `view` is in the baseline. `edit` is the contractor, subcontractor and consultant classes. `tag` (the seal tag), `withdraw` and `retract` are the consultant class only |
| `baseline` | `acknowledge`, `approve` | 03 | R1 | Programme baseline. `acknowledge` is receipt of the baseline lock and is not approval. `approve` is used when the project setting `baseline.approvalMode` is `approve` (default holder: the lead consultant) |
| `milestone` | `view`, `edit`, `certify` | 03 | R1 | Milestones and the handover countdown. `certify` is the consultant |
| `look_ahead` | `view`, `edit` | 03 | R1 | Look-ahead list (R1-lite) |
| `markup` | `view`, `create` | 02 | R1 | Review markup layers on submittals and drawings. Separate record, separate visibility |
| `drawing_note` | `create` | 02 | R1 | A private note or mark on an issued drawing, and sharing it (markup design 2b). No `view`: whoever opens the drawing (`drawing:view`) sees the shared notes. Not an official act, unlike a `markup` of a review |
| `review_action` | `close`, `verify`, `reject_closure` | 02 | R1 | Actions raised by "approved with comments". `close` is the submitter with a justification. `verify` and `reject_closure` are the reviewer: rejecting a closure reopens the work and must not ride on `submittal:review` |
| `wir_comment_action` | `close` | 04 | R1 | Closes and accepts the comment actions of a WIR |
| `stamp` | `view`, `manage`, `revoke`, `apply` | 01 | R1 | Organisation stamp (digital signatures design). `apply` also needs the user to be an authorised signatory on the stamp. `manage` and `revoke` are the Organisation admin only (3.4.3, own organisation, A2), with a second person for `revoke` |
| `invitation` | `view` (T), `revoke` (T) | 01 | R1 | Invitations in the tenant onboarding design. Resend uses `user:invite` |
| `operator_access` | `view` (T), `consent` (T) | 01 | R1 | Support access to the tenant. `consent` is the tenant admin with step-up. There is no operator plane (L-059) |
| `user_session` | `revoke` (T) | 01 | R1 | ADR-0011 D12. Revokes a user's sessions |
| `delivery` | `view`, `create`, `edit` | 06 (`supply-chain`) | R1 | Deliveries (deliveries and site stock design, section 4). `edit` covers receive, cancel, link a material and dispose. Project-visible within the WSH filters: A2 limits a contractor-side viewer to its own organisation. The cost consultant (PQS) holds none |
| `site_stock` | `view`, `issue`, `adjust` | 06 (`supply-chain`) | R1 | Site stock balances and ledger (deliveries and site stock design). `issue` and `adjust` are the contractor and subcontractor classes, on their own stock (A2) |
| `ai_hint` | `view`, `request`, `adopt`, `feedback` | 02 | R1 | AI review hints (AI review hints design). The routes return 404 while the project switches are off. `adopt` creates a draft review comment and also needs `submittal:review`. A caller reads only the hints of its own organisation (A2) |
| `ai_document` | `exclude` | 02 | R1 | The uploader excludes an attachment version from AI processing. One click, allowed even when the project switch is on. Audited |
| `ai_settings` | `view` (T and project), `edit` (T and project) | 02 | R1 | The AI switches of the tenant and of a project (hints and assistant design). Both switches are audited |
| `code_basis` | `view`, `edit` | 02 | R1 | The project's code basis for AI hints. `view` is in the 3.3.1 baseline, `edit` is the Tenant admin |
| `ai_platform` | `unlock_government` (T) | 01 | R1 | Platform administrator only. Needs the stored written approval and the classification label of a government tenant. Audited (AI hints design, section 7) |
| `ai_assistant` | `use` | 01 | R1 | The project assistant (assistant design, ADR-0008 Amendment 2). In the 3.3.1 baseline. The policy service still limits what each tool returns |
| `material_check` | `view`, `create` | 02 | R1 | Client or consultant check of a delivered material against its approved sample (material samples design). `view` is in the 3.3.1 baseline. A `differs` result raises a `sample_mismatch` deviation, which needs `deviation:create` |
| `client_decision` | `view`, `create`, `edit`, `submit`, `approve`, `close` | 01 | R1 | Client decisions and the owner's Monday brief (client decisions design). `view` is in the 3.3.1 baseline and is scoped by grant (A1, A2). `approve` is the developer class (the developer and the PMC). The originators are the consultant and contractor classes (rule R-CD-2) |
| `responsibility` | `view`, `edit` | 01 | R1 | Responsibility matrix (responsibility matrix design). `view` is in the 3.3.1 baseline. `edit` carries the written-out rule of that design, section 5 |
| `emergency_plan` | `view`, `edit` | 04 | R1 | Site emergency plan and contact tree (emergency contact tree design). `view` is in the 3.3.1 baseline. `edit` carries the written-out rule of that design, section 4 |
| `project_stage` | `view`, `reopen`, `admin` | 01 | R1 | Project stage (design, tender, permits, construction, testing, completion, handover). `view` is in the 3.3.1 baseline. `reopen` and `admin` are the employer side. `admin` opens a project that joins late and marks early works (tender design 2.1 and 2.3). Advancing a stage is a port, not a permission (tender design) |
| `incident_action` | `complete` | 04 | R1 | The owner of a corrective action marks it done without holding `incident:edit` (HSE incidents design) |
| `incident_cost` | `view`, `edit` | 04 | R1 | Cost and claim entries of an incident. CON: scoped by contract. The consultant class holds neither. Reading it never rides on `incident:view` |
| `incident_access` | `grant`, `revoke` | 04 | R1 | The employer's HSE manager widens or withdraws access to the private incident tables by user, role or participant, for its own employees' cases only |
| `tender_package` | `view`, `create`, `edit`, `issue`, `cancel` | 05 (`tender`) | R1 | Tender package (tender design). TND class. The `main_contractor` type runs its own subcontract tenders; the `lead_consultant` type runs the owner's main-contract and MEP tenders, which the developer reads. Subcontract invitees never sign in (L-061) |
| `tender_invitation` | `view`, `create`, `edit` | 05 (`tender`) | R1 | Invitations to bid. `edit` is the bidder's accept or decline |
| `tender_clarification` | `view`, `create`, `answer`, `publish` | 05 (`tender`) | R1 | `create` is the bidder's question. `answer` and `publish` are the runner's |
| `tender_addendum` | `view`, `create`, `issue`, `edit` | 05 (`tender`) | R1 | `edit` is the bidder's acknowledgement |
| `tender_bid` | `view`, `create`, `edit`, `submit`, `withdraw`, `open` | 05 (`tender`) | R1 | `create`, `edit`, `submit` and `withdraw` are the bidder's. `open` is the sealed-bid opening and needs a fresh step-up. `view` for host roles only after opening |
| `tender_evaluation` | `view`, `create`, `score`, `review` | 05 (`tender`) | R1 | Technical and commercial evaluation. `review` is the chair or PQS check |
| `tender_price` | `view`, `edit` | 05 (`tender`) | R1 | S1. Commercial roles only. The technical evaluator never holds it. `edit` is the price normalisation |
| `tender_award` | `view`, `recommend`, `approve`, `reject` | 05 (`tender`) | R1 | Award recommendation and the employer's decision |
| `plant_hire` | `view_cost`, `create`, `edit`, `amend`, `confirm`, `reconcile` | 06 (`supply-chain`) | R3 | Hire orders, charges and reconciliation. CON: scoped by contract. The consultant and developer classes hold none (L-039). `plant:hire` stays for the register-side act |
| `plant_timesheet` | `view`, `create`, `sign`, `dispute`, `correct` | 06 (`supply-chain`) | R2 | Signing is a different duty from editing. Suppliers have no login (L-061): the hiring organisation records hours, condition and any supplier dispute. Other parties see timesheets only through the aggregate plant board (`plant:view`) |
| `plant_offhire` | `request`, `confirm` | 06 (`supply-chain`) | R2 | The user site requests, the hirer confirms |
| `plant_condition` | `create`, `sign` | 06 (`supply-chain`) | R2 | On-hire and off-hire condition reports |
| `lift_plan` | `view`, `create`, `edit`, `submit`, `approve`, `activate`, `close` | 06 (`supply-chain`) | R2 | Lifting is not a generic permit edit. The author never approves a step (SEGREGATION_OF_DUTIES, ADR-0014) |
| `weather_rule` | `view`, `manage` | 06 (`supply-chain`) | R2 | Weather limits are safety data |
| `weather_observation` | `create` | 06 (`supply-chain`) | R2 | A weather reading entered on site |
| `weather_hold` | `view`, `clear` | 06 (`supply-chain`) | R2 | `clear` needs a re-examination report where the rule says so |
| `attendance_headcount` | `view` | 06 (`workforce`) | R1 | Headcounts by company and trade, never a named worker (the labour widget of the client, the consultant and the main contractor reads this, not `man_hours:view`). Fewer than 5 people fold into one row (RULINGS section 6). In the 3.3.1 baseline |
| `person_document` | `view`, `create`, `edit`, `export`, `view_health` | 06 (`workforce`) | R1 | Staff documents of the domains identity, immigration, employment, insurance, medical, licence and training (staff documents design). Org-owned: the employer reads (A2). `view_health` is needed in addition for health rows unless the organisation is self-attested (R-54). Replaces `worker_document` |
| `person_certificate` | `view`, `create`, `edit` | 06 (`workforce`) | R1 | Domain `competency`. Org-owned. Replaces `worker_certificate` |
| `company_document` | `view`, `create`, `edit` | 06 (`workforce`) | R1 | Company licences and insurances. Org-owned |
| `compliance_status` | `view`, `view_counts` | 06 (`workforce`) | R1 | `view` reads named rows and needs a grant. `view_counts` reads the WSH counts and company flags. Group roll-up is a later release, so no (G) mark (it would deny today) |
| `compliance_settings` | `view` (T), `edit` (T) | 06 (`workforce`) | R1 | Tenant and organisation settings of the compliance module |
| `document_type` | `view`, `edit` (T) | 06 (`workforce`) | R1 | Document types and their domain |
| `document_requirement` | `view`, `edit` (T) | 06 (`workforce`) | R1 | Which document types a role or trade must hold |
| `pro_case` | `view`, `create`, `edit`, `process`, `assign` | 06 (`workforce`) | R1 | PRO cases (visa, ID and licence processing). Org-owned. `process` is held by the company PRO under the case-grant condition A10, which is not modelled yet (open question P-CAT-3) |
| `expiry_watch` | `view` | 06 (`workforce`) | R1 | The expiry calendar. What a caller sees is decided by each row's class |
| `position` | `create`, `edit`, `remove` | 01 | R1 | Seats of the project organisation chart. A participant edits its own seats (A2) |
| `bim_link` | `view`, `create`, `edit` | 02 | R2 | Links to BIM models (document control design). The register slice waits for R2 |
| `chat_dm` | `view`, `create` | 01 | R1 | Direct messages (ADR-0020). Needs A1. The reach rule of ADR-0020 D4 adds to it and is not an ABAC condition. Labourers have no chat |
| `chat_channel` | `view`, `create`, `admin` | 01 | R1 | `admin` sets the project reach profile (`off` or `linked`) and moderates. The contract reach flags are set by `chat_channel:admin` of the main contractor's participant, not of the host |
| `chat_message` | `create`, `edit`, `delete`, `export` | 01 | R1 | `edit` and `delete` apply to own messages inside the windows of ADR-0020 D8. `export` is two-person |
| `chat_hold` | `admin` | 01 | R1 | Legal hold on chat. Tenant legal or project administrator |

Entries owned by other specs are authoritative here for naming. A spec that needs a new resource or action proposes it through §13. Rule R-34 requires every `resource:action` string in a role template to exist in this catalogue. The script `scripts/check_permission_catalogue.py` enforces it for all specs: it fails on a duplicate pair, on a resource defined in two rows, on any backticked `resource:action` token (including role-template grants in 3.4.2 to 3.4.4) or bare token in a fenced diagram that is not defined here, and on any action in a 3.4.1 party-template cell that is not defined for its resource.

#### 3.3.1 Baseline permissions

Every project role below also holds this explicit baseline. It is listed once to avoid repeating it in every row and is expanded into each role at install time.

`search:query`, `my_work:read`, `notification:view`, `notification_pref:view`, `notification_pref:edit`, `attachment:view`, `attachment:add`, `drawing_pin:view`, `qr_code:view`, `qr_code:scan`, `signature:create`, `dashboard:view`, `org_chart:view`, `approved_sample:view`, `deviation:view`, `authority_inspection:view`, `soil_investigation:view`, `site_certified_item:view`, `periodic_report:view`, `attendance_headcount:view`, `code_basis:view`, `ai_assistant:use`, `client_decision:view`, `responsibility:view`, `emergency_plan:view`, `project_stage:view`, `material_check:view`, `calendar:view`, `document_type:view`.

`document_type:view` is the list of document names every upload screen needs: it holds no personal data, so every signed-in member reads it (RULINGS does not restrict it; the party limits of L-061 are about people and their documents).

`attachment:add` and `signature:create` apply only to records on which the role has another action that writes or decides (A6 still applies).

### 3.4 Role templates

Templates are installed on project creation and may be cloned and edited by the host tenant. Every cell below is an explicit list of actions on the resource named in the row. Read `submittal` with cell `view, approve` as the strings `submittal:view` and `submittal:approve`. Every string must exist in the catalogue (R-34). The baseline in 3.3.1 is added to every role.

#### 3.4.1 Party-type templates

These are the defaults for any member of a participant organisation who holds no more specific site role. They set the **ceiling** for the party. **Hard rule: a default grant must be inside the ceiling of every party its role lists.** A grant in 3.4.2, 3.4.3 or 3.4.4 that is above the ceiling of a listed party is an error, and the policy generator fails on it. A role that is shared by several parties is split into one row per party when the parties need different grants (for example the two document controllers in 3.4.2).

- **Baseline.** The baseline permissions in 3.3.1 are implicitly inside every ceiling. They are not repeated in the table, except `attendance_headcount:view`: every role holds it, and only the classes its row names can use it.
- **Resources without a row.** A resource that has no row in this table has no party ceiling in the table, and its grants are limited only by the role rows (for example `lbs`, `project`, `participant`).
- **Tenant-level permissions.** `audit_log:view`, `audit_log:export` and `document:legalhold` sit in no party ceiling on purpose. They are held only by host-tenant roles (Tenant admin, and the Read-only auditor for the `audit_log` pair), which are not party roles. They are the only permissions with a row here that are outside every ceiling.
- **Classes, not types.** The columns are the nine party **classes** (section 3.7). A party type inherits the ceiling of its class and may only narrow it. The existing ids `developer`, `consultant`, `contractor`, `subcontractor` and `supplier` keep their meaning as class ids. The new classes are `verifier` (testing laboratory, third-party inspection agency, commissioning agent), `financier` (insurer broker, bonding bank), `authority` and `operator` (facilities management). **`financier`, `authority` and `operator` are record-only classes (so are the types `master_developer`, `insurer_broker` and `bonding_bank`): they have no role templates and no logins, so their columns are `none` throughout.**
- **Ceiling extensions made for the party model (L-039, L-040).** The `developer` ceiling gains `submittal:review` and `submittal:reject`, so the client and its delegates (PMC, cost consultant) can act on submittals under the client's delegated authority. The `consultant` ceiling gains `noc:create`, `noc:edit` and `noc:submit`, so the lead consultant can obtain design-stage approvals (for example a building permit). **Only the lead consultant and the owner-appointed MEP consultant keep them** (section 3.7). `noc:record_decision` and `noc:close` stay in the `contractor` class only: the main contractor is responsible for authority records. The contractor class ceiling is unchanged and the main contractor remains primarily responsible for uploading and maintaining NOCs and permits (L-040).
- **NCR cost (L-039).** `ncr:view_cost` is held by the `developer` and `contractor` classes only and is **contract-scoped**: it reads the NCR's CON cost row (section 4.6), so a viewer sees a cost only for a contract their participant is a party to. It is removed from the `consultant` class, because an NCR against a domestic subcontractor carries a back-charge or estimated cost that would reveal a subcontract price. The Resident engineer role loses it too.
- **Catalogue v3 ceiling changes (R1 designs).** `snag:verify`, `ncr:accept_capa`, `ncr:close` and `dsr:review` join the `contractor` ceiling (QA/QC verification, contractor-issued NCRs, the project manager's review before a report is submitted). `minutes:approve` joins the `consultant` and `contractor` ceilings (the series approver can be the chair or the consultant). `submittal:acknowledge` joins the `contractor` and `subcontractor` ceilings. `noc:accept` joins the `developer` (PMC) and `consultant` ceilings. `progress_report:acknowledge` joins the `developer` ceiling. The `deviation` row is new: `create` on the `developer` and `subcontractor` ceilings is limited to kind `sample_mismatch` (a resource attribute that the register enforces with `403 FORBIDDEN`, not a separate action), so the client side and the subcontractors can report a mismatch they find on site and nothing else. **`ncr:edit` on the `developer` ceiling (request H of the quality design) is refused** because the ceiling cannot express "limited to recording the back-charge decision" and the client could edit any NCR. The narrower `ncr:decide_cost` joins the `developer` and `contractor` ceilings instead (leader ruling, replacing the earlier back-charge-only decision string), held by the contractor QA/QC roles and the developer roles.
- **Authority certificates (M12-2a).** `noc:create` joins the `developer` ceiling: the host, who is a developer or a consultant (L-084), also files certificates. It is granted to the seats that may accept an item (project director, resident engineer, lead design manager). A seat of a company that is not the host and may accept items does not file them: the register refuses it.
- **Submittal check (R1).** `submittal:check` joins the `contractor` ceiling only. It is the decision of the `contractor_review` step (design 02 section 4.2): the main contractor forwards or returns a subcontractor submittal and never applies an approval code. The stamp grants in 3.4.4 (`stamp:apply`) do not name anyone a signatory: the signatory list still decides whose stamp may be used.
- **Catalogue v4 changes (P-CAT, the remaining R1 design requests).** `toc` and `closeout` move to R1 (leader ruling Q-1 of the handover design) and gain the strings of its section 13.4. The `contractor` ceiling holds `closeout:review` as well (the contractor check step uses it), `toc:create` leaves the Resident engineer (the contractor drafts the certificate, the consultant reviews and certifies), and the consultant class holds `toc:review`, never `toc:create`. A subcontractor holds `closeout:view`, `closeout:edit` and `closeout:submit` for its own items only. `incident` gets a ceiling row: `incident_cost` is CON and sits in the `developer` (view) and `contractor` classes only, `incident:view_medical` in the `contractor` and `subcontractor` classes only (the employer's own cases), and `incident_access` in the consultant, contractor and subcontractor classes. `approved_sample:tag`, `withdraw` and `retract` are the consultant class only. `plant_hire` (CON), `plant_timesheet`, `plant_offhire`, `plant_condition`, `lift_plan` and the weather strings sit in the contractor and subcontractor classes, the consultant class sees lift plans, weather rules and holds but takes no step, and the developer class holds none (L-039). The `developer` ceiling holds the full `client_decision` set because the PMC, which is in that class, originates decisions. Role templates grant only `client_decision:approve` to developer roles until a PMC role exists (open question P-CAT-4).
- **Project stage.** `project_stage:view` is in the baseline. The client side reopens and administers a stage. `project_stage:admin` is in the `consultant` ceiling for the lead consultant that hosts a project alone (tender design 2.1): every other consultant type loses it in section 3.7, and the stage service checks that the company is the host and that no client side has joined. The cost consultant holds `view` only.
- **Contract scope narrows further.** A resource that is contract-scoped (table class `CON`, section 4.6) is visible only to participants on the contract, whatever the ceiling says. A ceiling never widens contract scope.
- **Extending a ceiling.** A ceiling is extended where a spec shows the party performs the act in real practice. The extensions made in the follow-up round are in the PR description ("Ceiling decisions").

| Resource | Developer | Consultant | Contractor | Subcontractor | Supplier | Verifier | Financier | Authority | Operator | Default ABAC |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `document` | view, download, export | view, create, edit, download, export, delete | view, create, edit, download, export, delete | view, create, download, edit | view, create, download | view, create, download | none | none | none | A1, A2, A8 |
| `drawing` | view, download | view, create, edit, approve, download, submit, publish, manage_register | view, create, submit, download, edit, publish, manage_register | view, download | view, download | view, download | none | none | none | A1, A2, A3 |
| `drawing_note` | create | create | create | create | none | none | none | none | none | A1, A3, A4 |
| `transmittal` | view | view, create, send, acknowledge, edit, void | view, create, send, acknowledge, edit, void | view, acknowledge | view, acknowledge | none | none | none | none | A1, A2 |
| `submittal` | view, review, approve, reject | view, review, approve, reject | view, create, edit, submit, close, acknowledge, check, send_subcontractor | view, create, edit, submit, acknowledge | view, create, edit, submit | none | none | none | none | A1, A2, A3, A6 |
| `boq` | view, view_price, approve | view, review | view, create, edit, view_price, edit_price, submit | none | none | none | none | none | none | A1, A2 |
| `rate_buildup` | none | none | view, create, edit | none | none | none | none | none | none | A1, A2 |
| `subcontractor_contact` | none | none | view, manage | none | none | none | none | none | none | A1, A2 |
| `rfi` | view, respond | view, respond, close, reopen | view, create, edit, submit, close, reopen | view, create, edit, submit, reopen | none | none | none | none | none | A1, A2, A3, A6 |
| `correspondence` | view, create, edit, send, acknowledge | view, create, edit, send, acknowledge | view, create, edit, send, acknowledge | view, create, edit, send, acknowledge | view, create, edit, send, acknowledge | view, create, edit, send, acknowledge | none | none | none | A1, A2 |
| `noc` | view, create, approve, view_fee, accept | view, create, edit, submit, view_fee, accept | view, create, edit, submit, record_decision, close, view_fee | none | none | none | none | none | none | A1 |
| `dsr` | view, export | view, review, approve, export | view, create, edit, submit, export, review | view, create, edit, submit, export | none | none | none | none | none | A1, A2, A4 |
| `progress_report` | view, export, acknowledge | view, export, certify | view, edit, export, submit, record_submission | view | none | none | none | none | none | A1, A2 |
| `meeting` | view, acknowledge | view, create, edit, acknowledge | view, create, edit, acknowledge | view, acknowledge | none | view, acknowledge | none | none | none | A1 |
| `minutes` | view, comment, approve | view, create, issue, comment, approve | view, create, issue, comment, approve | view, comment | none | none | none | none | none | A1, A2 |
| `meeting_action` | view, create, edit, close, assign | view, create, edit, close, assign | view, create, edit, close, assign | view, edit | none | none | none | none | none | A1, A2 |
| `wir` | view | view, inspect, approve, reject, release_hold | view, create, edit, submit, close | view, create, edit, submit | none | none | none | none | none | A1, A2, A3, A4, A6 |
| `mir` | view | view, inspect, approve, reject | view, create, edit, submit, close | view, create, edit, submit | view, create, edit, submit | none | none | none | none | A1, A2, A3, A4, A6 |
| `ncr` | view, view_cost, decide_cost | view, create, edit, issue, verify, close, reopen, accept_capa | view, respond, create, edit, view_cost, accept_capa, close, decide_cost | view, respond | view, respond | view | none | none | none | A1, A2, A4 |
| `ptw` | view | view, suspend | view, create, edit, submit, issue, authorise, renew, suspend, close | view, create, edit, submit | none | view | none | none | none | A1, A2, A4 |
| `hse_observation` | view | view, create | view, create, edit, assign, close | view, create, edit | none | view, create | none | none | none | A1, A2, A4 |
| `snag` | view, create, close | view, create, assign, verify, close | view, create, edit, assign, fix, close, verify | view, edit, fix, create | none | view, create | none | none | none | A1, A2, A4 |
| `dashboard` | export, create, edit, share | export | create, edit, share, export | none | none | none | none | none | none | A1, A2 |
| `report` | view, export | view, export | view, export | view | view | view | none | none | none | A1, A2 |
| `ball_in_court` | read | read | read | read | read | read | none | none | none | A2 |
| `deviation` | view, create, approve, reject | view, create, edit, review, approve, reject | view, create, edit, submit | view, create | none | none | none | none | none | A1, A2 |
| `incident` | view | view, create, investigate, view_person | view, create, edit, investigate, close, export, view_person, notify_authority, view_medical, resume_work | view, create, view_person, view_medical | none | none | none | none | none | A1, A2, A4 |
| `contract` | view, create, edit, approve, close, view_value | view | view, create, edit, close, view_value | view | none | none | none | none | none | A1 |
| `attendance_review` | none | none | view, decide | none | none | none | none | none | none | A1 |
| `attendance_headcount` | view | view | view | none | none | none | none | none | none | A1 |
| `ipc` | view, approve, export | view, certify, export | view, create, edit, submit, export, view_amount | none | none | none | none | none | none | A1 |
| `taxinvoice` | view, create, issue, cancel, review, correct | none | view, create, issue, cancel, review, correct | view, create | none | none | none | none | none | A1, A2 |
| `incident_cost` | view | none | view, edit | none | none | none | none | none | none | A1, A2 |
| `incident_access` | none | grant, revoke | grant, revoke | grant, revoke | none | none | none | none | none | A1, A2 |
| `toc` | view, approve | view, review, certify | view, create, submit | none | none | none | none | none | none | A1, A2 |
| `closeout` | view, create, edit, approve, admin | view, create, edit, review, reopen, admin | view, create, edit, submit, review | view, edit, submit | none | none | none | none | none | A1, A2 |
| `approved_sample` | none | edit, tag, withdraw, retract | edit | edit | none | none | none | none | none | A1, A2 |
| `client_decision` | view, create, edit, submit, approve, close | create, edit, submit, close | create, edit, submit, close | none | none | none | none | none | none | A1, A2 |
| `responsibility` | none | edit | edit | none | none | none | none | none | none | A1, A2 |
| `tender_package` | view | view, create, edit, issue | view, create, edit, issue, cancel | none | none | none | none | none | none | A1, A2 |
| `plant_hire` | none | none | view_cost, create, edit, amend, confirm, reconcile | view_cost, create, edit, amend, confirm, reconcile | none | none | none | none | none | A1, A2 |
| `plant_timesheet` | none | none | view, create, sign, dispute, correct | view, create, sign, dispute, correct | view, dispute | none | none | none | none | A1, A2 |
| `plant_offhire` | none | none | request, confirm | request, confirm | none | none | none | none | none | A1, A2 |
| `plant_condition` | none | none | create, sign | create, sign | none | none | none | none | none | A1, A2 |
| `lift_plan` | none | view | view, create, edit, submit, approve, activate, close | view, create, edit, submit, approve, activate, close | none | none | none | none | none | A1, A2, A4 |
| `weather_rule` | none | view | view, manage | view | none | none | none | none | none | A1, A2 |
| `weather_observation` | none | none | create | create | none | none | none | none | none | A1, A2 |
| `weather_hold` | none | view | view, clear | view | none | none | none | none | none | A1, A2 |
| `delivery` | view | view | view, create, edit | view, create, edit | none | none | none | none | none | A1, A2 |
| `site_stock` | view | view | view, issue, adjust | view, issue, adjust | none | none | none | none | none | A1, A2 |
| `project_stage` | view, reopen, admin | view, admin | view | none | none | none | none | none | none | A1 |
| `audit_log` | none | none | none | none | none | none | none | none | none | Admin roles only |

#### 3.4.2 Site-role templates

Each row lists the role's explicit `resource:action` strings beyond the baseline, then its ABAC scope. Where a row says "own", the ABAC condition named narrows the permission to the user's own organisation, crew or records.

| Role | Party | Explicit permissions | ABAC scope |
| --- | --- | --- | --- |
| Project manager (PM) | Contractor | `project:view`, `project:edit`, `project:edit_site_settings`, `participant:view`, `participant:invite`, `participant:edit`, `participant:remove`, `role:view`, `role:assign`, `lbs:view`, `lbs:edit`, `wbs:view`, `wbs:edit`, `calendar:view`, `calendar:edit`, `document:view`, `document:create`, `document:edit`, `document:download`, `document:export`, `workflow_template:view`, `workflow_template:create`, `workflow_template:edit`, `workflow_template:publish`, `approval_step:review`, `approval_step:approve`, `approval_step:reject`, `approval_step:delegate`, `approval_step:reassign`, `form_template:view`, `form_template:create`, `form_template:edit`, `form_template:publish`, `form_submission:view`, `form_submission:create`, `form_submission:submit`, `form_submission:approve`, `dashboard:create`, `dashboard:edit`, `dashboard:share`, `dashboard:export`, `report:view`, `report:export`, `report_schedule:view`, `report_schedule:create`, `report_schedule:edit`, `ball_in_court:read`, `drawing:view`, `drawing:create`, `drawing:submit`, `drawing:download`, `transmittal:view`, `transmittal:create`, `transmittal:edit`, `transmittal:send`, `transmittal:acknowledge`, `submittal:view`, `submittal:create`, `submittal:edit`, `submittal:submit`, `submittal:close`, `rfi:view`, `rfi:create`, `rfi:edit`, `rfi:submit`, `rfi:close`, `rfi:reopen`, `correspondence:view`, `correspondence:create`, `correspondence:edit`, `correspondence:send`, `correspondence:acknowledge`, `noc:view`, `noc:create`, `noc:edit`, `noc:submit`, `noc:record_decision`, `noc:close`, `dsr:view`, `dsr:create`, `dsr:edit`, `dsr:submit`, `dsr:export`, `progress_report:view`, `progress_report:edit`, `progress_report:export`, `meeting:view`, `meeting:create`, `meeting:edit`, `minutes:view`, `minutes:create`, `minutes:issue`, `minutes:comment`, `meeting:acknowledge`, `meeting_action:view`, `meeting_action:create`, `meeting_action:edit`, `meeting_action:close`, `itp:view`, `itp:create`, `itp:edit`, `itp:submit`, `wir:view`, `wir:create`, `wir:edit`, `wir:submit`, `wir:close`, `mir:view`, `mir:create`, `mir:edit`, `mir:submit`, `mir:close`, `ncr:view`, `ncr:respond`, `hse_observation:view`, `hse_observation:create`, `hse_observation:edit`, `hse_observation:assign`, `hse_observation:close`, `ptw:view`, `ptw:create`, `ptw:edit`, `ptw:submit`, `snag:view`, `snag:create`, `snag:edit`, `snag:assign`, `snag:fix`, `snag:close` | A1. Per-string additions: `progress:view` also A2 outside the main contractor (the whole-project view is the main contractor's; any other contractor sees its own packages), `progress:edit` also A2 outside the main contractor (likewise, a contractor records progress on its own packages), `wbs:edit` also A2 outside the main contractor, `schedule:view` also A2 outside the main contractor, `schedule:import` also A2 outside the main contractor (the weights and the baseline programme are the main contractor's), `milestone:view` also A2 outside the main contractor, `milestone:edit` also A2 outside the main contractor (the milestones are the main contractor's), `attendance_event:view` also A2, `attendance_review:view` also A2, `attendance_review:decide` also A2, `attendance_event:approve` also A2, `attendance_day:approve` also A2 (named attendance records belong to the employer), `pro_case:create` also A2, `expiry_watch:view` also A2 (private personal records belong to the employer), `evm:view_cost` also A2, `po:view` also A2, `po:approve` also A2, `budget:view` also A2, `commitment:view` also A2, `actual:view` also A2, `forecast:view` also A2, `forecast:submit` also A2, `wip:view` also A2, `pdc:view` also A2, `plant_hire:view_cost` also A2, `plant_timesheet:view` also A2 (internal finances stay with the own organisation), `trn:view` also A2 (internal finances stay with the own organisation), `taxinvoice:create` also A2, `taxinvoice:view` also A2 (L-062: own books only), `form_template:create` also A2, `form_template:edit` also A2, `form_template:publish` also A2, `form_template:retire` also A2 (a template is managed only by the organisation that owns it) |
| Project director | Developer | `project:view`, `participant:view`, `lbs:view`, `wbs:view`, `calendar:view`, `document:view`, `document:download`, `document:export`, `drawing:view`, `drawing:download`, `transmittal:view`, `submittal:view`, `submittal:approve`, `rfi:view`, `rfi:respond`, `correspondence:view`, `correspondence:create`, `correspondence:edit`, `correspondence:send`, `correspondence:acknowledge`, `noc:view`, `dsr:view`, `dsr:export`, `progress_report:view`, `progress_report:export`, `meeting:view`, `meeting:acknowledge`, `meeting_action:view`, `wir:view`, `mir:view`, `ncr:view`, `hse_observation:view`, `ptw:view`, `snag:view`, `snag:create`, `approval_step:review`, `approval_step:approve`, `approval_step:reject`, `approval_step:delegate`, `ball_in_court:read`, `dashboard:create`, `dashboard:share`, `dashboard:export`, `report:view`, `report:export`, `report_schedule:view`, `report_schedule:create`, `report_schedule:edit` | A1, A6, A8. Per-string additions: `cashflow_forecast:view` also A2, `po:view` also A2, `po:approve` also A2, `budget:view` also A2, `commitment:view` also A2, `actual:view` also A2, `pdc:view` also A2 (internal finances stay with the own organisation), `trn:view` also A2 (internal finances stay with the own organisation), `taxinvoice:view` also A2 (L-062: own books only), `dispute_matter:view` also A2 (own side only) |
| Developer representative | Developer | `project:view`, `project:edit_site_settings`, `document:view`, `document:download`, `drawing:view`, `drawing:download`, `transmittal:view`, `submittal:view`, `submittal:approve`, `rfi:view`, `correspondence:view`, `noc:view`, `dsr:view`, `progress_report:view`, `progress_report:export`, `meeting:view`, `meeting:acknowledge`, `meeting_action:view`, `wir:view`, `mir:view`, `ncr:view`, `hse_observation:view`, `ptw:view`, `snag:view`, `snag:create`, `approval_step:review`, `approval_step:approve`, `approval_step:reject`, `ball_in_court:read`, `dashboard:export`, `report:view`, `report:export` | A1, A6, A8 |
| Site engineer | Contractor, Subcontractor | `lbs:view`, `document:view`, `document:create`, `document:download`, `drawing:view`, `drawing:download`, `drawing_pin:create`, `drawing_pin:edit`, `submittal:view`, `submittal:create`, `submittal:edit`, `submittal:submit`, `rfi:view`, `rfi:create`, `rfi:edit`, `rfi:submit`, `rfi:reopen`, `dsr:view`, `dsr:create`, `dsr:edit`, `dsr:submit`, `wir:view`, `wir:create`, `wir:edit`, `wir:submit`, `mir:view`, `mir:create`, `mir:edit`, `mir:submit`, `ncr:view`, `ncr:respond`, `snag:view`, `snag:create`, `snag:edit`, `snag:fix`, `hse_observation:view`, `hse_observation:create`, `meeting:view`, `meeting_action:view`, `meeting_action:edit`, `form_submission:view`, `form_submission:create`, `form_submission:submit` | A1, A2, A3, A4 |
| Foreman | Contractor, Subcontractor | `lbs:view`, `drawing:view`, `drawing_pin:create`, `dsr:view`, `dsr:create`, `dsr:edit`, `snag:view`, `snag:fix`, `tbt:view`, `tbt:record_attendance`, `worker:view`, `hse_observation:view`, `hse_observation:create`, `form_submission:view`, `form_submission:create`, `form_submission:submit` | A1, A2 and A4 on every string. Per-string additions: `worker:view` also A9 (own crew). `tbt:record_attendance` only on talks where `presenter_id = me` (an A5-style ownership rule, written out). `dsr:edit` also A5 (own drafts). No identity or wage fields |
| Planner | Contractor | `lbs:view`, `wbs:view`, `wbs:edit`, `calendar:view`, `calendar:edit`, `progress_report:view`, `progress_report:edit`, `progress_report:export`, `dsr:view`, `meeting:view`, `meeting_action:view`, `report:view`, `report:export`, `dashboard:create`, `dashboard:edit`, `dashboard:export` | A1. Per-string additions: `progress:view` also A2 outside the main contractor (the whole-project view is the main contractor's; any other contractor sees its own packages), `progress:edit` also A2 outside the main contractor (likewise, a contractor records progress on its own packages), `wbs:edit` also A2 outside the main contractor, `schedule:view` also A2 outside the main contractor, `schedule:import` also A2 outside the main contractor, `schedule:baseline` also A2 outside the main contractor (the weights and the baseline programme are the main contractor's), `milestone:view` also A2 outside the main contractor, `milestone:edit` also A2 outside the main contractor (the milestones are the main contractor's), `evm:view_cost` also A2 (internal finances stay with the own organisation) |
| Quantity surveyor (QS) | Contractor | `boq:view`, `contract:view`, `contract:view_value`, `ipc:view`, `dsr:view`, `document:view`, `document:download`, `report:view`, `report:export` | A1, A2, S2 clearance. Further actions are added in 3.4.4. |
| QA/QC engineer | Contractor | `itp:view`, `itp:create`, `itp:edit`, `itp:submit`, `wir:view`, `wir:create`, `wir:edit`, `wir:submit`, `wir:close`, `mir:view`, `mir:create`, `mir:edit`, `mir:submit`, `mir:close`, `ncr:view`, `ncr:create`, `ncr:edit`, `ncr:respond`, `snag:view`, `snag:create`, `snag:edit`, `snag:assign`, `snag:fix`, `document:view`, `document:create`, `document:download`, `drawing:view`, `drawing:download`, `drawing_pin:create`, `drawing_pin:edit`, `form_template:view`, `form_submission:view`, `form_submission:create`, `form_submission:submit`, `form_submission:approve` | A1, A3, A4 |
| HSE officer | Contractor | `hse_observation:view`, `hse_observation:create`, `hse_observation:edit`, `hse_observation:assign`, `hse_observation:close`, `ptw:view`, `ptw:create`, `ptw:edit`, `ptw:submit`, `ptw:issue`, `ptw:renew`, `ptw:suspend`, `ptw:close`, `incident:view`, `incident:create`, `incident:edit`, `incident:investigate`, `incident:close`, `incident:export`, `tbt:view`, `tbt:create`, `tbt:edit`, `tbt:record_attendance`, `worker:view`, `form_submission:view`, `form_submission:create`, `form_submission:submit`, `form_submission:approve`, `document:view`, `document:create`, `document:download`, `meeting:view`, `meeting_action:view`, `meeting_action:create`, `meeting_action:edit` | A1, A4. `incident:view` carries S3 clearance. Per-string additions: `attendance_event:view` also A2 (named attendance records belong to the employer), `person_certificate:view` also A2, `person_certificate:create` also A2, `pro_case:create` also A2, `expiry_watch:view` also A2 (private personal records belong to the employer) |
| Contractor document controller | Contractor | `document:view`, `document:create`, `document:edit`, `document:delete`, `document:download`, `document:export`, `drawing:view`, `drawing:create`, `drawing:edit`, `drawing:submit`, `drawing:download`, `drawing:manage_register`, `transmittal:view`, `transmittal:create`, `transmittal:edit`, `transmittal:send`, `transmittal:acknowledge`, `transmittal:void`, `correspondence:view`, `correspondence:create`, `correspondence:edit`, `correspondence:send`, `correspondence:acknowledge`, `submittal:view`, `submittal:create`, `submittal:edit`, `submittal:submit`, `rfi:view`, `rfi:create`, `rfi:edit`, `rfi:submit`, `rfi:reopen`, `noc:view`, `noc:create`, `noc:edit`, `noc:submit`, `approval_step:reassign`, `report:view`, `report:export` | A1, A2 |
| Consultant document controller | Consultant | `document:view`, `document:create`, `document:edit`, `document:delete`, `document:download`, `document:export`, `drawing:view`, `drawing:create`, `drawing:edit`, `drawing:submit`, `drawing:download`, `drawing:manage_register`, `transmittal:view`, `transmittal:create`, `transmittal:edit`, `transmittal:send`, `transmittal:acknowledge`, `transmittal:void`, `correspondence:view`, `correspondence:create`, `correspondence:edit`, `correspondence:send`, `correspondence:acknowledge`, `submittal:view`, `rfi:view`, `noc:view`, `approval_step:reassign`, `report:view`, `report:export`, `form_template:view`, `form_template:create`, `form_template:edit`, `form_template:publish`, `form_template:retire` | A1, A2. The consultant reviews submittals, answers RFIs and sees NOCs. It does not create or submit them (ceiling decision) |
| Surveyor | Contractor | `lbs:view`, `drawing:view`, `drawing:download`, `drawing_pin:create`, `drawing_pin:edit`, `dsr:view`, `dsr:create`, `dsr:edit`, `document:view`, `document:create`, `snag:view`, `snag:create` | A1, A4 |
| Storekeeper | Contractor | `lbs:view`, `mir:view`, `mir:create`, `mir:edit`, `mir:submit`, `document:view`, `document:create` | A1, A4. Store records are added by spec 06. Per-string additions: `po:view` also A2 (internal finances stay with the own organisation) |
| Timekeeper / HR | Contractor | `lbs:view`, `worker:view`, `worker:create`, `worker:edit`, `worker:view_identity`, `document:view`, `document:create` | A1, S3 clearance. No `worker:view_wage` in R1. Per-string additions: `attendance_event:view` also A2, `attendance_review:view` also A2, `attendance_review:decide` also A2, `attendance_event:create` also A2, `attendance_day:view` also A2, `attendance_day:correct` also A2 (named attendance records belong to the employer), `worker:create` also A2, `worker:edit` also A2, `worker:view_identity` also A2, `person_document:view` also A2, `person_document:create` also A2, `person_document:edit` also A2 also A2, `person_document:export` also A2, `person_document:view_health` also A2, `person_certificate:view` also A2, `person_certificate:create` also A2, `person_certificate:edit` also A2 also A2, `company_document:view` also A2, `company_document:create` also A2, `company_document:edit` also A2 also A2, `pro_case:view` also A2, `pro_case:create` also A2, `pro_case:edit` also A2, `pro_case:assign` also A2, `expiry_watch:view` also A2 (private personal records belong to the employer), `timesheet:view` also A2, `timesheet:allocate` also A2 (internal finances stay with the own organisation) |
| Resident engineer (RE) | Consultant | `project:edit_site_settings`, `submittal:view`, `submittal:review`, `submittal:approve`, `submittal:reject`, `rfi:view`, `rfi:respond`, `rfi:close`, `rfi:reopen`, `dsr:view`, `dsr:review`, `dsr:approve`, `dsr:export`, `wir:view`, `wir:inspect`, `wir:approve`, `wir:reject`, `mir:view`, `mir:inspect`, `mir:approve`, `mir:reject`, `ncr:view`, `ncr:create`, `ncr:edit`, `ncr:issue`, `ncr:verify`, `ncr:close`, `ncr:reopen`, `snag:view`, `snag:create`, `snag:assign`, `snag:verify`, `snag:close`, `itp:view`, `itp:approve`, `drawing:view`, `drawing:approve`, `drawing:download`, `document:view`, `document:download`, `correspondence:view`, `correspondence:create`, `correspondence:edit`, `correspondence:send`, `correspondence:acknowledge`, `transmittal:view`, `transmittal:create`, `transmittal:send`, `transmittal:acknowledge`, `noc:view`, `meeting:view`, `meeting:create`, `meeting:edit`, `minutes:view`, `minutes:create`, `minutes:issue`, `minutes:comment`, `meeting:acknowledge`, `meeting_action:view`, `meeting_action:create`, `meeting_action:edit`, `meeting_action:close`, `hse_observation:view`, `hse_observation:create`, `ptw:view`, `progress_report:view`, `progress_report:export`, `approval_step:review`, `approval_step:approve`, `approval_step:reject`, `approval_step:delegate`, `approval_step:reassign`, `ball_in_court:read`, `report:view`, `report:export` | A1, A3, A4, A6. Per-string additions: `approval_step:reassign` also A2 (a lead reassigns the steps of the own company only), `rfi:reopen` also A2 (an answer is sent back by the company that asked) |
| Inspector | Consultant | `wir:view`, `wir:inspect`, `mir:view`, `mir:inspect`, `ncr:view`, `ncr:create`, `ncr:issue`, `ncr:verify`, `snag:view`, `snag:create`, `snag:verify`, `hse_observation:view`, `hse_observation:create`, `itp:view`, `document:view`, `document:download`, `drawing:view`, `drawing:download`, `drawing_pin:create`, `drawing_pin:edit`, `approval_step:review` | A1, A3, A4, A6 |
| Lead consultant / design manager | Consultant | `drawing:view`, `drawing:approve`, `drawing:download`, `submittal:view`, `submittal:review`, `submittal:approve`, `submittal:reject`, `rfi:view`, `rfi:respond`, `rfi:close`, `rfi:reopen`, `document:view`, `document:create`, `document:edit`, `document:download`, `correspondence:view`, `correspondence:create`, `correspondence:edit`, `correspondence:send`, `correspondence:acknowledge`, `approval_step:review`, `approval_step:approve`, `approval_step:reject`, `approval_step:delegate`, `approval_step:reassign`, `ball_in_court:read` | A1, A3, A6. Per-string additions: `approval_step:reassign` also A2 (a lead reassigns the steps of the own company only), `rfi:reopen` also A2 (an answer is sent back by the company that asked) |
| Subcontractor PM | Subcontractor | `participant:view`, `document:view`, `document:create`, `document:edit`, `document:download`, `drawing:view`, `drawing:download`, `transmittal:view`, `transmittal:acknowledge`, `submittal:view`, `submittal:create`, `submittal:edit`, `submittal:submit`, `rfi:view`, `rfi:create`, `rfi:edit`, `rfi:submit`, `rfi:reopen`, `correspondence:view`, `correspondence:create`, `correspondence:edit`, `correspondence:send`, `correspondence:acknowledge`, `dsr:view`, `dsr:create`, `dsr:edit`, `dsr:submit`, `dsr:export`, `wir:view`, `wir:create`, `wir:edit`, `wir:submit`, `mir:view`, `mir:create`, `mir:edit`, `mir:submit`, `ncr:view`, `ncr:respond`, `snag:view`, `snag:edit`, `snag:fix`, `ptw:view`, `ptw:create`, `ptw:edit`, `ptw:submit`, `hse_observation:view`, `hse_observation:create`, `meeting:view`, `meeting:acknowledge`, `meeting_action:view`, `meeting_action:edit`, `progress_report:view`, `worker:view`, `worker:create`, `worker:edit`, `report:view`, `ball_in_court:read` | A1, A2 (own organisation and packages) |
| Subcontractor foreman | Subcontractor | Same strings as Foreman | A1, A2 and A4 on every string, with the same per-string additions as the Foreman (A9 on `worker:view`, the presenter rule on `tbt:record_attendance`, A5 on `dsr:edit`) |
| Tenant admin | Host tenant | `tenant:view`, `tenant:admin`, `organisation:view`, `organisation:create`, `organisation:edit`, `organisation:admin`, `user:view`, `user:invite`, `user:edit`, `user:suspend`, `user:admin`, `role:view`, `role:create`, `role:edit`, `role:assign`, `project:view`, `project:create`, `project:edit`, `project:edit_site_settings`, `project:archive`, `project:admin`, `participant:view`, `participant:invite`, `participant:edit`, `participant:remove`, `calendar:view`, `calendar:edit`, `workflow_template:view`, `workflow_template:create`, `workflow_template:edit`, `workflow_template:publish`, `approval_step:reassign`, `api_key:view`, `api_key:create`, `api_key:revoke`, `webhook:view`, `webhook:create`, `webhook:edit`, `import_job:create`, `import_job:view`, `import_job:commit`, `document:legalhold`, `audit_log:view`, `audit_log:export`, `report:view`, `report:export`, `form_template:view`, `form_template:create`, `form_template:edit`, `form_template:publish`, `form_template:retire` | Tenant scope. Per-string additions: `form_template:create` also A2, `form_template:edit` also A2, `form_template:publish` also A2, `form_template:retire` also A2 (a template is managed only by the organisation that owns it) |
| Read-only auditor | Host tenant | `project:view`, `participant:view`, `lbs:view`, `wbs:view`, `document:view`, `drawing:view`, `transmittal:view`, `submittal:view`, `rfi:view`, `correspondence:view`, `noc:view`, `dsr:view`, `progress_report:view`, `meeting:view`, `meeting_action:view`, `itp:view`, `wir:view`, `mir:view`, `ncr:view`, `hse_observation:view`, `ptw:view`, `snag:view`, `audit_log:view`, `audit_log:export`, `report:view`, `report:export`, `ball_in_court:read` | A1. No S3 or S4 access. Holds the baseline without `attachment:add` and `signature:create`. A guest-organisation auditor gets a custom role without the `audit_log` pair |

Notes:

- "Close" is granted only where the catalogue defines `close` for the resource. No role template uses an action outside the catalogue.
- A foreman and a labourer differ: the foreman is a user with a login, and the labourer is a `worker` record without one (L-026, R-20).
- **A2 outside the main contractor.** A per-string condition: every contractor on the project other than the main contractor is limited to its own organisation (A2), and so is a principal whose party type is unknown. The main contractor answers for the whole project and is not limited.
- **Foreman conditions are per string.** A9 (own crew) fails closed until crews exist in R2, so it is attached only to `worker:view` in 3.4.2. Foreman strings that the later releases add in 3.4.4 and that act on crew records (`attendance_event:create`, `attendance_day:view`, `timesheet:view`) carry A9 as well, because crews exist from R2. Nothing else in a foreman template carries A9, so R1 foremen can work without crews.
- The Developer party template grants `rfi:respond` because developers answer design-intent and commercial RFIs. The Consultant party template grants `snag:verify` and `snag:close`, not `snag:fix`.

#### 3.4.3 Roles added by module specs 04 to 07

These roles come from the "roles by party" tables and default-role columns of specs 04 to 07. Each row lists explicit strings beyond the baseline (3.3.1). Strings whose resource release (3.3) is later than the running release are inert until that module is enabled. The release in brackets is that of the first string group.

| Role | Party | Source | Explicit permissions | ABAC scope |
| --- | --- | --- | --- | --- |
| Permit issuer | Contractor | 04 (R1) | `ptw:view`, `ptw:create`, `ptw:edit`, `ptw:submit`, `ptw:issue`, `ptw:renew`, `ptw:suspend`, `ptw:close` | A1, A4. Must be authorised for the permit type |
| Permit authoriser | Contractor | 04 (R1) | `ptw:view`, `ptw:authorise`, `ptw:suspend` | A1, A4. Must be a different user from the issuer for two-role permit types |
| HSE manager | Contractor | 04 (R1), R4 for the last four | `hse_observation:view`, `hse_observation:create`, `hse_observation:edit`, `hse_observation:assign`, `hse_observation:close`, `ptw:view`, `ptw:authorise`, `ptw:suspend`, `ptw:close`, `incident:view`, `incident:create`, `incident:edit`, `incident:investigate`, `incident:close`, `incident:export`, `incident:view_person`, `incident:notify_authority`, `tbt:view`, `tbt:create`, `tbt:edit`, `tbt:record_attendance`, `tbt:view_attendance`, `hsekpi:view`, `hsekpi:export`, `ncr:view`, `worker:view`, `document:view`, `document:create`, `document:download`, `meeting:view`, `meeting_action:view`, `meeting_action:create`, `meeting_action:edit`, `green:view`, `waste:view`, `waste:create`, `envlog:view`, `envlog:create`, `heat_log:view`, `heat_log:create`, `midday_schedule:manage`, `midday_schedule:approve`, `man_hours:view`, `man_hours:create`, `site_certified_item:create`, `site_certified_item:edit`, `emergency_plan:edit`, `incident:view_medical`, `incident:resume_work`, `incident_action:complete`, `incident_cost:view`, `incident_cost:edit`, `incident_access:grant`, `incident_access:revoke`, `attendance_event:view`, `lift_plan:view`, `lift_plan:approve`, `weather_rule:view`, `weather_rule:manage`, `weather_observation:create`, `weather_hold:view`, `weather_hold:clear`, `person_certificate:view`, `person_certificate:create`, `expiry_watch:view`, `compliance_status:view`, `compliance_status:view_counts`, `pro_case:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete`, `document_requirement:view` | A1, A4. S3 clearance. `midday_schedule:approve` is the exemption approval (spec 04 R-30). Per-string additions: `attendance_event:view` also A2 (named attendance records belong to the employer), `person_certificate:view` also A2, `person_certificate:create` also A2, `pro_case:create` also A2, `expiry_watch:view` also A2 (private personal records belong to the employer) |
| QA/QC manager | Contractor | 04 (R1) | `itp:view`, `itp:create`, `itp:edit`, `itp:submit`, `wir:view`, `wir:create`, `wir:edit`, `wir:submit`, `wir:close`, `mir:view`, `mir:create`, `mir:edit`, `mir:submit`, `mir:close`, `ncr:view`, `ncr:create`, `ncr:edit`, `ncr:respond`, `ncr:view_cost`, `labtest:view`, `labtest:create`, `labtest:edit`, `snag:view`, `snag:create`, `snag:edit`, `snag:assign`, `snag:fix`, `document:view`, `document:create`, `document:download`, `drawing:view`, `drawing_note:create`, `drawing:download`, `form_submission:view`, `form_submission:create`, `form_submission:submit`, `form_submission:approve`, `authority_inspection:create`, `authority_inspection:edit`, `authority_inspection:record_result`, `form_submission:edit`, `form_submission:export`, `form_submission:withdraw`, `attachment:annotate`, `snag:verify`, `ncr:accept_capa`, `ncr:close`, `approved_sample:edit`, `material_check:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete`, `ncr:decide_cost`, `delivery:view`, `site_stock:view` | A1, A3, A4. S2 for `ncr:view_cost` |
| Lab technician | Contractor | 04 (R1) | `labtest:view`, `labtest:create`, `labtest:edit`, `mir:view`, `document:view`, `document:create` | A1, A4 |
| Testing laboratory user | Third-party organisation | 04 (R1) | `labtest:view`, `labtest:create`, `document:view`, `document:create` | A1, A2. Only tests assigned to the laboratory |
| Verifier lead | Verifier | 01 (R1) | `position:create`, `position:edit`, `position:remove` | A1, A2. Own organisation only |
| Subcontractor HSE representative | Subcontractor | 04 (R1) | `hse_observation:view`, `hse_observation:create`, `hse_observation:edit`, `ptw:view`, `ptw:create`, `ptw:edit`, `ptw:submit`, `tbt:view`, `tbt:create`, `tbt:edit`, `tbt:record_attendance`, `incident:view`, `incident:create`, `heat_log:create`, `man_hours:create`, `document:view`, `document:create`, `site_certified_item:create`, `site_certified_item:edit`, `incident:view_person`, `incident:view_medical`, `incident_action:complete`, `incident_access:grant`, `incident_access:revoke`, `lift_plan:view`, `weather_hold:view`, `weather_observation:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` | A1, A2, A4 |
| Consultant HSE adviser | Consultant | 04 (R1) | `hse_observation:view`, `hse_observation:create`, `ptw:view`, `ptw:suspend`, `incident:view`, `incident:investigate`, `incident:view_person`, `tbt:view`, `hsekpi:view`, `heat_log:view`, `document:view`, `document:download`, `plant:view`, `plant_certificate:view`, `lift_plan:view`, `weather_rule:view`, `weather_hold:view`, `incident_access:grant`, `incident_access:revoke`, `compliance_status:view_counts`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete`, `submittal:view`, `submittal:review`, `submittal:approve`, `submittal:reject`, `form_submission:view`, `form_submission:create`, `form_submission:edit`, `form_submission:submit`, `form_submission:export`, `form_submission:withdraw` | A1, A4. S3 clearance on that project |
| Commissioning engineer | Consultant | 04 (R4) | `tc:view`, `tc:witness`, `snag:view`, `snag:create`, `snag:verify`, `document:view`, `document:download` | A1, A3 |
| Close-out coordinator | Contractor | 04 (R1 for `closeout` and `toc`; R4 for the rest) | `closeout:view`, `closeout:create`, `closeout:edit`, `warranty:view`, `warranty:create`, `warranty:edit`, `cobie:export`, `toc:view`, `facility_asset:view`, `facility_asset:create`, `facility_asset:edit`, `document:view`, `document:create`, `document:download`, `closeout:submit`, `transmittal:view`, `transmittal:create`, `transmittal:send`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` | A1 |
| Contractor estimator | Contractor | 05 (R2) | `drawing:view`, `drawing:download`, `drawing_note:create`, `boq:view`, `boq:create`, `boq:edit`, `boq:view_price`, `boq:edit_price`, `boq:submit`, `rate_buildup:view`, `rate_buildup:create`, `rate_buildup:edit`, `tender:view`, `tender:create`, `tender:edit`, `rfq:view`, `rfq:create`, `rfq:edit`, `rfq:submit`, `rfq:close` | A1, A2. Own organisation only (S1) |
| Tender manager | Contractor | 05 (R2) | `tender:view`, `tender:create`, `tender:edit`, `tender:submit`, `bid_decision:view`, `bid_decision:create`, `rfq:view` | A1, A2. Own organisation only (S1) |
| Bid approver | Contractor | 05 (R2) | `tender:view`, `tender:approve`, `bid_decision:view`, `bid_decision:approve`, `rfq:view`, `rfq:approve`, `margin:view` | A1, A2. Own organisation only (S1) |
| Commercial manager | Contractor | 05 (R2; R4 for `dispute_matter` and `jv_venture`) | `contract:view`, `contract:create`, `contract:edit`, `contract:view_value`, `contract:close`, `drawing:view`, `drawing:download`, `drawing_note:create`, `boq:view`, `boq:create`, `boq:edit`, `boq:view_price`, `boq:edit_price`, `boq:submit`, `ipc:view`, `ipc:create`, `ipc:edit`, `ipc:submit`, `ipc:export`, `ipc:view_amount`, `subcontract:view`, `subcontract:create`, `subcontract:edit`, `subcontract:approve`, `subcontract:close`, `subcontract_payment:view`, `subcontract_payment:create`, `subcontract_payment:review`, `variation:view`, `variation:create`, `variation:edit`, `variation:submit`, `eot_claim:view`, `eot_claim:create`, `eot_claim:edit`, `eot_claim:submit`, `back_charge:view`, `back_charge:create`, `back_charge:edit`, `back_charge:approve`, `back_charge:close`, `insurance_policy:view`, `insurance_policy:create`, `insurance_policy:edit`, `risk:view`, `risk:create`, `risk:edit`, `risk:close`, `dispute_matter:view`, `dispute_matter:create`, `dispute_matter:edit`, `dispute_matter:close`, `jv_venture:view`, `jv_venture:create`, `jv_venture:edit`, `jv_venture:approve`, `mobilisation:view`, `mobilisation:create`, `mobilisation:edit`, `contract_notice:view`, `contract_notice:create`, `contract_notice:edit`, `contract_event:view`, `incident_cost:view` | A1, A2, S2 clearance. `jv_venture` for each partner (S1). |
| Finance manager | Contractor | 05, 06, 07 (R2 to R4) | `bond:view`, `bond:create`, `bond:edit`, `bond:close`, `cashflow_forecast:view`, `cashflow_forecast:create`, `cashflow_forecast:edit`, `cashflow_forecast:export`, `payroll:view`, `payroll:approve`, `payroll:export`, `worker:view_wage`, `po:view`, `po:approve`, `rfq:view`, `shipment:view`, `vendor:view`, `landed_cost:view`, `budget:view`, `budget:approve`, `budget:override`, `commitment:view`, `actual:view`, `forecast:view`, `forecast:approve`, `revenue:approve`, `wip:view`, `taxinvoice:view`, `taxinvoice:issue`, `taxinvoice:cancel`, `vendorinvoice:approve`, `trn:view`, `trn:verify`, `vat:view`, `vatreturn:approve`, `rcm:approve`, `ct:approve`, `tp:view`, `tp:manage`, `fx:approve`, `pdc:view`, `pdc:create`, `pdc:edit`, `pdc:early_deposit`, `payment:view`, `payment:approve`, `journal:approve`, `journal:export`, `erp:configure`, `period:close`, `period:reopen`, `margin:view`, `vatpolicy:configure`, `report:view`, `report:export` | A1, A2, S2 and S4 clearance. `vatpolicy:configure` only after the tax review sign-off (spec 07). `payroll:approve` and `wps:submit` must be different users |
| WPS submitter | Contractor | 06 (R3) | `wps:submit`, `wps:view_ack`, `payroll:view` | A1, S4 clearance. Must differ from the payroll approver. Per-string additions: `payroll:view` also A2, `wps:submit` also A2, `wps:view_ack` also A2 (internal finances stay with the own organisation) |
| Project accountant | Contractor | 07 (R4) | `budget:view`, `commitment:view`, `actual:view`, `forecast:view`, `revenue:run`, `wip:view`, `taxinvoice:create`, `taxinvoice:view`, `vendorinvoice:capture`, `trn:view`, `trn:verify`, `vat:view`, `vatreturn:prepare`, `rcm:review`, `ct:tag`, `tp:view`, `fx:revalue`, `pdc:view`, `pdc:create`, `pdc:edit`, `journal:review`, `journal:export`, `period:close` | A1, S2 clearance. Per-string additions: `budget:view` also A2, `commitment:view` also A2, `actual:view` also A2, `forecast:view` also A2, `revenue:run` also A2, `wip:view` also A2, `vendorinvoice:capture` also A2, `vatreturn:prepare` also A2, `ct:tag` also A2, `pdc:view` also A2, `pdc:create` also A2, `pdc:edit` also A2, `journal:review` also A2, `journal:export` also A2 (internal finances stay with the own organisation), `trn:view` also A2, `trn:verify` also A2, `vat:view` also A2, `rcm:review` also A2, `tp:view` also A2, `fx:revalue` also A2, `period:close` also A2 (internal finances stay with the own organisation), `taxinvoice:create` also A2, `taxinvoice:view` also A2 (L-062: own books only) |
| Cost controller | Contractor | 07 (R4) | `budget:view`, `budget:edit`, `commitment:view`, `actual:view`, `forecast:view`, `forecast:submit`, `wip:view`, `ct:tag` | A1 (assigned projects). No `margin:view` by default. Per-string additions: `budget:view` also A2, `budget:edit` also A2, `commitment:view` also A2, `actual:view` also A2, `forecast:view` also A2, `forecast:submit` also A2, `wip:view` also A2, `ct:tag` also A2 (internal finances stay with the own organisation) |
| HR officer | Contractor, Subcontractor | 06 (R3) | `worker:view`, `worker:create`, `worker:edit`, `worker:view_identity`, `worker:offboard`, `worker:export`, `worker_document:view`, `worker_document:create`, `worker_document:edit`, `worker_certificate:view`, `worker_certificate:create`, `attendance_device:view`, `attendance_device:manage`, `camp:view`, `lesson:view`, `lesson:create`, `document:view`, `document:create`, `person_document:view`, `person_document:create`, `person_document:edit`, `person_document:export`, `person_document:view_health`, `person_certificate:view`, `person_certificate:create`, `person_certificate:edit`, `company_document:view`, `company_document:create`, `company_document:edit`, `pro_case:view`, `pro_case:create`, `pro_case:edit`, `pro_case:assign`, `expiry_watch:view`, `incident:view_medical`, `attendance_event:view`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete`, `document_requirement:view` | A1, A2, S3 clearance |
| Contractor HR (payroll) | Contractor | 06 (R3) | `worker:view_wage`, `payroll:view`, `payroll:prepare`, `wps:generate` | A1, S4 clearance. Must differ from the payroll approver. Per-string additions: `worker:view_wage` also A2 (private personal records belong to the employer), `payroll:view` also A2, `payroll:prepare` also A2, `wps:generate` also A2 (internal finances stay with the own organisation) |
| HR supervisor | Contractor | 06 (R3) | `worker:view`, `worker_document:view`, `worker_document:verify` (unused, L-057), `worker_certificate:revoke` | A1, A2, S3 clearance. Own organisation only. Must differ from the document creator. Default holder of `worker_certificate:revoke` (counterpart of the inspector's `verify`, spec 06) |
| Camp boss | Contractor | 06 (R3) | `camp:view`, `camp:manage` | A1, A4 |
| Security supervisor | Contractor | 06 (R1 for the device and review rows, R3 for the rest) | `attendance_device:view`, `attendance_device:manage`, `attendance_device:approve`, `attendance_review:view`, `attendance_review:decide`, `attendance_event:view`, `attendance_event:approve`, `booking:view`, `booking:check_in`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` | A1. Decides `LATE_FROM_REVOKED_DEVICE` events only if not the device enroller (ADR-0010 D4). Approving a device that a subcontractor on the same project owns is allowed. Per-string additions: `attendance_device:manage` also A2, `attendance_event:view` also A2, `attendance_event:approve` also A2, `attendance_review:view` also A2, `attendance_review:decide` also A2 (the user's organisation only) |
| Procurement officer | Contractor | 06 (R3) | `rfq:view`, `rfq:create`, `rfq:edit`, `rfq:submit`, `rfq:issue`, `rfq:evaluate`, `rfq:recommend`, `rfq:award`, `po:view`, `po:create`, `po:submit`, `po:issue`, `po:amend`, `po:cancel`, `po:close`, `mr:close`, `shipment:view`, `shipment:create`, `shipment:edit`, `shipment:close`, `landed_cost:view`, `landed_cost:finalise`, `vendor:view`, `vendor:create`, `vendor:prequalify`, `vendor:suspend`, `vendor:score`, `mr:view`, `mr:review` | A1, S2 clearance. The preparer of a PO cannot approve it. Per-string additions: `rfq:view` also A2, `rfq:create` also A2, `rfq:edit` also A2, `rfq:submit` also A2, `rfq:issue` also A2, `rfq:evaluate` also A2, `rfq:recommend` also A2, `rfq:award` also A2, `po:view` also A2, `po:create` also A2, `po:submit` also A2, `po:issue` also A2, `po:amend` also A2, `po:cancel` also A2, `po:close` also A2, `landed_cost:view` also A2, `landed_cost:finalise` also A2 (internal finances stay with the own organisation) |
| Plant manager | Contractor | 06 (R2 for plant, certificates, timesheets and lifting; R3 for hire) | `plant:view`, `plant:create`, `plant:edit`, `plant:hire`, `plant:assign`, `plant_certificate:view`, `plant_certificate:create`, `booking:view`, `site_certified_item:create`, `site_certified_item:edit`, `plant_hire:view_cost`, `plant_hire:create`, `plant_hire:edit`, `plant_hire:amend`, `plant_hire:confirm`, `plant_hire:reconcile`, `plant_timesheet:view`, `plant_timesheet:create`, `plant_timesheet:sign`, `plant_timesheet:dispute`, `plant_timesheet:correct`, `plant_offhire:request`, `plant_offhire:confirm`, `plant_condition:create`, `plant_condition:sign`, `lift_plan:view`, `weather_rule:view`, `weather_hold:view`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` | A1. Per-string additions: `plant_hire:view_cost` also A2, `plant_timesheet:view` also A2, `plant_timesheet:create` also A2, `plant_timesheet:sign` also A2, `plant_timesheet:dispute` also A2, `plant_timesheet:correct` also A2 (internal finances stay with the own organisation) |
| Logistics controller | Contractor | 06 (R2) | `booking:view`, `booking:approve`, `delivery:view`, `delivery:create`, `delivery:edit`, `site_stock:view` | A1, A4 |
| Consultant quantity surveyor | Consultant | 05, 07 (R2) | `boq:view`, `boq:review`, `contract:view`, `ipc:view`, `ipc:export`, `variation:view`, `variation:review`, `variation:approve`, `variation:reject`, `eot_claim:view`, `eot_claim:review`, `eot_claim:approve`, `eot_claim:reject`, `back_charge:view`, `bond:view`, `insurance_policy:view`, `risk:view`, `risk:create`, `risk:edit`, `dsr:view`, `document:view`, `document:download`, `report:view`, `report:export`, `contract_notice:view`, `tender_price:view`, `tender_price:edit`, `tender_evaluation:view`, `tender_evaluation:review`, `tender_bid:view`, `tender_award:view`, `material_check:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` | A1, A2, A3 (discipline), A4. S2 clearance |
| Certifier | Consultant | 05 (R2), R4 for the last three | `ipc:view`, `ipc:certify`, `variation:view`, `variation:instruct`, `eot_claim:view`, `eot_claim:review`, `eot_claim:approve`, `contract_notice:view`, `contract_notice:create`, `contract_notice:edit`, `contract_event:view`, `contract_event:create` | A1, A3. Holds the legal certifier appointment |
| Development manager | Developer | 05 (R4 for `feasibility_model`, R2 for the rest) | `feasibility_model:view`, `feasibility_model:create`, `feasibility_model:edit`, `feasibility_model:approve`, `contract:view`, `risk:view`, `risk:create`, `risk:edit`, `cashflow_forecast:view` | A1, A2. Own organisation only (S1) |
| Developer finance | Developer | 05, 06, 07 (R1 for the contract register, R2 to R4 for the rest) | `contract:view`, `contract:create`, `contract:edit`, `contract:view_value`, `variation:view`, `ipc:view`, `ipc:approve`, `ipc:export`, `cashflow_forecast:view`, `cashflow_forecast:create`, `cashflow_forecast:edit`, `cashflow_forecast:export`, `budget:view`, `commitment:view`, `actual:view`, `taxinvoice:view`, `taxinvoice:create`, `taxinvoice:issue`, `vendorinvoice:capture`, `vendorinvoice:approve`, `trn:view`, `trn:verify`, `vat:view`, `vatreturn:prepare`, `rcm:review`, `rcm:approve`, `ct:tag`, `ct:approve`, `tp:view`, `tp:manage`, `fx:manage`, `pdc:view`, `pdc:create`, `pdc:edit`, `journal:review`, `journal:approve`, `journal:export`, `erp:configure`, `period:close`, `margin:view`, `report:view`, `report:export`, `boq:view`, `boq:view_price` | A1, A2, S2 clearance. Own books only |
| Legal officer | Any | 05 (R4) | `dispute_matter:view`, `dispute_matter:create`, `dispute_matter:edit`, `dispute_matter:close`, `contract:view`, `document:view`, `document:download`, `chat_hold:admin` | A1, A2. Own side only (S2) |
| Tax officer | Developer, Contractor | 07 (R4) | `taxinvoice:view`, `taxinvoice:review`, `taxinvoice:correct`, `trn:view`, `trn:verify`, `trn:override`, `vat:view`, `vatreturn:prepare`, `rcm:review`, `ct:tag`, `tp:view`, `tp:manage` | A1, A2, S2 clearance, own legal entity. Default holder of `trn:override`, which needs a reason and a second approver (spec 07 R-17). Maker side of the tax invoice pair: the Finance manager checks with `taxinvoice:issue` (spec 07 5.1) |
| Treasury officer | Contractor | 07 (R4) | `pdc:view`, `pdc:create`, `pdc:edit`, `fx:manage`, `cashflow_forecast:view`, `payment:view`, `payment:create`, `bank_profile:view`, `bank_profile:edit` | A1, A2, S2 clearance, own legal entity. Registers PDCs, records receipts and payments, and maintains bank profiles (spec 07 J-5, 3.4). Early deposit stays with the Finance manager (`pdc:early_deposit`) |
| Permits liaison (PRO) | Contractor | 02 (R1) | `noc:view`, `noc:create`, `noc:edit`, `noc:submit`, `noc:record_decision`, `noc:close`, `noc:view_fee`, `document:view`, `document:create`, `document:download`, `drawing:view`, `drawing_note:create`, `drawing:download`, `authority_inspection:create`, `authority_inspection:edit`, `authority_inspection:record_result`, `authority_inspection:action_done` | A1 |
| Organisation admin | Any | 01 (R1) | `user:view`, `user:invite`, `user:invite_batch`, `user:edit`, `user:suspend`, `invitation:view`, `invitation:revoke`, `role:view`, `role:assign`, `organisation:view`, `organisation:edit`, `organisation:export`, `participant:view`, `participant:accept`, `stamp:view`, `stamp:manage`, `stamp:revoke`, `compliance_settings:view`, `compliance_settings:edit`, `document_requirement:view`, `form_template:view`, `form_template:create`, `form_template:edit`, `form_template:publish`, `form_template:retire` | A2. One per organisation, scoped to its own organisation. The first user of an onboarded organisation gets it. It delegates only permissions it holds and that fit the ceiling of the invitee's party class (tenant onboarding design, T-03). **The strings above are the explicit set. The expanded set (these plus the 3.3.1 baseline) is generated into `packages/policy/src/generated/role-grants.ts` (`organisation_admin`), which is authoritative for what the policy service enforces and is regenerated from this row, so the two cannot disagree.** A policy test pins its A2 scope for the five delegation-sensitive strings (`role:assign`, `stamp:manage`, `user:invite_batch`, `participant:accept`, `organisation:export`) and checks that `organisation_admin` holds no ceiling-governed permission, and pins the exact set for every `any` role. The Legal officer holds `document:view` and `document:download` (spec 05 R4). A new `any` role or grant fails until it is added with a reason. A company manages its own form templates with this role, because a company route counts company roles only. The delegation rule is R-71 |
| Platform administrator | Platform staff | 01 (R1) | `rulepack:view`, `rulepack:admin`, `ai_platform:unlock_government` | Group (G). Not a tenant role |
| Lifting supervisor or appointed person | Contractor, Subcontractor | 06 (R2) | `lift_plan:view`, `lift_plan:create`, `lift_plan:edit`, `lift_plan:submit`, `lift_plan:approve`, `lift_plan:activate`, `lift_plan:close`, `plant:view`, `plant_certificate:view`, `weather_rule:view`, `weather_hold:view` | A1, A2, A4. The author of a plan never approves a step (SEGREGATION_OF_DUTIES) |
| Tender runner | Consultant | 05 (R1) | `tender_package:view`, `tender_package:create`, `tender_package:edit`, `tender_package:issue`, `tender_invitation:view`, `tender_invitation:create`, `tender_invitation:edit`, `tender_clarification:view`, `tender_clarification:answer`, `tender_clarification:publish`, `tender_addendum:view`, `tender_addendum:create`, `tender_addendum:issue`, `tender_bid:view`, `tender_bid:open`, `tender_evaluation:view`, `tender_evaluation:create`, `tender_evaluation:score`, `tender_evaluation:review`, `tender_price:view`, `tender_award:view`, `tender_award:recommend` | A1, A2 |
| Tender evaluator | Consultant | 05 (R1) | `tender_clarification:view`, `tender_addendum:view`, `tender_bid:view`, `tender_evaluation:view`, `tender_evaluation:score` | A1, A2. Technical only: holds no `tender_price` string |
| Subcontract tender runner | Contractor | 05 (R1) | `tender_package:view`, `tender_package:create`, `tender_package:edit`, `tender_package:issue`, `tender_invitation:view`, `tender_invitation:create`, `tender_invitation:edit` | A1, A2. A main contractor's own subcontract tenders only (tender design): the database refuses any other party type |
| Tender employer representative | Developer | 05 (R1) | `tender_package:view`, `tender_invitation:view`, `tender_clarification:view`, `tender_addendum:view`, `tender_bid:view`, `tender_evaluation:view`, `tender_evaluation:review`, `tender_price:view`, `tender_award:view`, `tender_award:approve`, `tender_award:reject`, `project_stage:reopen`, `project_stage:admin` | A1, A2. The owner, the PMC and the PQS side of the tender bundle |

**Developer finance and the contract register (decided by the leader, P-CON-2).** The role holds
`contract:view`, `contract:create`, `contract:edit` and `contract:view_value` in R1, for contracts in
which its own company is a party. `developer_representative` sees headers only. Where the host is a
consultant, no consultant role holds any of the four for the contracts of others.

#### 3.4.4 Grants added to the roles in 3.4.2 by module specs

Each row adds the listed strings to the role of the same name in 3.4.2. The release is that of the resource (3.3). The "exactly as stated" rule applies: a grant appears here only where the proposing spec names the role for it.

| Role (3.4.2) | Release | Added explicit permissions |
| --- | --- | --- |
| Project manager (PM), Contractor | R1 | `progress:view`, `progress:edit`, `progress_report:submit`, `progress_report:record_submission`, `report_profile:view`, `evidence:view_original`, `labtest:view`, `ncr:view_cost`, `incident:notify_authority`, `hsekpi:view`, `hsekpi:export`, `meeting_action:assign`, `contract:view`, `contract:create`, `contract:edit`, `contract:view_value`, `submittal:send_subcontractor`, `subcontractor_contact:view`, `subcontractor_contact:manage` |
| Project manager (PM), Contractor | R2 | `contract:close`, `boq:view`, `ipc:view`, `subcontract:view`, `subcontract_payment:view`, `subcontract_payment:approve`, `variation:view`, `variation:create`, `variation:edit`, `variation:submit`, `eot_claim:view`, `eot_claim:create`, `eot_claim:edit`, `eot_claim:submit`, `back_charge:view`, `risk:view`, `risk:create`, `risk:edit`, `risk:close`, `bond:view`, `insurance_policy:view`, `schedule:view`, `schedule:import`, `evm:view_progress`, `evm:view_cost`, `delay_event:view`, `delay_event:create`, `delay_event:edit`, `delay_event:link_evidence`, `booking:view`, `booking:create`, `contract_notice:view`, `attendance_device:view`, `attendance_device:approve`, `attendance_event:view`, `attendance_event:approve`, `attendance_review:view`, `attendance_review:decide` |
| Project manager (PM), Contractor | R3 | `attendance_day:approve`, `lesson:view`, `lesson:create`, `lesson:review`, `lesson:publish`, `po:view`, `po:approve`, `mr:view` |
| Project manager (PM), Contractor | R4 | `budget:view`, `commitment:view`, `actual:view`, `forecast:view`, `forecast:submit`, `wip:view`, `taxinvoice:create`, `taxinvoice:view`, `trn:view`, `pdc:view`, `toc:view`, `toc:create`, `toc:submit`, `tc:view`, `tc:create`, `tc:execute`, `green:view`, `green:create`, `green:edit`, `waste:view`, `waste:create`, `envlog:view`, `envlog:create`, `warranty:view`, `warranty:create`, `warranty:edit`, `closeout:view`, `closeout:create`, `closeout:edit`, `facility_asset:view` |
| Project director, Developer | R1 | `progress:view`, `minutes:view`, `minutes:comment`, `minutes:approve`, `report_profile:view`, `hsekpi:view`, `ncr:view_cost`, `meeting_action:assign`, `compliance_status:view_counts`, `contract:view`, `contract:view_value`, `position:create`, `position:edit`, `position:remove` |
| Project director, Developer | R2 | `boq:view`, `boq:view_price`, `boq:approve`, `contract:approve`, `ipc:view`, `variation:view`, `variation:approve`, `eot_claim:view`, `eot_claim:approve`, `bond:view`, `insurance_policy:view`, `risk:view`, `risk:create`, `risk:edit`, `cashflow_forecast:view`, `schedule:view`, `evm:view_progress`, `delay_event:view`, `mobilisation:view`, `mobilisation:approve`, `contract_notice:view`, `contract_notice:create`, `contract_notice:edit`, `contract_event:view`, `contract_event:create` |
| Project director, Developer | R3 | `po:view`, `po:approve`, `vendor:view`, `vendor:approve` |
| Project director, Developer | R4 | `budget:view`, `commitment:view`, `actual:view`, `taxinvoice:view`, `trn:view`, `pdc:view`, `toc:view`, `toc:approve`, `green:view`, `green:approve`, `warranty:view`, `dispute_matter:view` |
| Developer representative | R1 | `ncr:decide_cost`, `progress:view`, `minutes:view`, `minutes:comment`, `minutes:approve`, `report_profile:view`, `hsekpi:view`, `compliance_status:view_counts`, `contract:view`, `position:create`, `position:edit`, `position:remove` |
| Developer representative | R2 | `ipc:view`, `variation:view`, `eot_claim:view`, `boq:view` |
| Site engineer, Contractor and Subcontractor | R1 | `progress:view`, `progress:edit`, `labtest:view`, `report_profile:view` |
| Site engineer, Contractor and Subcontractor | R2 | `booking:view`, `booking:create` |
| Site engineer, Contractor and Subcontractor | R3 | `mr:view`, `mr:create`, `mr:submit`, `timesheet:view`, `timesheet:approve`, `pour:view`, `pour:create`, `pour:record`, `pour:close`, `lesson:view`, `lesson:create`, `plant:view`, `camp:view`, `po:view`, `shipment:view`, `vendor:view` |
| Foreman, Contractor and Subcontractor | R2 | `booking:view`, `booking:create`, `attendance_event:create` |
| Foreman, Contractor and Subcontractor | R3 | `attendance_day:view`, `timesheet:view`, `pour:view`, `pour:create`, `lesson:view`, `lesson:create`, `mr:view` |
| Planner | R1 | `progress:view`, `progress:edit`, `progress_report:submit`, `report_profile:view` |
| Planner | R2 | `evm:view_progress`, `evm:view_cost` |
| Quantity surveyor (QS), Contractor | R2 | `boq:create`, `boq:edit`, `boq:view_price`, `boq:edit_price`, `boq:submit`, `ipc:create`, `ipc:edit`, `ipc:submit`, `ipc:export`, `variation:view`, `variation:create`, `variation:edit`, `variation:submit`, `eot_claim:view`, `eot_claim:create`, `eot_claim:edit`, `eot_claim:submit`, `subcontract_payment:view`, `subcontract_payment:create`, `subcontract_payment:review`, `ipc:view_amount` |
| Quantity surveyor (QS), Contractor | R1, R3 | `ncr:view_cost`; `mr:view`, `mr:review`, `mr:approve`, `landed_cost:view`, `po:view` |
| Quantity surveyor (QS), Contractor | R2 | `drawing:view`, `drawing:download`, `drawing_note:create` |
| QA/QC engineer | R1 | `ncr:decide_cost`, `labtest:view`, `labtest:create`, `labtest:edit` |
| HSE officer | R1 | `incident:view_person`, `tbt:view_attendance`, `hsekpi:view`, `hsekpi:export`, `heat_log:view`, `heat_log:create`, `midday_schedule:manage` |
| HSE officer | R3 | `worker_certificate:view`, `competency_requirement:view`, `competency_requirement:edit` |
| Timekeeper / HR | R1 | `tbt:view_attendance` |
| Timekeeper / HR | R2 | `attendance_review:view`, `attendance_review:decide`, `attendance_event:view`, `attendance_event:create` |
| Timekeeper / HR | R3 | `attendance_day:view`, `attendance_day:correct`, `timesheet:view`, `timesheet:allocate` |
| Storekeeper | R3 | `grn:view`, `grn:create`, `grn:inspect`, `grn:accept`, `grn:reject`, `stock:view`, `stock:issue`, `stock:transfer`, `stock:adjust`, `stock:count`, `mr:view`, `po:view`, `shipment:view`, `booking:view` |
| Resident engineer (RE), Consultant | R1 | `progress:view`, `progress:verify`, `progress_report:certify`, `report_profile:view`, `wir:release_hold`, `ncr:accept_capa`, `labtest:view`, `labtest:review`, `ptw:suspend`, `evidence:view_original`, `hsekpi:view`, `incident:view`, `tbt:view`, `meeting_action:assign`, `compliance_status:view_counts`, `ipc:view`, `position:create`, `position:edit`, `position:remove` |
| Resident engineer (RE), Consultant | R2 | `evm:view_progress` |
| Resident engineer (RE), Consultant | R3 | `pour:view`, `pour:approve`, `plant_certificate:view`, `plant_certificate:verify`, `vendor:view` |
| Resident engineer (RE), Consultant | R4 | `tc:view`, `tc:witness`, `toc:view`, `toc:certify`, `dlc:view`, `dlc:certify`, `warranty:view`, `green:view`, `green:approve`, `dlc:create`, `facility_asset:view` |
| Inspector, Consultant | R1 | `wir:release_hold`, `labtest:view`, `labtest:review`, `ptw:view`, `compliance_status:view_counts` |
| Inspector, Consultant | R3 | `worker_certificate:view`, `worker_certificate:verify`, `plant_certificate:view`, `plant_certificate:verify`, `competency_requirement:view`, `pour:view` |
| Inspector, Consultant | R4 | `tc:view`, `tc:witness` |
| Subcontractor PM | R2 | `subcontract:view`, `subcontract_payment:view`, `subcontract_payment:create`, `subcontract_payment:edit`, `subcontract_payment:submit`, `variation:view`, `variation:create`, `variation:edit`, `variation:submit`, `eot_claim:view`, `eot_claim:create`, `eot_claim:edit`, `eot_claim:submit`, `back_charge:view`, `back_charge:respond`, `insurance_policy:view`, `rfq:view`, `rfq:submit`, `booking:view`, `booking:create`, `delay_event:view`, `delay_event:create` |
| Subcontractor PM | R3 | `mr:view`, `mr:create`, `mr:submit`, `pour:view`, `pour:create`, `plant:view`, `plant:create`, `plant:edit`, `plant_certificate:view`, `plant_certificate:create`, `camp:view`, `attendance_day:view`, `timesheet:view`, `worker_document:view`, `worker_document:create`, `worker_document:edit`, `worker_certificate:view`, `worker_certificate:create`, `grn:view`, `lesson:view`, `lesson:create` |
| Subcontractor PM | R4 | `commitment:view`, `actual:view`, `taxinvoice:create`, `taxinvoice:view`, `trn:view`, `pdc:view`, `pdc:create`, `pdc:edit`, `tc:view`, `tc:create`, `tc:execute`, `warranty:view`, `warranty:create`, `warranty:edit`, `green:view`, `green:create`, `green:edit`, `waste:view`, `waste:create`, `envlog:view`, `envlog:create`, `dispute_matter:view`, `dispute_matter:create`, `dispute_matter:edit` |
| Tenant admin | R1 | `report_profile:view`, `report_profile:edit` |
| Read-only auditor | R1 | `progress:view`, `report_profile:view`, `minutes:view`, `labtest:view`, `hsekpi:view` |
| Project manager (PM), Contractor and Tenant admin | R1 | `attachment:remove`, `portal_link:view`, `portal_link:create`, `portal_link:revoke`, `qr_code:generate`, `qr_code:revoke`, `rulepack:view`, `signature:verify`, `noc:view_fee` (PM only) |
| Contractor document controller | R1 | `attachment:remove`, `drawing:publish`, `portal_link:view`, `portal_link:create`, `portal_link:revoke`, `qr_code:generate`, `qr_code:revoke`, `signature:verify`, `submittal:send_subcontractor`, `subcontractor_contact:view`, `subcontractor_contact:manage` |
| Consultant document controller | R1 | `attachment:remove`, `drawing:publish`, `portal_link:view`, `portal_link:create`, `portal_link:revoke`, `qr_code:generate`, `qr_code:revoke`, `signature:verify` |
| Project director, Developer | R1 (02) | `noc:approve`, `noc:view_fee`, `portal_link:view`, `portal_link:create` |
| Subcontractor PM | R1 (02) | `portal_link:view`, `portal_link:create` |
| Resident engineer (RE), Consultant | R1 (02) | `noc:view_fee`, `portal_link:view`, `portal_link:create` |
| Storekeeper | R3 (06) | `qr_code:generate` |
| Read-only auditor | R1 (audit) | `signature:verify` |
| Project manager (PM), Contractor | R1 | `blocker:view`, `blocker:create`, `blocker:edit`, `blocker:acknowledge`, `blocker:assign`, `blocker:close`, `dsr:review`, `minutes:approve`, `deviation:create`, `deviation:edit`, `deviation:submit`, `look_ahead:view`, `look_ahead:edit`, `milestone:view`, `milestone:edit`, `authority_inspection:create`, `authority_inspection:edit`, `authority_inspection:record_result`, `authority_inspection:action_done`, `form_template:retire`, `form_submission:edit`, `form_submission:export`, `form_submission:withdraw`, `signature:revoke` |
| Project director, Developer | R1 | `blocker:view`, `blocker:create`, `blocker:assign`, `deviation:create`, `deviation:approve`, `deviation:reject`, `baseline:acknowledge`, `progress_report:acknowledge`, `milestone:view`, `look_ahead:view`, `schedule:view`, `delay_event:view`, `authority_inspection:comment`, `noc:accept`, `noc:create`, `authority_inspection:close_action`, `ncr:decide_cost` |
| Developer representative | R1 | `blocker:view`, `blocker:create`, `blocker:acknowledge`, `deviation:create`, `baseline:acknowledge`, `progress_report:acknowledge`, `milestone:view`, `look_ahead:view`, `schedule:view`, `delay_event:view`, `authority_inspection:comment` |
| Site engineer, Contractor and Subcontractor | R1 | `blocker:view`, `blocker:create`, `blocker:edit`, `blocker:acknowledge`, `blocker:close`, `submittal:acknowledge`, `deviation:create`, `look_ahead:view`, `look_ahead:edit`, `authority_inspection:action_done`, `stamp:apply`, `form_submission:edit`, `form_submission:withdraw`, `review_action:close`, `schedule:view`, `delay_event:view`, `delay_event:create`, `delay_event:edit` |
| Foreman, Subcontractor foreman | R1 | `blocker:create`, `deviation:create`, `form_submission:edit`, `form_submission:withdraw` |
| Planner | R1 | `blocker:view`, `blocker:create`, `blocker:edit`, `blocker:acknowledge`, `look_ahead:view`, `look_ahead:edit`, `milestone:view`, `milestone:edit`, `schedule:view`, `schedule:import`, `schedule:baseline`, `delay_event:view`, `delay_event:create`, `delay_event:edit`, `delay_event:link_evidence` |
| Quantity surveyor (QS), Contractor | R1 | `blocker:view` |
| QA/QC engineer | R1 | `form_submission:edit`, `form_submission:export`, `form_submission:withdraw`, `attachment:annotate`, `snag:verify`, `ncr:accept_capa`, `ncr:close` |
| HSE officer | R1 | `form_submission:edit`, `form_submission:export`, `form_submission:withdraw` |
| Contractor document controller | R1 | `stamp:view`, `stamp:apply`, `submittal:acknowledge`, `review_action:close`, `markup:view`, `markup:create`, `attachment:annotate` |
| Consultant document controller | R1 | `stamp:view`, `stamp:apply`, `markup:view`, `attachment:annotate` |
| Resident engineer (RE), Consultant | R1 | `blocker:view`, `blocker:create`, `blocker:edit`, `blocker:acknowledge`, `blocker:assign`, `blocker:close`, `minutes:approve`, `deviation:create`, `deviation:edit`, `deviation:review`, `baseline:acknowledge`, `milestone:view`, `milestone:certify`, `look_ahead:view`, `authority_inspection:comment`, `authority_inspection:close_action`, `noc:accept`, `noc:create`, `periodic_report:create`, `periodic_report:edit`, `soil_investigation:create`, `soil_investigation:edit`, `soil_investigation:witness`, `markup:view`, `markup:create`, `review_action:verify`, `review_action:reject_closure`, `wir_comment_action:close`, `attachment:annotate`, `schedule:view`, `delay_event:view` |
| Inspector, Consultant | R1 | `markup:view`, `markup:create`, `review_action:verify`, `review_action:reject_closure`, `authority_inspection:comment`, `wir_comment_action:close`, `attachment:annotate` |
| Lead consultant / design manager | R1 | `blocker:view`, `blocker:acknowledge`, `baseline:acknowledge`, `baseline:approve`, `schedule:view`, `deviation:create`, `deviation:edit`, `deviation:review`, `deviation:approve`, `deviation:reject`, `authority_inspection:comment`, `noc:accept`, `noc:view`, `noc:create`, `soil_investigation:create`, `soil_investigation:edit`, `soil_investigation:witness`, `markup:view`, `markup:create`, `review_action:verify`, `review_action:reject_closure`, `attachment:annotate`, `compliance_status:view_counts` |
| Subcontractor PM | R1 | `blocker:view`, `blocker:create`, `blocker:edit`, `blocker:acknowledge`, `blocker:close`, `minutes:view`, `minutes:comment`, `submittal:acknowledge`, `review_action:close`, `deviation:create`, `look_ahead:view`, `look_ahead:edit`, `authority_inspection:create`, `authority_inspection:edit`, `authority_inspection:record_result`, `authority_inspection:action_done`, `contract:view` |
| Tenant admin | R1 | `user:invite_batch`, `invitation:view`, `invitation:revoke`, `tenant:export`, `tenant:offboard`, `operator_access:view`, `operator_access:consent`, `user_session:revoke`, `signature:revoke` |
| Read-only auditor | R1 | `blocker:view`, `operator_access:view` |
| Developer representative | R1 | `delivery:view`, `site_stock:view` |
| Project director, Developer | R1 | `signature:verify` |
| Developer representative | R1 | `signature:verify` |
| Project director, Developer | R1 | `delivery:view`, `site_stock:view` |
| Lead consultant / design manager | R1 | `delivery:view`, `site_stock:view` |
| Inspector, Consultant | R1 | `delivery:view`, `site_stock:view` |
| Developer representative | R1 | `form_submission:view` |
| Project director, Developer | R1 | `form_submission:view` |
| Resident engineer (RE), Consultant | R1 | `form_submission:view`, `form_submission:create`, `form_submission:edit`, `form_submission:submit`, `form_submission:export`, `form_submission:withdraw` |
| Inspector, Consultant | R1 | `form_submission:view`, `form_submission:create`, `form_submission:edit`, `form_submission:submit`, `form_submission:export`, `form_submission:withdraw` |
| Lead consultant / design manager | R1 | `form_submission:view` |
| Consultant document controller | R1 | `form_submission:view` |
| Resident engineer (RE), Consultant | R1 | `delivery:view`, `site_stock:view` |
| QA/QC engineer | R1 | `delivery:view`, `site_stock:view` |
| Planner | R1 | `delivery:view` |
| Foreman, Subcontractor foreman | R1 | `delivery:view`, `site_stock:view` |
| Subcontractor PM | R1 | `delivery:view`, `delivery:create`, `delivery:edit`, `site_stock:view`, `site_stock:issue`, `site_stock:adjust` |
| Site engineer, Contractor and Subcontractor | R1 | `delivery:view`, `delivery:create`, `delivery:edit`, `site_stock:view`, `site_stock:issue` |
| Storekeeper | R1 | `delivery:view`, `delivery:create`, `delivery:edit`, `site_stock:view`, `site_stock:issue`, `site_stock:adjust` |
| Project manager (PM), Contractor | R1 | `delivery:view`, `delivery:create`, `delivery:edit`, `site_stock:view`, `site_stock:issue`, `site_stock:adjust` |
| Project manager (PM), Contractor | R1 | `emergency_plan:edit`, `responsibility:edit`, `incident:resume_work`, `incident:create`, `incident_action:complete`, `incident_cost:view`, `incident_cost:edit`, `closeout:submit`, `closeout:review`, `client_decision:create`, `client_decision:edit`, `client_decision:submit`, `client_decision:close`, `approved_sample:edit`, `material_check:create`, `lift_plan:view`, `plant_hire:view_cost`, `plant_timesheet:view`, `compliance_status:view`, `expiry_watch:view`, `pro_case:create`, `position:create`, `position:edit`, `position:remove`, `ai_hint:view`, `ai_hint:request`, `ai_hint:feedback`, `ai_hint:adopt`, `ai_document:exclude`, `chat_channel:create`, `chat_channel:admin`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete`, `document_requirement:view` |
| Project director, Developer | R1 | `client_decision:approve`, `incident_cost:view`, `closeout:view`, `closeout:approve`, `closeout:admin`, `material_check:create`, `project_stage:view`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete`, `chat_channel:create` |
| Developer representative | R1 | `client_decision:approve`, `closeout:view`, `material_check:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Site engineer, Contractor and Subcontractor | R1 | `incident:create`, `incident_action:complete`, `approved_sample:edit`, `material_check:create`, `ai_hint:view`, `ai_hint:request`, `ai_hint:feedback`, `ai_document:exclude`, `plant_timesheet:view`, `plant_timesheet:create`, `plant_timesheet:sign`, `plant_offhire:request`, `plant_condition:create`, `plant_condition:sign`, `lift_plan:view`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Foreman, Subcontractor foreman | R1 | `incident:create`, `incident_action:complete`, `plant_timesheet:view`, `plant_timesheet:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Planner | R1 | `responsibility:edit`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Quantity surveyor (QS), Contractor | R1 | `incident_cost:view`, `plant_hire:view_cost`, `plant_hire:reconcile`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| QA/QC engineer | R1 | `approved_sample:edit`, `material_check:create`, `ai_hint:view`, `ai_hint:request`, `ai_hint:feedback`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| HSE officer | R1 | `incident_action:complete`, `attendance_event:view`, `lift_plan:view`, `weather_observation:create`, `weather_hold:view`, `weather_hold:clear`, `weather_rule:view`, `person_certificate:view`, `person_certificate:create`, `expiry_watch:view`, `compliance_status:view`, `compliance_status:view_counts`, `pro_case:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Contractor document controller | R1 | `approved_sample:edit`, `bim_link:view`, `bim_link:create`, `bim_link:edit`, `ai_hint:view`, `ai_hint:request`, `ai_hint:feedback`, `ai_document:exclude`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Consultant document controller | R1 | `approved_sample:edit`, `bim_link:view`, `bim_link:create`, `bim_link:edit`, `ai_hint:view`, `ai_hint:request`, `ai_hint:feedback`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Surveyor | R1 | `incident:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Storekeeper | R1 | `incident:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Timekeeper / HR | R1 | `person_document:view`, `person_document:create`, `person_document:edit`, `person_document:export`, `person_document:view_health`, `person_certificate:view`, `person_certificate:create`, `person_certificate:edit`, `company_document:view`, `company_document:create`, `company_document:edit`, `pro_case:view`, `pro_case:create`, `pro_case:edit`, `pro_case:assign`, `expiry_watch:view`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Resident engineer (RE), Consultant | R1 | `responsibility:edit`, `client_decision:create`, `client_decision:edit`, `client_decision:submit`, `client_decision:close`, `closeout:view`, `closeout:review`, `closeout:reopen`, `toc:review`, `approved_sample:edit`, `approved_sample:tag`, `approved_sample:withdraw`, `approved_sample:retract`, `material_check:create`, `incident:create`, `ai_hint:view`, `ai_hint:request`, `ai_hint:feedback`, `ai_hint:adopt`, `chat_channel:create`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Inspector, Consultant | R1 | `incident:create`, `material_check:create`, `ai_hint:view`, `ai_hint:request`, `ai_hint:feedback`, `ai_hint:adopt`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Lead consultant / design manager | R1 | `responsibility:edit`, `client_decision:create`, `client_decision:edit`, `client_decision:submit`, `client_decision:close`, `closeout:view`, `closeout:create`, `closeout:edit`, `closeout:review`, `closeout:reopen`, `closeout:admin`, `toc:view`, `toc:review`, `approved_sample:edit`, `approved_sample:tag`, `approved_sample:withdraw`, `approved_sample:retract`, `material_check:create`, `ai_hint:view`, `ai_hint:request`, `ai_hint:feedback`, `ai_hint:adopt`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete`, `project_stage:admin`, `position:create`, `position:edit`, `position:remove` |
| Subcontractor PM | R1 | `incident:create`, `incident_action:complete`, `closeout:view`, `closeout:edit`, `closeout:submit`, `approved_sample:edit`, `material_check:create`, `plant_timesheet:view`, `plant_timesheet:create`, `plant_timesheet:sign`, `plant_offhire:request`, `plant_condition:create`, `plant_condition:sign`, `lift_plan:view`, `compliance_status:view`, `expiry_watch:view`, `pro_case:create`, `position:create`, `position:edit`, `position:remove`, `ai_hint:view`, `ai_hint:request`, `ai_hint:feedback`, `ai_document:exclude`, `chat_dm:view`, `chat_dm:create`, `chat_channel:view`, `chat_message:create`, `chat_message:edit`, `chat_message:delete` |
| Tenant admin | R1 | `ai_settings:view`, `ai_settings:edit`, `code_basis:edit`, `compliance_settings:view`, `compliance_settings:edit`, `document_type:view`, `document_type:edit`, `document_requirement:view`, `document_requirement:edit`, `chat_channel:admin`, `chat_hold:admin`, `chat_message:export` |
| Project manager (PM), Contractor | R1 | `submittal:check`, `stamp:apply` |
| Contractor document controller | R1 | `submittal:check` |
| Resident engineer (RE), Consultant | R1 | `stamp:apply` |
| Lead consultant / design manager | R1 | `stamp:apply` |
| Developer representative | R1 | `submittal:review`, `submittal:reject` |
| Project manager (PM), Contractor | R1 | `drawing_note:create` |
| Project director, Developer | R1 | `drawing_note:create` |
| Developer representative | R1 | `drawing_note:create` |
| Site engineer, Contractor and Subcontractor | R1 | `drawing_note:create` |
| Foreman, Subcontractor foreman | R1 | `drawing_note:create` |
| QA/QC engineer | R1 | `drawing_note:create` |
| Surveyor | R1 | `drawing_note:create` |
| Contractor document controller | R1 | `drawing_note:create` |
| Consultant document controller | R1 | `drawing_note:create` |
| Resident engineer (RE), Consultant | R1 | `drawing_note:create` |
| Inspector, Consultant | R1 | `drawing_note:create` |
| Lead consultant / design manager | R1 | `drawing_note:create` |
| Subcontractor PM | R1 | `drawing_note:create` |
| Planner | R1 | `drawing:view`, `drawing_note:create` |
| HSE officer | R1 | `drawing:view`, `drawing_note:create` |

The 3.4.2 QS row is a Contractor role. The consultant counterpart is the Consultant quantity surveyor in 3.4.3.

Every catalogue action has a default holder. Where the proposing spec named no role, the holder is a leader-accepted default that a tenant can change: `trn:override` goes to the Tax officer (spec 07 says the Tax officer "verifies or overrides with reason" and R-17 adds a second approver), and `worker_certificate:revoke` goes to the HR supervisor, the counterpart of the inspector's `verify` (spec 06 names no revoker). `meeting_action:assign` goes to the meeting chair roles, which are the project managers of the developer, consultant and contractor parties (spec 03 matrix: the chair of each party creates and edits the series).

### 3.5 Field-sensitivity classes

| Class | Name | Examples | Rule |
| --- | --- | --- | --- |
| S0 | Public within project | Titles, statuses, dates | Visible to anyone with `view` |
| S1 | Party-internal | Internal comments, draft notes, cost codes | Visible only to the owning organisation |
| S2 | Commercial | Rates, BOQ prices, contract values, IPC amounts | Needs commercial clearance. Masked as `••••` otherwise. Every view of S2 export is logged |
| S3 | Personal data | Emirates ID, passport, visa, labour card, injury details, photos of faces | Application-level field encryption (ADR-0005). Needs `worker:view_identity` or `incident:view`. Every view is logged |
| S4 | Wage and financial personal | Wages, deductions, bank details | Needs `worker:view_wage`. Encrypted. Viewing is logged. Never exported without `export` plus justification |

Masking is done server-side. A masked field never reaches the browser.

### 3.6 External and occasional users (U-08)

- **Party portal:** invited participants log in and see the same screens, filtered by their role and ABAC. No separate data copy.
- **Secure transmittal link:** a single-use or time-limited link to a set of documents for an occasional recipient. Needs `portal_link:create`. Optional password, expiry (product default (configurable): 14 days), download count limit and watermarking. Every access is logged. The recipient cannot see anything else.
- **No supplier access.** `supplier` and `manpower_agency` participants have no users in any release (L-061, RULINGS §14). The main contractor records their documents.
- **Access modes.** A participant is either a **platform user** (`access_mode = user`: its people have logins and project memberships) or **record-only** (`access_mode = record_only`: no login, no `user` rows tied to it, no `project_member` rows, no dashboard). **`authority` is record-only and is never invited (L-040).** **`fm_operator` is record-only too (L-042):** it receives handover documents (O&M manuals, as-builts, training records) as a recipient, has no login and no facility-management features. The main contractor's users upload and maintain its permits, NOCs, inspection results and completion certificates. Each record names the issuing authority (the `authority` participant, with its `authority_kind`) and the uploader. The state of a government record is the project team's statement, kept as evidence attachments, not the authority's own entry. **`master_developer`, `insurer_broker` and `bonding_bank` are record-only** (the developer's team or the main contractor uploads their NOCs, policies and bonds). **`testing_lab` and `tpi_agency` are record-only in R1** (the contractor or supervisor uploads for them) **and platform users from R2**: they then log in and may create records only for the requests assigned to them. Changing the mode is an audited administrator action and never changes the party type.

### 3.7 Party classes, party types, tiers and narrowing

A **party class** is the ceiling column in 3.4.1. A **party type** is the specific appointment on a project (`participant.party_type`). Each type belongs to exactly one class, inherits its ceiling and may only narrow it (R-55, R-58). Each type also has one of four **tiers** (`ownership`, `consultancy`, `execution`, `verification`), the owner's permission hierarchy (L-040). The tier is a dashboard and reporting attribute derived from the type. It grants nothing by itself: permissions come from the class ceiling, the narrowing and the role templates. Specialisms and authority kinds are attributes, not types.

**Type exclusions.** Where a party type never holds a permission of its class (`contract:view_value` for `pmc` and `cost_consultant`, `contract:create` and `contract:edit` for `pmc`), a principal without a known party type of its class is refused that permission.

**Why PMC and PQS are in the `developer` class (L-040).** They never see the amount of a contractor's payment claim: they confirm its step only (L-062, spec 05 section 5.0). They act for the client and approve budgets, IPCs, variations and milestones under the client's **delegated authority**. Putting them in the `consultant` class would cap them at reviewer powers. In the `developer` class they inherit the client ceiling, and their narrowing and the delegation record (section 4.6) keep them inside what the client delegated. The client keeps final approval wherever the contract says so (an approval-engine step addressed to the client's own participant). A type never exceeds its class ceiling, and the PMC and PQS never gain the `contractor` or `consultant` design powers.

| Party type | Tier | Class | Narrowing of the class ceiling | Attribute |
| --- | --- | --- | --- | --- |
| `developer` | ownership | `developer` | none. Default type of the class | |
| `pmc` | ownership | `developer` | none in the ceiling, except that it never holds `contract:view_value`, `contract:create`, `contract:edit`, `boq:view_price`, `boq:approve`: it manages for the developer and employs nobody. What it may approve is limited by its delegation record (`contract_party` delegation, section 4.6) | |
| `cost_consultant` | ownership | `developer` | limited to `document`, `correspondence`, `meeting`, `minutes`, `meeting_action`, `report`, `ball_in_court`, `dashboard` and view-only `submittal`, `rfi`, `project_stage`, `boq` (quantities, never rates), and `deviation` (view, and create for `sample_mismatch` only). Never holds `contract:view_value`, `boq:view_price` or `boq:approve`. Commercial access comes from contract roles (section 4.6) | |
| `lead_consultant` | consultancy | `consultant` | none. Default type of the class. Keeps `noc:create`, `noc:edit`, `noc:submit` | |
| `mep_consultant` | consultancy | `consultant` | removes `project_stage:admin`, `tender_package:create`, `tender_package:edit`, `tender_package:issue`. Appointed directly by the owner under a parentless `consultancy` contract (L-045). Keeps `noc:create`, `noc:edit`, `noc:submit` | |
| `design_subconsultant` | consultancy | `consultant` | removes `drawing:publish`, `drawing:manage_register`, `transmittal:void`, `rfi:close`, `rfi:reopen`, `noc:create`, `noc:edit`, `noc:submit`, `project_stage:admin`, `tender_package:create`, `tender_package:edit`, `tender_package:issue`. Appointed by the lead consultant or by the main contractor (R-69): the ceiling is the same either way | `specialism`: `architecture`, `structural`, `geotechnical`, `mep`, `facade`, `acoustic`, `vertical_transport`, `fire_life_safety`, `sustainability`, `bim`, `landscape`, `interior_design`, `traffic`, `surveying` |
| `supervision_consultant` | consultancy | `consultant` | removes `drawing:create`, `drawing:edit`, `drawing:publish`, `drawing:manage_register`, `transmittal:void`, `noc:create`, `noc:edit`, `noc:submit`, `project_stage:admin`, `tender_package:create`, `tender_package:edit`, `tender_package:issue` | |
| `enabling_contractor` | execution | `contractor` | removes `noc:record_decision`, `noc:close`, `tender_package:view`, `tender_package:create`, `tender_package:edit`, `tender_package:issue`, `tender_package:cancel`. Only `main_contractor` has the full `noc` write set (L-040) | |
| `main_contractor` | execution | `contractor` | none. Default type of the class. The only type with the full `noc` write set | |
| `nominated_subcontractor` | execution | `subcontractor` | none | `specialism`: `mep`, `facade`, `fit_out`, `civil`, `other` |
| `domestic_subcontractor` | execution | `subcontractor` | none. Default type of the class | `specialism`: as above |
| `supplier` | execution | `supplier` | none. Default type of the class. Tier proposed (not in the owner's table) | |
| `manpower_agency` | execution | `supplier` | limited to `document`, `correspondence`, `ball_in_court`, `report`. Tier proposed | |
| `testing_lab` | verification | `verifier` | limited to `document`, `correspondence`, `ball_in_court`, `report` and view-only `project_stage`. Uploads only for the requests assigned to it (A2, A6) | |
| `tpi_agency` | verification | `verifier` | removes `snag:create`. Uploads only for the requests assigned to it (A2, A6) | |
| `commissioning_agent` | verification | `verifier` | none. Default type of the class. Tier proposed (not in the owner's table) | |
| `authority` | verification | `authority` | record-only, no ceiling | `authority_kind`: `municipality`, `civil_defence`, `utility`, `telecom`, `planning_or_free_zone`, `roads_transport`, `security_regulator`, `land_department`, `other` |
| `master_developer` | verification (proposed) | `authority` | record-only, no ceiling. Issues plot rules, NOCs and design approvals inside a master community | |
| `insurer_broker` | execution (proposed) | `financier` | record-only, no ceiling | |
| `bonding_bank` | execution (proposed) | `financier` | record-only, no ceiling | |
| `hotel_operator` | verification (proposed) | `verifier` | limited to `document`, `correspondence`, `ball_in_court`, `report` and view-only `project_stage`. Later release | |
| `fm_operator` | verification | `operator` | record-only, no ceiling (L-042). A recipient of handover documents. Tier proposed: verification | |

**Verifiers on the organisation chart (leader ruling).** A testing laboratory, inspection agency, commissioning agent or hotel operator with a login reads the chart and fills its own seats, through the role `Verifier lead`; contacts are as wide as the holder chose, as for everyone. An insurance broker and a bonding bank get neither: they do not work on the site. The narrowing lists above concern the class ceiling, and the chart has none.

**Two points on `cost_consultant`.**

- **`deviation:create` is refused for now, on purpose.** The row above allows it for `sample_mismatch` only, and a permission cannot carry that condition. The type gains it with the deviation register, which refuses the other kinds.
- **Open contradiction: payment certificates and contracts.** The row says that commercial access comes from contract roles, but the list it limits the type to has no `ipc` or `contract`, and a role can never exceed the narrowing. So the type has no access to either. The owner decides it with the money modules; until then it stays closed.

**Default type per class** keeps old data valid. The migration sets `consultant` to `lead_consultant`, `contractor` to `main_contractor`, `subcontractor` to `domestic_subcontractor` and the other ids to themselves (R-55). An administrator who retypes a participant into another class re-evaluates its roles at once, and the change is audited. The full catalogue of types, widgets and releases is `docs/product/PARTIES.md`. Release assignments are proposed. The leader sets the R1 party set after the UAE project lifecycle research (L-044).

## 4. Domain model

### 4.1 Common envelope

Every business entity carries these columns. Entities listed in 4.4 additionally support attachments, links, location and audit as stated.

| Field | Purpose |
| --- | --- |
| `id` (UUID) | Primary key |
| `tenant_id` | Host tenant for RLS (ADR-0005) |
| `project_id` | Project scope where applicable |
| `ref` | Human-readable reference, for example `RFI-DXB123-0042`. The scope token rule is in 4.3 |
| `created_at`, `created_by`, `updated_at`, `updated_by` | Provenance |
| `row_version` | Optimistic concurrency counter. The bare word "version" is not used for it (glossary C-14): `document_version` is a file version, `revision` is a controlled drawing or submittal revision, `template_version` is a template or rule pack version |
| `deleted_at` | Soft delete (retention applies) |
| `owner_org_id` | Organisation that owns the record (drives A2) |

**Money fields (glossary C-33).** Every amount is stored as `<name>_minor`, an integer in minor units, plus a `currency` code. When the currency is not AED, the AED amount is stored beside it. Amount fields carry no currency-named suffix, and there are no floating-point or decimal "amount" columns for money. Specs 03, 05, 06 and 07 follow this rule.

### 4.2 Core entities

| Entity | Key fields | Notes |
| --- | --- | --- |
| `tenant` | name, plan, deployment reference, retention policy, default locale, enabled features | One subscribing company account. Host of projects. Where and how a tenant is hosted is decided per client and recorded in ADR-0012, not here |
| `organisation` | `tenant_id`, legal name (en, ar), trade licence no., licence expiry, emirate, TRN, party types, parent org, `tenant_owned` flag, optional `registry_key` | A tenant-scoped directory row (ADR-0005 Amendment 1 (pending)). The same company in several host tenants has one row in each, and there is no global organisation table. An external organisation invited to a project gets a row in the host tenant. The row owns the licence number, the licence expiry and the TRN value (glossary C-13, integration map G-38). TRN verification state is owned by spec 07 `party_tax_profile`, and spec 06 `vendor` and spec 07 `legal_entity` hold only an `organisation_id`. `tenant_owned` marks the row that is the tenant's own company (glossary C-28). `registry_key` (trade licence number plus emirate) is optional and is used only for duplicate detection and display inside one tenant. It is not unique across tenants, is never a foreign key, and no query, index or job compares it across tenants. Licence expiry raises `organisation.licence_status_changed` (section 10, R2) |
| `user` | `tenant_id`, `identity_id`, display name, locale, mobile, MFA status (read from the identity provider) | A tenant-scoped directory row linked to one global identity-provider identity (ADR-0005 Amendment 1 (pending)). A person who works for several host tenants has one identity and one `user` row per tenant. Credentials and MFA live only in the identity provider |
| `membership` | `tenant_id`, user, organisation, job title, status | Links a `user` row to an `organisation` row of the same tenant |
| `project` | name (en, ar), code, emirate profile, hosting tenant, status, start and end dates, default calendar, currency | A project is hosted by one tenant (ADR-0005) |
| `participant` | project, organisation, `party_type`, `party_class` and `tier` (both derived from the type, never written), `specialism` or `authority_kind` (nullable), `access_mode`, status, invited by, `appointed_by_participant_id`, `nominated_by_participant_id` (nominated subcontractors, the client), `contracted_by_participant_id` (the participant whose contract appoints it, for a nominated subcontractor the main contractor), appointment start and end, end reason | One row per appointment, per project (glossary C-35 to C-40). An organisation may hold several rows on one project. Types and classes are in section 3.7 and `docs/product/PARTIES.md`. The old single `contract reference` is replaced by `contract_party` rows |
| `contract_party` | `tenant_id`, `contract_id`, `participant_id`, `role` (`employer`, `contractor`, `engineer`, `pmc`, `pqs`, `administrator`) | Membership table, class WSH (section 4.6, ADR-0005 Amendment 4). Holds no amounts. The two contracting rows (`employer`, `contractor`) are mandatory. Written only through `SECURITY DEFINER` functions that check the caller. The contract entity itself is owned by spec 05. Participants can see which contracts exist (the existence of a subcontract is site information), never its amounts |
| `contract_party_authority` | `tenant_id`, `project_id`, `contract_id`, `participant_id`, `role`, `delegation_ref`, `approval_limit_minor` | Class `CON`. The client's delegation to a `pmc` or `pqs` role and the amount up to which it approves. Readable only by parties to that contract |
| `project_member` | project, user, participant, role assignments, ABAC conditions | |
| `role`, `permission` | name, scope, permission set | Templates plus custom roles |
| `lbs_node` | project, parent, level type (plot, zone, building, floor, unit), code, name (en, ar), geo reference | Location hierarchy. Arbitrary depth, standard level types |
| `wbs_node` | project, parent, `node_type` (`project`, `package` or `activity`), code, name, `cost_code_id`, `discipline_id` | Work structure used by planning and cost. Spec 03 adds its progress fields in a one-to-one `wbs_progress_config` table. `cost_code_id` is a foreign key to spec 07 `cost_code` (glossary C-2) |
| `discipline`, `trade` | code, name (en, ar), status | Two reference lists owned by spec 01 (glossary C-15). `discipline` is a design discipline (architecture, structure, MEP). `trade` is a site trade. Other records hold `discipline_id` or `trade_id`, never free text or a `trade_code` |
| `calendar` | scope (tenant, project), `kind`, working days, working hours, exceptions, holiday pack ref | Section 6.6. `kind` is `project`, `schedule`, `banking` or `booking` (integration map G-43). Other specs hold a `calendar_ref` and never their own calendar tables |
| `workflow_template` | name, `template_key`, scope, applies-to record type, steps, `calendar_ref`, `template_version` | Section 5.1. `template_key` is `<spec>.<record_type>` |
| `workflow_instance` | `template_key`, `template_version`, record, current step, status, cycle number | All approvals in specs 02 to 07 run on this entity (glossary C-21). Domain tables store the outcome written by the engine (review code, certified amount) and a `workflow_instance_id`, with no parallel approval tables |
| `workflow_step` | instance, step index, mode (serial or parallel group), assignee rule, due at, status | |
| `document`, `document_version`, `blob` | See ADR-0007 | Content-addressed blobs |
| `attachment_link` | record type, record id, document version, role | Polymorphic |
| `record_link` | from type and id, to type and id, link type | Bidirectional (principle 2) |
| `location_ref` | record, `lbs_node_id`, optional `drawing_pin_id` | Principle 3. `drawing_pin_id` is a foreign key to spec 02 `drawing_pin`, which spec 02 owns (glossary C-3). `location_id` on any record always points to an `lbs_node`. A meeting venue, a geo point and an address are separate fields (glossary C-30) |
| `my_work_item` | recipient, `record_ref`, assignee, organisation, `due_at`, `location_id`, `ball_in_court_since`, state | The My Work read model (section 5.2). Built from `work_item.upserted` and `work_item.closed` events. A module that does not publish them cannot appear |
| `notification`, `notification_pref` | recipient, channel, template, status, quiet hours | The platform message only. The statutory incident notice in spec 04 is `incident_authority_notice` (glossary C-27) |
| `form_template`, `form_submission` | fields JSON schema, logic, `template_version`, answers | U-07 |
| `signature_event` | user, record, version hash, method, time, IP, device, geo | U-14 |
| `audit_event` | actor, action, record, before and after hash, time, device, app version (never an IP address, ADR-0018 O6) | Append-only. Holds identifiers and hashes only, never personal-data values (R-37) |
| `access_log` | request id, tenant (if resolved), actor kind, token or link reference, outcome, reason code, server time, truncated IP, user-agent class | Append-only, partitioned by day, tenant-configurable retention. High-volume reads such as QR scans and external-link access go here, so they do not flood `audit_event` (ADR-0010 D5) |
| `qr_token` | token hash (unique), class (`general` or `gate_card`), key id, tenant, target kind, target id, state, issued by and at, revoked by and at | R-24. Only the SHA-256 hash is stored. The token itself is never stored |
| `device_credential` | `device_id` (reference to the spec 06 registry), tenant, project, location, kind, credential class (`managed` or `vendor_hmac`), public key (managed) or KMS-envelope-encrypted HMAC secret (vendor), state, rotation times, attestation record | R2. Spec 01 owns the credential and the ingest API. Spec 06 owns the registry row (section 10, ADR-0010 D1) |
| `api_key`, `webhook_subscription` | scope, rate limit, events, secret hash | U-13 |
| `import_job` | source, mapping, row results | U-12 |
| `rule_pack` | jurisdiction, `rule_pack_version`, effective range, status | A versioned set of rule entries (glossary C-26). Calculated records store the `rule_pack_version` they used, and `rule_version` in other specs is `rule_pack_version` |
| `rule_entry` | rule pack, key, value, effective range, source URL, verified date | ADR-0006. Child of `rule_pack` |

### 4.3 Hierarchy and numbering

Hierarchy:

```text
tenant
  group (optional, consolidated view)
    emirate profile (jurisdiction rule set)
      project
        plot > zone > building > floor > unit
```

- A project belongs to exactly one emirate profile. A building can override the profile where a free-zone authority applies (for example DDA or Trakhees). Override is stored as `jurisdiction_override`.
- **WBS versus LBS.** The **LBS** answers *where*: plot, zone, building, floor, unit. It is a tree of physical places. The **WBS** answers *what*: scope packages, trades and cost codes. It is a tree of work. They are independent and cross-linked: a progress or cost record carries both a WBS node and an LBS node, for example "blockwork (WBS 3.2.1) on level 7, Tower B (LBS)". Neither tree is derived from the other.
- **Numbering:** `<TYPE>-<SCOPE>-<SEQ>`. The scope token is the project code by default (`RFI-DXB123-0042`). A record that belongs to a wider or narrower scope uses that scope in its place: a tenant, an organisation, a contract or a legal entity (glossary C-23). Every ID format states its scope. A bare `<TYPE>-<seq>` is allowed only for system tables. The type codes are owned by each spec and are unique across specs (`RFI`, `SUB` for a submittal, `NCR`, `WIR`, `DSR`, `MOM`, `SCT` for a subcontract, `TMT` for a transmittal, `FAS` for a facility asset, and so on). `TRN` is reserved for the tax registration number. Sequences are per scope and type, gap-free per transaction, never reused. A rejected draft keeps its number. Tenants can configure a prefix and padding, not reset a sequence.
- **Codes.** A WBS or location code uses only the characters `A-Z`, `a-z`, `0-9`, `.` and `-`, with 1 to 32 characters. It is normalised to uppercase on input, so uniqueness is per parent on the normalised code. The maximum depth of either tree is 32 (R-47).
- **WBS nesting.** A project has exactly one WBS root, of type `project`. A `package` goes under the project or another package. An `activity` goes under a package or another activity (R-48).
- **Location nesting.** The roots are plot, zone or building, and a project may have several roots. A zone goes under a plot or a zone. A building goes under a plot or a zone. A floor goes under a building or a zone. A unit goes under a floor or a zone (R-49).

  | Level | Allowed parent |
  | --- | --- |
  | `plot` | none (root) |
  | `zone` | none (root), `plot`, `zone` |
  | `building` | none (root), `plot`, `zone` |
  | `floor` | `building`, `zone` |
  | `unit` | `floor`, `zone` |

- **Archive.** Only a leaf can be archived, as a soft delete. A node that has children is refused with the code `HAS_CHILDREN` (R-50).
- **Table names.** The code's tables are `wbs_nodes` and `location_nodes`. This spec keeps the term `lbs_node` and "LBS", because specs 03 and 07, the glossary and the integration map use it. Renaming it to `location_node` in those documents is a follow-up.
- **Identifiers** of external references (authority permit numbers) are stored as separate fields, never as the primary key.

### 4.4 Which entities take attachments, links, location and audit

| Entity | Attach | Link | Location | Audit |
| --- | --- | --- | --- | --- |
| project, participant, organisation | yes | yes | n/a (project has emirate and site geo) | yes |
| workflow instance and steps | yes (on step comments) | yes | inherits from record | yes |
| document, drawing, submittal, RFI, correspondence, NOC | yes | yes | yes | yes |
| DSR, progress report, meeting, meeting action | yes | yes | yes | yes |
| ITP, WIR, MIR, NCR, snag | yes | yes | yes | yes |
| HSE observation, PTW, incident, TBT | yes | yes | yes | yes |
| form submission | yes | yes | yes | yes |
| worker (personnel record) | yes (S3 files) | yes | yes (assigned site) | yes (views of S3 logged) |
| user, role, calendar, rule entry | no | no | no | yes |
| notification | no | yes (to record) | no | delivery status only |

### 4.5 Multi-tenant ownership

- Every row carries `tenant_id` of the **host** tenant. A guest participant's data entered in a project (for example a subcontractor's WIR) is owned by the host tenant row-wise, with `owner_org_id` set to the subcontractor so A2 scoping works.
- **Directory rows are tenant-scoped (ADR-0005 Amendment 1 (pending)).** `organisation`, `user`, `membership`, `participant` and `project_member` rows each carry the host `tenant_id`, so row-level security applies to them like every other table. There are no global directory tables and no cross-tenant database reads. The only global item is the identity in the identity provider, which `user.identity_id` points to. A person who works on projects of several host tenants has one identity and one `user` row per tenant. An external organisation invited to a project gets an `organisation` row in the host tenant, and its people get `user` rows there. A user cannot enumerate organisations they are not connected to.
- **Optional registry key.** `organisation.registry_key` (trade licence number plus emirate) is used only for duplicate detection and display inside one tenant. It is not unique across tenants. No query, index or job compares it across tenants, so it never lets one tenant see, match or copy another tenant's row.
- If a project is later moved to another host tenant (for example when a developer takes over a contractor's project), a migration copies the project under the new tenant. This is an administrative operation, not self-service (see §13).

### 4.6 Contract-scoped visibility (table class `CON`) and site status (WSH)

Two rules decide who sees what (L-039). **Commercial values follow the contract. Site status follows the project.**

**Commercial values (CON).** Every commercial record carries `contract_id`: spec 05 contracts, payment applications, IPCs, variations, EoT claims, back-charges and final accounts, and spec 07 invoices, payments and retention on those contracts (R-59). Prices, rates, contract sums, certified amounts, priced variations between the main contractor and a domestic subcontractor, supplier or manpower agency, and anything from which the main contractor's margin can be derived, are visible **only to that contract's parties and its contract roles**. The consultants, the PMC, the cost consultant and the client never see them (R-61). In R1 a contract's value is read by its two contracting parties only, not by the holders of other contract roles (spec 05 section 3.3). One exception is narrower still: a contractor's payment claim amounts, and every record derived from them, are read by the raising contractor only, not by the other contract party (L-062). The rule covers **derived data**: dashboard totals, cost reports, earned-value and S-curve widgets, exports, search snippets, notifications and audit views all respect CON (R-65).

- A contract has exactly two contracting participants (`employer`, `contractor`) and zero or more roles (`engineer` or certifier, `pmc`, `pqs`, `administrator`) in `contract_party`. A `pmc` or `pqs` role has a delegation record (`delegation_ref`, `approval_limit_minor`) in the CON table `contract_party_authority`, not in `contract_party`.
- A user sees a contract-scoped record only if their **active participant** has a `contract_party` row on that contract **and** the user holds the permission (R-60). Admin roles get no bypass.
- **Nominated subcontractors (L-055 m).** The client side and the consultants see no NSC price, payment, retention or term. There is no project setting. The NSC has no login (L-061).
- **Where the data lives.** Contract records belong to the project's host tenant. Each organisation's own books (payroll, accounting, tax; specs 06 and 07) stay in that organisation's own tenant, or as PRV rows owned by its organisation, and are never joined to contract records by the database.
- **Errors.** A hidden path id returns `404 NOT_FOUND`, a hidden body reference returns `422 REFERENCE_INVALID`, and a forbidden action on a visible record returns `403 FORBIDDEN`. There is no `POLICY_DENIED` (ADR-0005 Amendment 2).

**Site status (WSH).** Subcontractor programme status, delays and slippage, delay notices, look-ahead progress, daily reports, manpower on site, NCRs, WIRs, HSE events and snags stay visible up the chain to the main contractor, the consultants (lead, supervision, PMC) and the client, under their normal permissions and A2 scope (R-66). **A delay raised by or attributed to a subcontractor must reach the consultant and the client.** The record is `delay_event` (spec 03). Its notification is the `delay_event` notice to the project's consultants and client. The widget is "Delays by package or subcontractor" (W33 in `docs/product/PARTIES.md`).

**Records that mix time and money are split (R-67).** The time and impact part is WSH. The cost part is a CON row. Two rows are written in one transaction, linked by id, and the WSH row never carries an amount, a rate or a margin-derivable field. The pattern is defined once in ADR-0005 Amendment 4. Record types that need it: spec 03 `delay_event`, spec 05 EoT claims, variations and back-charges, **spec 04 NCRs** (the NCR is WSH, its `backcharge_link.estimated_cost_minor` and back-charge amount are CON, which closes the leak through `ncr:view_cost`), spec 06 labour costs (the man-hours are WSH, the wages and rates are CON or PRV). Everything about site status that carries no money stays WSH. **A WSH row never carries the id of its CON cost row to a viewer who cannot see that row:** it shows `null` or a bare `has_cost` flag. **Progress weights** for W03 and the S-curve come from WSH baseline data (planned percentages), never from CON contract values. Other fields checked against the rule: the spec 02 `instruction` carries cost, time and scope effect **flags**, not amounts, so it stays WSH; `noc:view_fee` is a government fee paid to an authority, not a subcontract price, so it stays WSH under its permission (a fee the contractor re-charges is a CON row).

## 5. Workflows and states

### 5.1 Approval engine (U-03)

The engine is generic. A domain module declares that a record type uses a workflow template. The engine owns steps, assignees, clocks, delegation, escalation, history and notifications. The module owns what a state means.

Template concepts:

| Concept | Definition |
| --- | --- |
| Step | A unit of work for one or more assignees from one organisation |
| Serial chain | Steps run one after another |
| Parallel group | Several steps open at once. Join rule: `all`, `any`, or `n_of_m` |
| Assignee rule | A named user, a role in a participant (for example "consultant resident engineer"), or a rule such as "inspector for discipline = MEP" |
| Outcomes | `approved`, `approved_with_comments`, `revise_and_resubmit`, `rejected`, `for_information` |
| SLA | Due duration in business time, reminder offsets, escalation targets. Each template has a `calendar_ref` that names the calendar used for every clock in it. It defaults to the project calendar (section 6.6) |
| Ball in court | The organisation and user(s) whose open step currently blocks the record |
| Cycle | Resubmission count. Each resubmission opens a new cycle on the same record |

Rules of the engine:

- A template is versioned (`template_version`). A running instance is pinned to the template version it started on. Each template has a `template_key` of the form `<spec>.<record_type>`, and a domain module registers its record types against those keys. The engine publishes `workflow.closed` and `workflow.sla_breached` (event names and webhook aliases are in section 10). Domain tables keep only the outcome and a `workflow_instance_id`.
- Steps may cross organisations (contractor, then consultant, then developer). Each step's assignee must be a project member with the required permission and ABAC scope.
- A step can only be acted on by its assignee, a delegate, or a user with `approval_step:reassign` (A6).
- **Delegation:** a user delegates for a date range to another eligible user. The delegate sees the step, acts, and the audit shows "acted for". Delegation cannot give permissions the delegate lacks. Out-of-office auto-delegation uses the same mechanism.
- **Escalation:** at `due - reminder offsets` the assignee is reminded. At breach the engine notifies the next escalation target (for example consultant lead, then developer project director) and marks the record overdue. Escalation never auto-approves.
- **Resubmission:** a `revise_and_resubmit` or `rejected` outcome returns the record to the submitter's organisation with the reviewer comments. In both cases the author may resubmit, which opens cycle n+1, keeps all history and starts new clocks. `Rejected` is therefore not terminal: it ends only when the author withdraws the record. A maximum cycle count warning is configurable.
- **For information:** a step whose outcome is `for_information` records that the assignee has received and read the record. It carries no decision, does not block, and the chain moves to the next step. If it is the final step, the record ends in `Noted` (an informational close, with no approval implied).
- **Recall:** the author may recall a record from `InReview` to `Withdrawn` only while no step has recorded a decision (including `for_information`). After the first decision the author can only wait for the outcome or ask the assignee to return it (R-35).
- **Clock pause:** the clock pauses when the ball is with the submitter (for example clarification requested) and resumes on return, if the template says so.
- **Concurrency:** two assignees acting at once on a parallel group is safe: each write is an idempotent step outcome guarded by `row_version` (R-5).

```mermaid
stateDiagram-v2
    [*] --> Draft: create (author)
    Draft --> InReview: submit (author, S) / start step 1, clock starts
    InReview --> InReview: step approved, next step opens (assignee)
    InReview --> Approved: final step approved (assignee A)
    InReview --> ApprovedWithComments: final step approved with comments (assignee A)
    InReview --> Returned: revise and resubmit (assignee R)
    InReview --> Rejected: rejected (assignee A)
    InReview --> Noted: final step for information (assignee) / informational close
    InReview --> Withdrawn: recall (author, only while no step has a decision)
    InReview --> InReview: delegate or reassign (assignee, step admin)
    InReview --> InReview: step noted for information, next step opens (assignee)
    InReview --> Overdue: SLA breach (system) / notify escalation target
    Overdue --> InReview: step acted on or reassigned
    Returned --> InReview: resubmit (author) / cycle + 1, new clocks
    Returned --> Withdrawn: withdraw (author)
    Draft --> Withdrawn: withdraw (author)
    Approved --> [*]
    ApprovedWithComments --> [*]
    Rejected --> InReview: resubmit (author) / cycle + 1, new clocks
    Rejected --> Withdrawn: withdraw (author)
    Noted --> [*]
    Withdrawn --> [*]
```

| Transition | Role allowed | Clock | Notification | Audit entry |
| --- | --- | --- | --- | --- |
| Draft to InReview | Author with `<record>:submit` | Starts step 1 SLA | Assignees (in-app, email), submitter confirmation | `workflow.submitted`: record, template version, cycle |
| Step approved | Assignee or delegate | Stops step, starts next | Next assignees. Submitter FYI | `workflow.step_approved`: step, actor, acting-for, signature id |
| Revise and resubmit | Assignee | Pauses (if configured) | Submitter | `workflow.returned`: comments, cycle |
| Resubmit (from Returned or Rejected) | Submitter | New cycle clocks | Assignees | `workflow.resubmitted`: cycle n, previous outcome |
| For information | Assignee | Stops step, starts next | Next assignees, submitter FYI | `workflow.noted`: step, actor |
| Recall | Author | Stops all clocks | Open assignees | `workflow.recalled`: record, open steps cancelled |
| SLA breach | System | Marks overdue | Escalation target, assignee, ball-in-court owner | `workflow.sla_breached`: step, overdue by |
| Delegate or reassign | Assignee or `approval_step:reassign` | Clock continues | New assignee, previous assignee | `workflow.reassigned`: from, to, reason |
| Final outcome | Final assignee | Stops | All participants on the record | `workflow.closed`: outcome, duration, cycles |

**Ball-in-court view:** a read model listing every open step by organisation and user with age and SLA remaining. Developers and consultants use it to see where delay sits (principle 5).

### 5.2 My Work inbox (U-04)

- A per-user queue assembled from open workflow steps, assigned actions (RFI responses, NCR actions, snags, meeting actions), mentions and expiries.
- **Work item sources (integration map G-12).** Spec 01 publishes a work item for every open approval step the engine assigns (template key `<spec>.<record_type>`, section 5.1) and for each notice that needs action (for example an expiring licence). Every other spec publishes work items for its own assigned tasks and names its template keys in its section 5.
- Columns: record ref, title, project, type, ball-in-court since, due, overdue flag, location. Filters: project, type, due, overdue, "delegated to me".
- Sorting default: overdue first, then due soonest. Bulk actions only where safe (acknowledge, delegate).
- It reads from domain modules through the events `work_item.upserted` and `work_item.closed` (section 10), which build the `my_work_item` read model. A module that does not publish work items cannot appear in My Work.
- Counts are served from a materialised read model refreshed within 5 seconds of a change.

### 5.3 Notifications (U-09)

| Channel | Release | Notes |
| --- | --- | --- |
| In-app | R1 | Bell, grouped by record |
| Email | R1 | Bilingual templates, per-language by recipient locale |
| Push (mobile) | R2 | With the native apps |
| WhatsApp Business | R2 | Template messages only, opt-in per user, no confidential attachments in the message |

- **Preferences:** per user, per event class and per channel. Mandatory classes (assignments, overdue, safety alerts) cannot be fully turned off.
- **Digest:** optional daily digest at a chosen local time. **Quiet hours** (product default (configurable): 20:00 to 06:00 local, per user) defer non-urgent messages. Safety-critical alerts (incident, permit breach) bypass quiet hours.
- **Delivery:** at-least-once with idempotency key per (recipient, event, channel). Failed email retries with backoff, then marks the notification failed and logs the cause.
- **Deduplication:** multiple events on one record within a 5-minute window can be grouped.

### 5.4 Document upload pipeline (ADR-0007)

```mermaid
stateDiagram-v2
    [*] --> Requested: client requests upload URL
    Requested --> Uploaded: client uploads, API confirms (uploader)
    Uploaded --> Scanning: enqueue scan (system)
    Scanning --> Quarantined: malware found (system) / alert admin
    Scanning --> Processing: clean (system)
    Processing --> Ready: metadata, preview, OCR done (system)
    Processing --> ProcessingFailed: retries exhausted (system) / alert, file stays downloadable by uploader only
    ProcessingFailed --> Processing: manual retry (admin)
    Ready --> SoftDeleted: delete (permission document:delete)
    SoftDeleted --> Ready: restore within grace (admin)
    SoftDeleted --> Purged: retention elapsed and no legal hold (system)
    Ready --> OnHold: legal hold applied (document:legalhold)
    OnHold --> Ready: hold released (document:legalhold)
    Quarantined --> [*]
    Purged --> [*]
```

Each transition writes an audit event. A file is unusable (no preview, no download except by the platform) until it leaves `Scanning` cleanly.

### 5.5 Project and participant lifecycle

```mermaid
stateDiagram-v2
    [*] --> Setup: create project (tenant admin)
    Setup --> Active: activate (project admin) / roles installed, calendars set
    Active --> OnHold: suspend (project admin)
    OnHold --> Active: resume (project admin)
    Active --> Closed: close (project admin) / read-only, retention clock starts
    Closed --> Archived: archive (tenant admin)
    Archived --> [*]
```

| Participant state | Transition | Who | Effect |
| --- | --- | --- | --- |
| Nominated | nominate (`participant:invite`) | The client's participant (nominated subcontractors only) | Records `nominated_by_participant_id`. The organisation has no access yet and is not invited. It is visible to the client, the main contractor and the roles that need it |
| Invited | invite (PM, `participant:invite`) | Host project admin | Email link, expires in 14 days (product default (configurable)). Reads no shared record until it accepts |
| Active | accept (invited organisation admin) | Invitee | Organisation admin assigns its own users within the allowed role set |
| Suspended | suspend | Host project admin | No new actions. It still reads what was shared with it. Open steps are listed for reassignment |
| Removed | remove | Host project admin | The project keeps its history; the removed organisation reads none of it. Open steps must be reassigned first |
| Ended | end appointment | The `appointed_by` participant or the host project admin | Normal end of an appointment (completion, termination, replacement, withdrawal) with a reason. The participant becomes read-only. Its records and history stay. Its open workflow steps must be reassigned first. It cannot be reused: a new appointment is a new row |

**Appointment lifecycle.** A participant is created by an appointment: the appointer is `appointed_by_participant_id` (a participant of the same project, acyclic). **Nominated subcontractor:** (1) the client's participant nominates the organisation (state Nominated), (2) the main contractor's participant contracts it, which sets `contracted_by_participant_id`, creates the subcontract with its `contract_party` rows and moves it to Invited, (3) it accepts and becomes Active. A nomination that is never contracted ends with the reason `not_contracted`. **Domestic subcontractor, supplier and manpower agency:** invited by the contracting participant, which is both appointer and counterparty. **Record-only parties** (`access_mode = record_only`) go from creation straight to Active, with no invitation. **Ending an appointment** removes the participant's non-contracting contract roles (`engineer`, `pmc`, `pqs`, `administrator`) and revokes its sessions and device credentials in the same transaction. The contracting rows (`employer`, `contractor`) stay for history. Access ends through the participant status (Ended) and the revoked sessions. The history stays readable by the parties that could read it.

## 6. Business rules and validations

| ID | Rule | Test hint |
| --- | --- | --- |
| R-1 | Every API route declares a `resource:action` and passes through the policy service. A route without a declaration fails startup and CI | Lint and boot test |
| R-2 | RLS: a query without tenant context returns zero rows. Tenant A can never read tenant B rows | Integration test with two tenants |
| R-3 | A subcontractor sees only records where `owner_org` or `assigned_org` is its own, or records explicitly shared | Policy matrix test |
| R-4 | S2 to S4 fields are masked or omitted server-side for users without clearance, and each privileged view is logged | Contract test on response body |
| R-5 | Optimistic concurrency: an update with a stale `row_version` is rejected with `409` and code `STALE_VERSION` | API test |
| R-6 | A workflow step can only be completed by its assignee, delegate or a user with `approval_step:reassign`, and only while the record is in the matching state | Policy test |
| R-7 | Delegation cannot exceed the delegator's own permissions, and a delegate must be eligible for the step | Unit test |
| R-8 | Resubmission increments the cycle and never edits an earlier cycle's decisions or comments | Property test |
| R-9 | SLA clocks run on business time from the calendar named by the template's `calendar_ref`, which defaults to the project calendar. Time outside that calendar's working hours, weekends and holidays does not count. The calculation rules and golden vectors are in section 6.6 and AC-10 | Golden vectors per calendar |
| R-10 | Escalation never changes an outcome. Only a human acts on a step | Unit test |
| R-11 | Audit events are append-only. No role, including tenant admin, can update or delete them. Updates are impossible at database level (revoked privileges) | DB privilege test |
| R-12 | Each audit event stores actor, acting-for, action, record, time (UTC), device, app version, before and after hash. No IP address (ADR-0018 O6) | Schema test |
| R-13 | A document version is immutable. A new revision is a new version | Storage test |
| R-14 | Content type is detected by sniffing, not extension. Mismatch is rejected | Upload fuzz test |
| R-15 | A file is not downloadable until the malware scan passes | Pipeline test |
| R-16 | A record on legal hold and its attachments cannot be purged, whatever the retention policy | Retention test |
| R-17 | Attachments inherit parent permissions. Removing a user's access to the record removes access to its files | Policy test |
| R-18 | Record links are bidirectional. Deleting one side marks the other link `broken` and never silently removes it | Integration test |
| R-19 | A reference number is unique per project and type, never reused, including after delete or reject | DB constraint test |
| R-20 | A labourer cannot hold a login. A `worker` record never has a `user_id` | Constraint test |
| R-21 | Role assignments and ABAC changes are audited and take effect within 60 seconds of change, including cached sessions | Latency test |
| R-22 | A project is hosted by exactly one tenant. A participant is unique per project on `(organisation_id, party_type, specialism, authority_kind)`, so one organisation may hold several participants on a project (for example lead consultant and supervision consultant) but never the same appointment twice. Superseded in part by R-56 | DB constraint test |
| R-23 | A drawing pin is owned by spec 02 and anchors to a `drawing`, which is stable across revisions. On a new revision, pins carry forward at the same coordinates or are flagged `needs_review` if the target region changed. The platform stores only `location_ref.drawing_pin_id` | Integration test with spec 02 |
| R-24 | **Every QR scan needs sign-in.** A QR code encodes only an opaque token: 128 bits from a CSPRNG, then a truncated HMAC-SHA256 tag, a one-byte key id and a one-byte class marker (nothing in it names a tenant, project, drawing or worker). Only SHA-256 of the token is stored, with a unique index, and lookup is by hash. Gate cards use a separate token class and tag key, so a drawing token is never accepted at a kiosk and a gate card never resolves as a drawing. A signed-out scan shows a sign-in prompt only, for every target kind and for printed drawings too: no drawing number, no status, no target name. A signed-in scan shows the target only if the policy service allows it (role and project access), and an authenticated response is always a superset of the anonymous one. A revoked, expired, unknown or malformed token gets one uniform response: same status, same body, and a minimum response latency. The resolver uses its own narrow database role and rate limits in the resolver, and every response is `no-store`. Tokens are revoked with `qr_code:revoke` and reissued rather than edited. Unit QR codes for occupant defect reporting are out of scope (L-042): the platform ends at handover | Security test, resolver tenant-isolation test (AC-52, AC-53) |
| R-25 | A signature binds user, record, document hash, time and method. Editing the record after signature invalidates the signature and requires a new one | Unit test |
| R-26 | Notification delivery is idempotent per (recipient, event, channel). Mandatory classes cannot be fully disabled | Unit test |
| R-27 | Domain modules never hard-code statutory values. They call the rules module with jurisdiction and date | Static check |
| R-28 | Every computation that uses a rule stores the `rule_pack_version` it used | Schema test |
| R-29 | Bulk import never commits partially: a validation failure rolls the whole job back unless the user chooses "commit valid rows", which is audited | Import test |
| R-30 | API keys are shown once, stored hashed, scoped, rate-limited and revocable | Security test |
| R-31 | Webhook deliveries are signed (HMAC), retried with exponential backoff and jitter, and disabled after repeated failure with notice | Integration test |
| R-32 | All user-visible text exists in English and Arabic. A missing Arabic string fails CI for R1 screens | i18n test |
| R-33 | Worker-facing content is stored per language. Machine translation, when used, is labelled and needs human approval before publish | Workflow test |
| R-34 | Every `resource:action` string in a role template exists in the permission catalogue. A role template cannot be installed or saved otherwise | Contract test over all templates, plus `scripts/check_permission_catalogue.py` over every module spec |
| R-35 | The author can recall a record only while no step has recorded a decision. A recall cancels open steps and stops clocks | Workflow test |
| R-36 | Delegation follows at most 3 hops. If the delegate has an active delegation, the step goes to the delegate's delegate. A loop or a chain longer than 3 hops sends the step to the escalation target and is reported to the delegator | Unit test |
| R-37 | The audit log stores identifiers and hashes only, never personal-data values (names, ID numbers, contact details, free text). PDPL erasure pseudonymises the data subject in the business tables and leaves the audit chain unchanged, so erasure never edits the audit log. Counsel confirms this reading before go-live (section 7 rule 6, UNVERIFIED) | Schema test that no audit column can hold a personal value. Erasure test: erase a subject, then verify the audit chain |
| R-38 | A request for an object outside the caller's tenant, party or project returns `404` with code `NOT_FOUND` and the same body as a missing record, never `403`. `403` with `FORBIDDEN` is returned only when the object is visible to the caller but the action is not allowed. Both outcomes write an audit event | API test (AC-1 to AC-3) |
| R-39 | Device ingest (signature profile, managed tier). Every request is signed with HTTP Message Signatures (RFC 9421). The covered components are `@method`, `@target-uri` (or `@authority` plus `@path`) and `content-digest` (RFC 9530, sha-256). The parameters are `created` within 5 minutes of server time, `nonce`, `keyid`, `alg=ecdsa-p256-sha256` and a fixed application `tag`. A request missing a covered component is rejected. Nonces are kept for at least twice the `created` window | Ingest test (AC-49) |
| R-40 | ECDSA signatures use the raw 64-byte `r` and `s` form. The client converts the DER form that Android Keystore and Secure Enclave return, and the verifier rejects DER input | Unit test with a DER signature |
| R-41 | Each attendance event is also signed at capture time over device id, a per-device monotonic `seq`, worker handle, direction, `device_ts`, idempotency key and `assurance`. The server detects `seq` gaps and reuse per device and flags the batch `SEQ_GAP` | Ingest test with a gap and a reused `seq` |
| R-42 | Key attestation (Android Key Attestation or Apple App Attest) is required at enrolment for the managed tier. A device without a hardware-backed keystore uses the gateway tier. A new device is `pending` until a user holding `attendance_device:approve`, who is not the enroller, activates it. Tenants cannot disable this for turnstile, biometric, face or kiosk devices | Enrolment test |
| R-43 | Device revocation takes effect within 60 seconds. The verifier reads the device record on every request or caches it for at most 30 seconds. A revoked key may use only the quarantine-only path: its events are stored `unverified` with reason `LATE_FROM_REVOKED_DEVICE` and go to the review queue. Every other endpoint returns `DEVICE_REVOKED`. Nothing is silently dropped | Revocation test (AC-50, AC-51) |
| R-44 | The tenant for a device request comes from the device record, never from the request body, and the device may write only for its own project. A worker reference that is not deployed on that project is stored `unverified` with reason `WORKER_NOT_DEPLOYED` | Tenant-isolation test |
| R-45 | Vendor HMAC tier (restricted). A per-device HMAC-SHA256 secret is shown once and stored envelope-encrypted under a KMS key that is separate from the field-encryption key. The verifier holds the decrypted secret in memory for at most 5 minutes. The MAC covers device id, `seq`, timestamp and nonce, and events carry `assurance = vendor_asserted` | Security test |
| R-46 | API error rule. An id in the URL path that does not exist or is not visible to the caller returns `404` with code `NOT_FOUND`. An id in the request body (a reference to another record) that does not exist or is not visible returns `422` with code `REFERENCE_INVALID`. A missing id and a not-visible id give the same response, so the response never reveals which (R-38). Errors use RFC 9457 Problem Details | API test (AC-59) |
| R-47 | WBS and location codes use only `A-Z`, `a-z`, `0-9`, `.` and `-`, with 1 to 32 characters. They are normalised to uppercase on input, and uniqueness is per parent on the normalised code. The maximum depth of either tree is 32 | Unit and API test (AC-60) |
| R-48 | A project has exactly one WBS root, of type `project`. A `package` goes under `project` or `package`. An `activity` goes under `package` or `activity` | API test (AC-60) |
| R-49 | Location roots are `plot`, `zone` or `building`, and several roots are allowed. A `zone` goes under `plot` or `zone`. A `building` goes under `plot` or `zone`. A `floor` goes under `building` or `zone`. A `unit` goes under `floor` or `zone` | API test (AC-61) |
| R-50 | Only a leaf node can be archived, as a soft delete. A node with children is refused with code `HAS_CHILDREN` | API test (AC-62) |
| R-51 | Party ceiling. A default grant in a role template is inside the ceiling of every party the role lists (3.4.1), with the 3.3.1 baseline implicitly inside every ceiling. A role that is shared by parties that need different grants is split into one row per party | Contract test over all templates (AC-63) |
| R-52 | Maker-checker for a manual attendance event. The approver of a manual event (`attendance_event:approve`) must not be the user who recorded it. A self-approval is refused with the existing forbidden error (`403` `FORBIDDEN`), not a new code, and is audited | Policy test (AC-64) |
| R-53 | Maker-checker for a payment. The approver of a payment (`payment:approve`) must not be the user who created it. A self-approval is refused with the existing forbidden error (`403` `FORBIDDEN`) and is audited | Policy test (AC-65) |
| R-54 | Separation of duties. The policy service enforces and audits these maker-checker pairs, and each refusal is `403` `FORBIDDEN`: `taxinvoice:cancel` (the creator of the invoice cannot approve its cancellation, spec 07 3.3), `journal:approve` (the preparer cannot approve, spec 07 3.3), `trn:override` (needs a reason and a second approver, and the overrider is not the `vendorinvoice:capture` user, spec 07 R-17), `wir:inspect` (not the person who raised the WIR, spec 04 3.4), `ncr:close` (not the person who raised the CAPA, spec 04 3.4), `attendance_event:approve` (R-52), `payment:approve` (R-53) and `chat_message:export` (two-person: the user who requests a chat export is not the one who approves it, ADR-0020 D8) | Policy test for each pair (AC-66) |
| R-55 | Every party type belongs to exactly one party class, and `participant.party_class` is derived from `party_type` and never written. The default type of each class is `lead_consultant` (consultant), `main_contractor` (contractor), `domestic_subcontractor` (subcontractor) and the class id itself otherwise. Old ids `consultant`, `contractor` and `subcontractor` migrate to the default type | Constraint test and migration test |
| R-56 | One organisation may hold several participants on one project. A user acts as exactly one participant per request, chosen from the participants their memberships allow, and the server checks it. The dashboard, My Work and permissions follow the chosen participant | Cross-participant test |
| R-57 | A nominated subcontractor participant needs `nominated_by_participant_id` (a participant of class `developer`) and, once Active, `contracted_by_participant_id` (a participant of class `contractor`). Every other appointment needs `appointed_by_participant_id`, a participant of the same project, with no cycle | Constraint and lifecycle tests |
| R-58 | A party type may only narrow the ceiling of its class (section 3.7). A role template that lists a type grants nothing outside the ceiling of that type | Generator test |
| R-59 | Every commercial record carries `contract_id` (spec 05 contracts, payment applications, IPCs, variations, EoT claims, back-charges, final accounts, and spec 07 invoices, payments and retention on them). A contract has exactly two contracting `contract_party` rows (`employer`, `contractor`) and zero or more role rows. A deferred constraint trigger enforces the two | Constraint test |
| R-60 | A contract-scoped record is visible only to a participant with a `contract_party` row on its contract, and only if the user holds the permission. There is no administrator bypass. A payment claim's amounts and the records derived from them are read by the raising contractor only (L-062) | Cross-contract test (ADR-0005 Amendment 4) |
| R-61 | Upstream parties do not see downstream terms. The client never reads main contractor to domestic subcontractor prices. This includes nominated subcontractors, with no setting (L-055 m, section 4.6) | Cross-contract test |
| R-62 | A record-only participant (`authority`, `fm_operator`) has no `user` rows, no `project_member` rows and no sessions. Its records are entered by project team members, with a "received from" reference to the participant | Constraint test |
| R-63 | A dashboard widget needs every permission it declares. The landing dashboard is the party-type template minus every widget the user cannot use. Personalisation never adds a widget beyond the user's permissions | Widget permission test |
| R-64 | The project picker lists every project of the identity, each with the user's party type. It is built from `tenants_for_identity()` and the user's own participants in each tenant, and it never reads directory data across tenants | Picker test |
| R-65 | Aggregates respect contract scope. A widget, report, export, search snippet, notification or audit view computed over CON rows includes only the rows of contracts the viewer's participant is a party to. A consultant, PMC, cost consultant or client aggregate never includes subcontract, supplier or manpower-agency values. Earned-value cost and S-curve widgets use only the viewer's own contracts | Aggregate leak test (AC-73) |
| R-66 | Site status is project-wide. Delay events, delay notices, look-ahead progress, daily reports, manpower on site, NCRs, WIRs, HSE events and snags are WSH and reach the main contractor, the consultants, the PMC and the client under their normal permissions. A `delay_event` attributed to a subcontractor creates a notification to the project's consultants and client | Delay visibility test (AC-74) |
| R-67 | A record that holds both time and money is split into a WSH row (time and impact, no amounts) and a CON row (cost), written in one transaction and linked by id. Spec 03 `delay_event`, spec 05 EoT claims, variations and back-charges, and spec 06 labour costs use it | Split test (AC-75) |
| R-68 | Only a participant of class `developer` or `consultant` can host a project (L-043): the project owner, or a consultant including a PMC. The host tenant's organisation is such a participant. Every other party is a guest. This narrows the earlier statement that a host is usually the main contractor | Constraint test (AC-76) |
| R-69 | A `design_subconsultant` is appointed by the lead consultant or by the main contractor (FIDIC Yellow, design-and-build, EPC), recorded in `appointed_by_participant_id`. The designer's agreement is a `consultancy` contract with a parent, created by the appointer as the contractor party of the parent (ADR-0005 Amendment 4). Its ceiling is the same either way, and it sees a contract record only where its participant is on that contract (R-60). Being appointed by the contractor gives it no contractor commercial visibility | Appointer matrix test (AC-77) |
| R-70 | The main contract carries a contract-form attribute (`fidic_red`, `fidic_yellow`, `fidic_silver_epc`, `bespoke`), owned by spec 05. It decides who acts as the Engineer and to whom the designer answers. It is an attribute only in this release | Field test |
| R-71 | **Delegation by role assignment (threat T-03 of the tenant onboarding design).** A holder of `role:assign` may assign only roles whose permissions it holds itself and that fit the invitee's party ceiling, and never `tenant_admin` or `organisation_admin` unless it holds that role. The same holds for the roles an invitation offers. **The API enforces this, not `@pm/policy`**: the policy service decides whether the caller may call `role:assign`, and the onboarding module checks the delegated set before it writes a role assignment. A named requirement for the onboarding code slice | Delegation tests (AC-78) |

### 6.6 Business calendars and working days

- A **calendar** defines working days, working hours, breaks and exceptions. There is a tenant default and a project calendar that overrides it. Each calendar references a **holiday pack** from the rules module.
- **Calendar kinds (integration map G-43).** Every calendar has a `kind`: `project`, `schedule` (calendars imported with a planning file, spec 03), `banking` (bank holidays, spec 07) or `booking` (logistics slots, spec 06). Spec 01 owns the calendar table and the service. Other specs hold a `calendar_ref` and never keep their own calendar tables.
- The calendar service answers: `isWorkingDay`, `addBusinessTime(start, duration)`, `businessTimeBetween(a, b)`. It is the only code that calculates SLA due dates.
- **Company calendars are configurable.** Defaults come from the emirate profile, and a company may define its own week. This matters because the UAE federal government week and private-sector weeks differ (section 7, rule 1).
- Hijri-aware holidays: the holiday pack stores each holiday as a rule (fixed Gregorian date or Hijri date) plus the actual announced Gregorian dates once published. Moon-sighting dates vary, so announced dates are data entered by a platform admin as soon as the authority announces them, and calendars update without a release.
- Site calendars may differ from office calendars (for example a 6-day site week). **Which calendar an SLA uses is decided by the approval template, not by the assignee:** every template has a `calendar_ref`, which defaults to the project calendar. A template may name another calendar (for example a consultant office calendar), and then all clocks in that template use it.
- **Business-time calculation** (`addBusinessTime(start, n working days)`):
  1. If `start` is outside working hours or on a non-working day, the clock starts at the next opening time.
  2. Count `n` working days forward, skipping weekends and holidays, keeping the same time of day.
  3. If that time is after the day's closing time (for example a short Friday), the due time is that day's closing time.
- **Pause and resume:** when a clock pauses, the remaining business time is stored. On resume, the due time is recalculated from the resume moment with the stored remainder, using steps 1 to 3.

### 6.9 Rules-module interface (ADR-0006)

The `rules` module exposes this contract. Business modules depend only on it.

```text
rules.get(key, { jurisdiction, at, projectId? }) -> { value, rulePackVersion, source }
rules.list(prefix, { jurisdiction, at }) -> RuleEntry[]
rules.listVersions(key, jurisdiction) -> RuleVersion[]
```

| Requirement | Detail |
| --- | --- |
| Entry shape | A `rule_pack` (jurisdiction, `rule_pack_version`, effective range) holds `rule_entry` children: `key`, `jurisdiction` (`federal`, `dubai`, `abu_dhabi`, `sharjah`, `dda`, `trakhees`, and so on), `value` (typed JSON), `effective_from`, `effective_to`, `source_url`, `verified_on`, `verified_by` |
| Resolution | Most specific jurisdiction wins (free zone over emirate over federal), then the entry effective at `at` |
| Contract versus statutory | Tenants may override entries flagged `contractual_default` per project. `statutory` entries cannot be overridden |
| Change process | A pack change is a reviewed data migration with a source URL. It is never a silent edit |
| Reproducibility | A caller that computes something stores `rule_pack_version` with the result (R-28). Publishing a reviewed pack raises `rule_pack.published` (section 10), and each consumer then invalidates its cache. Calculations already stored keep the pack version they used |
| Missing rule | `rules.get` raises `RULE_NOT_FOUND`. There is no default value |
| Platform-owned keys in R1 | `calendar.weekend_days`, `calendar.public_holidays`, `calendar.working_hours.default`, `retention.defaults`, `locale.*`, `organisation.licence_alert_days` (section 6.10) |

### 6.10 Organisation licence expiry alerts (integration map G-14)

The `organisation` record holds the trade licence number and expiry date. Specs 05, 06 and 07 check them, so the platform raises one event instead of each spec polling.

| Item | Rule |
| --- | --- |
| Alert offsets | Rule-pack key `organisation.licence_alert_days`, a list of days before expiry. Product default (configurable): `[30]`, the offset used in the integration map example. It is not a legal value |
| Evaluation | A daily job checks every organisation against its licence expiry date in the tenant's default calendar |
| Event | `organisation.licence_status_changed` with `organisation_id`, `licence_no`, `status` (`valid`, `expiring`, `expired`) and `expiry_date`. It is raised when an alert offset is crossed and when the expiry date is reached. Release R2 (the first consumers are in specs 05 and 06) |
| Consumers | Spec 05 `contracts` (subcontract award and certification check, 05 R-21), spec 06 `supply-chain` (vendor moves to Suspended), spec 07 (payee check, 07 R-30) |
| Notification | The organisation admin and the project managers of projects the organisation is on receive an in-app and email notice at each status change (section 5.3) |
| Renewal | Editing the expiry date to a future date returns the status to `valid` and raises the event again. The edit is audited |

## 7. UAE regulatory rules

All rules below are candidates for rule packs (ADR-0006). Rules 1 to 4 were verified on **2026-12-07** by reading the official u.ae pages. The other rows rest on search summaries only, which are not a substitute for the official text. Rows marked UNVERIFIED need confirmation from the primary text or an adviser before go-live.

| # | Jurisdiction | Rule | Parameter values | Official source URL | Verified | Rule pack? |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Federal government entities | Working week for federal government employees | Monday to Thursday 07:30 to 15:30, Friday 07:30 to 12:00 (four-and-a-half-day week). Weekend Saturday and Sunday. Announced December 2021, effective 1 January 2022. The page says Abu Dhabi, Dubai, Ajman, Umm Al Quwain, Ras Al Khaimah and Fujairah governments adopted a similar system | <https://u.ae/en/information-and-services/jobs/Sector-of-employment/working-in-uae-government-sector/working-hours-in-the-public-sector> | 2026-12-07 (official page fetched and read) | Yes: `calendar.weekend_days`, `calendar.working_hours.default`. It binds government entities only. Private companies set their own week, so company calendars stay configurable |
| 2 | Sharjah (emirate government) | Sharjah government employees work four days, Monday to Thursday, 07:30 to 15:30. Official weekend Friday, Saturday and Sunday | Mon to Thu 07:30 to 15:30 | Same page as rule 1 | 2026-12-07 (official page fetched and read) | Yes (Sharjah pack) |
| 3 | Federal | Public holidays for government and private sectors: New Year (1 January, 1 day); Eid Al-Fitr from 29 Ramadan to 3 Shawwal (4 days); Arafat Day and Eid Al-Adha 9 to 12 Dhu Al-Hijjah (4 days); Hijri New Year (1 Muharram); Prophet's Birthday (12 Rabi' Al-Awwal); National Day (2 and 3 December). If Ramadan completes 30 days, day 30 is an extra holiday added to Eid Al-Fitr. Islamic dates depend on moon sighting. Article 3 of Cabinet Resolution No. 27 of 2024: a holiday cannot be moved if it falls on another holiday or a weekend | As listed | <https://u.ae/information-and-services/public-holidays-and-religious-affairs/public-holidays> (the page fetched was the Arabic version, last updated 2 July 2026) | 2026-12-07 (official page fetched and read). The effective date of the Resolution (reported as 1 January 2025) and the Cabinet's power to move non-Eid holidays to the start or end of a week came from search snippets only: **UNVERIFIED** (the legislation page returned 403) | Yes: `calendar.public_holidays` |
| 4 | Federal | Gregorian dates of Eid and Hijri New Year depend on moon sighting and are announced by the authority | Data entry, not code | Same as 3 | 2026-12-07 (page states dates vary with sighting) | Yes: announced dates entered as data |
| 5 | Federal | Electronic signatures and records: Federal Decree-Law No. 46 of 2021 on Electronic Transactions and Trust Services. An electronic signature or document may not be denied evidential value only because it is electronic. Distinguishes electronic, advanced and qualified signatures. Executive rules: Cabinet Decision No. 28 of 2023. Regulator: TDRA | R1 basic signature is an evidential record, not a qualified signature. R4 adds UAE PASS for a stronger level | <https://u.ae/en/about-the-uae/digital-uae/regulatory-framework/electronic-transactions-and-trust-services-law> and <https://government.ae/-/media/Documents-2024/FEDERAL-DECREELAW-NO-46-OF-2021--English-(2).pdf> | 2026-12-07 (summaries only; articles on the legal effect of each signature level were not read in full) | Partly: `signature.levels` supported. Legal wording is UNVERIFIED |
| 6 | Federal | Personal data protection: Federal Decree-Law No. 45 of 2021 (PDPL). Controllers must notify the UAE Data Office and affected people of certain breaches. Cross-border transfer is restricted (Articles 22 and 23) | Breach-notification deadline and transfer mechanics: UNVERIFIED. Executive regulations status: UNVERIFIED | <https://uaelegislation.gov.ae/en/legislations/1972/download> | 2026-12-07 (law exists and is in force from 2 January 2022 per search results) | No (design basis for ADR-0005). Retention and transfer settings are tenant configuration |
| 7 | Federal | Record retention periods for tax and accounting records (VAT, corporate tax) | UNVERIFIED | Not retrieved | UNVERIFIED | Yes: `retention.defaults`. Owned by spec 07 |
| 8 | Federal | Electronic evidence and retention of construction contract records for dispute purposes (limitation periods) | UNVERIFIED | Not retrieved | UNVERIFIED | Yes: `retention.defaults` |
| 9 | Federal | UAE PASS as a national digital identity usable for signature | Integration in R4 | <https://u.ae/en/about-the-uae/digital-uae/digital-uae-initiatives/uae-pass> (not fetched) | UNVERIFIED | No |
| 10 | Federal (security baseline) | OWASP ASVS 5.0.0 (released May 2025) is the baseline application-security standard we verify against. Not a UAE law. **Decided by the leader (recorded here):** Level 2 for the whole platform, plus the Level 3 requirements for authentication, access control and tenant isolation, session management, audit logging, and approval and signature integrity | Level 2 platform-wide, Level 3 for the areas named | <https://owasp.org/ASVS/> (released at Global AppSec EU, May 2025) | 2026-12-07 | No |

Notes:

- Retention (rules 7 and 8): until verified, the platform default is 10 years after project closure with tenant override (see the non-functional requirements table in section 13). This is a **product default**, not a statement of law.
- Emirate-specific rules for authorities and NOCs are in spec 02. Midday outdoor-work restrictions are in spec 04. Both use the calendar and rules interface defined here.

## 8. Screens and user journeys

### 8.1 Onboarding a tenant and project (main contractor PM)

1. Sign up, verify email, set MFA.
2. Create tenant profile (company name in English and Arabic, trade licence, emirate).
3. Create project: name, code, emirate profile, dates, calendar. Choose the role template set.
4. Build LBS (import from Excel or create plots, buildings, floors, units).
5. Invite participants: developer and consultant (each by organisation admin email). Record subcontractors without an invitation (L-061).
6. Each invited organisation admin accepts, adds their users and selects roles within the allowed set.
7. Create workflow templates from presets (submittal, RFI, WIR).

Screens: sign-up, tenant settings, project wizard, LBS editor, participants and invitations, role assignment, workflow template editor.

### 8.2 Consultant resident engineer: daily review

1. Open My Work. Items are sorted overdue first.
2. Open an item, view attachments, drawings with pins, links and history.
3. Approve, approve with comments, or return with comments. The action may need a signature.
4. The next assignee and the submitter are notified. The step shows in the audit trail.

Screens: My Work, record detail with side panel (attachments, links, history), review dialog, signature pad.

### 8.3 Developer project director: monitoring

1. Open the portfolio dashboard (across projects). Filter by project and date.
2. Drill into ball-in-court, overdue approvals and progress.
3. Open a record, comment, or approve a developer-side step.
4. Receive a scheduled weekly PDF by email.

### 8.4 Subcontractor foreman on a phone

1. Open the web app on a phone (R1) or native app (R2). Sign in.
2. Scan a room QR code to open the room's records.
3. Capture a photo, add a voice note, pin on the drawing, create a snag or WIR draft.
4. Submit. The WIR goes to the contractor's QA/QC step, then the consultant.

Field needs: large touch targets for gloves, high-contrast mode for sunlight, camera and QR in-browser in R1, one-hand use, low-bandwidth mode with compressed uploads.

### 8.5 Search (U-02)

- A global search box on every screen. Searches titles, reference numbers, record text, comments, and document text including OCR in Arabic and English.
- Filters: project, record type, location (LBS subtree), date range, party, status, discipline.
- Arabic search normalises diacritics, alef and yeh variants, and tatweel, and matches Arabic and English together.
- Results are filtered by the caller's permissions before they are returned (no count leaks). Snippets highlight matches. Open result jumps to record or the page of a document.
- Recent and saved searches.

### 8.6 Documents and attachments (ADR-0007, U-01)

| Item | Requirement |
| --- | --- |
| Upload | Drag and drop, camera, bulk (up to 100 files per batch), resumable for large files |
| Types allowed (R1) | PDF, DOCX, XLSX, PPTX, CSV, TXT, JPG, PNG, HEIC, TIFF, GIF, MP4, MOV, M4A, MP3, WAV, DWG, DXF, IFC, RVT (stored and linked, viewed via conversion later), ZIP (scanned, not expanded for preview). Executables and scripts are rejected |
| Size limits (defaults, tenant configurable up to the platform ceiling) | Photo 25 MB. Document 100 MB. Video 1 GB. CAD and BIM 2 GB. Platform ceiling about 2 GB per file, the scanner's limit (RULINGS §15). Per-tenant storage quota by plan |
| Previews | Thumbnails for images and video poster. PDF page raster. Office documents converted to PDF. DWG and DXF converted to PDF or SVG. IFC and RVT viewing is R2 (spec 02) |
| OCR | Arabic and English for scanned PDFs and images. Language auto-detected per page. Text layer indexed for search. Confidence score stored |
| Photos | EXIF location and time kept. Server receipt timestamp added. Optional tamper-evident watermark (U-18) |
| Voice notes | Stored as audio. Transcription is an R5 AI feature, but the audio and language tag are kept now |
| Versioning | New upload on the same document creates a version. Version history viewable. Controlled revision codes belong to spec 02 |
| Retention | Tenant policy by record type, default 10 years after project close (see section 7 note). Soft delete with a restore window (product default (configurable): 30 days), then purge unless on legal hold |
| Legal hold | `document:legalhold` applies a hold to a record, project or search result. Blocks purge. Audited. Used by the disputes vault in R4 |
| Download | Short-lived signed URL (5 minutes). S3 and S4 downloads logged. Optional watermark with user and time |
| Malware | Files unusable until clean. Infected files are quarantined and admins alerted |

### 8.7 Forms builder (U-07)

- **R1 basic:** text, number, date, select, checkbox, photo, signature and location fields. Sections. Required flags. Templates versioned. A submission may feed a workflow.
- **R2 advanced:** conditional logic, calculated fields, tables, repeaters, scoring, scheduled forms, and form data in reports.
- Forms are bilingual: each label has English and Arabic.
- A published template version is immutable. Editing creates a new version, and old submissions keep the version they used.

### 8.8 Dashboards and scheduled reports (U-10)

See section 9 for outputs. **Landing rules (R-63, R-64):**

- **One engine, one template per party type.** Each party type has a default dashboard: a list of widgets, each declaring the permission or permissions it needs and the data scope it reads (the widget catalogue and the per-type lists are in `docs/product/PARTIES.md`, sections 2 and 3). The landing dashboard is that template filtered by the user's effective permissions. A user who loses a permission loses the widget at the next permission refresh (R-21).
- **Personalisation stays inside permissions.** A user may reorder, hide or add widgets from the catalogue, only those their permissions allow. Shared dashboards (`dashboard:share`) are filtered per viewer.
- **Project picker.** After login the picker lists every project the identity participates in, built from `tenants_for_identity()` (ADR-0005 Amendment 1) and the user's participants in each tenant, with the party type per project (and the organisation if the user belongs to several). A user with several participants on one project switches between them (R-56). The last choice is remembered per project. A project where the user has only a record-only party shows nothing, because record-only parties have no logins (R-62).
- **Financial widgets** use `CON` scope (section 4.6). A user who sees a contract widget sees only the contracts their participant is a party to.

### 8.9 Drawing pins and QR codes (platform parts of U-05 and U-06)

**Drawing pins (U-05).** Spec 02 owns the `drawing_pin` entity, its coordinates and its revision lifecycle (glossary C-3). The platform keeps only `location_ref.drawing_pin_id`.

- Pins appear on the sheet viewer and on the record. Clicking one opens the record.
- When spec 02 issues a new revision of the sheet, pins carry forward at the same coordinates. If the revision's content changed in that region, the pin is flagged `needs_review` and the owner is notified (R-23). Pins never block a revision.
- A pin supports a numbered marker, a short label and a status colour.

**QR codes (U-06).** The token and resolver rules are in R-24. Summary of the behaviour:

- **Every scan needs sign-in.** The platform provides one **QR resolver** per deployment at `https://<resolver-host>/q/<token>`, so printed labels never depend on a tenant's DNS (deployment and hosting are decided in ADR-0012). A signed-out scan shows a sign-in prompt only, for every target (room or area, asset, plant, material batch, purchase order, unit, site incident, worker gate card) and for printed drawings. There is no anonymous status page and no anonymous drawing number.
- **Signed in.** The target opens only if the policy service allows it for the user's role and project access (`qr_code:scan` governs the redirect). A printed-drawing QR then shows the drawing number, revision and currency status (owned by spec 02) and a link to the current revision, only to a user who may see that drawing. An old print keeps resolving, so a permitted user sees "superseded".
- **Tenant scoping.** The resolver has no tenant context. It reads one narrow database view, `qr_public_status` (token hash, token class, tenant id, target kind, and a minimal projection with no business data), through its own database role. After the lookup it sets the tenant from the token record, then evaluates the signed-in user through the normal policy service. The host or subdomain is never trusted to choose the tenant.
- **Logging.** Every scan writes to `access_log` with outcome `anonymous_prompt`, `signed_in_redirect`, `invalid`, `revoked` or `rate_limited`. A burst of invalid tokens or a token scanned from many networks raises `qr.scan_anomaly` in `audit_event`.
- **Labels.** Generation is single or batch, as PDF label sheets with human-readable text in Arabic and English. Reprinting a drawing label issues a new token for the same target, and old prints keep resolving. Reprinting a worker gate card issues a new token and revokes the old one at once.
- **Site incident QR.** It leads to sign-in. No anonymous incident or hazard write exists. A labourer tells the foreman, who raises the record (section 3.1).
- Out of scope (L-042): the platform ends at handover; there is no occupant or unit-QR defect reporting.
- **Hardware scanners** are peripherals on an authenticated console or an enrolled kiosk. They have no credential of their own.
- Scanning works in R1 from the phone camera or the in-app scanner, for signed-in users.

### 8.10 Offline-first requirements for R2 mobile (BP-17.2.1, BP-17.2.2)

Requirements only. Technology is chosen in the R2 spike ADR.

| ID | Requirement |
| --- | --- |
| OFF-1 | A signed-in user can create and edit DSRs, WIRs, NCRs, snags, HSE observations, forms and photos with no connectivity, for at least 7 days |
| OFF-2 | The app downloads, per user, the data needed for offline work: assigned records, the LBS, relevant drawings (latest approved revision, size-capped), form templates, My Work, and reference data |
| OFF-3 | Writes made offline are queued in order, shown as "pending sync", and survive app restart and device reboot |
| OFF-4 | Sync is automatic when connectivity returns, resumable per item and per file, and shows progress and errors |
| OFF-5 | Large media upload is chunked, resumable and background-capable, on Wi-Fi only if the user chooses |
| OFF-6 | Conflict detection is per record using `row_version`. Non-overlapping field edits merge. Overlapping edits show both values and require the user to choose. A workflow step already completed by someone else is never overwritten |
| OFF-7 | Records approved, closed or signed on the server while the user was offline cannot be changed by the queued edit. The user sees "this record changed" with options (discard, copy to new draft) |
| OFF-8 | Reference numbers are assigned on sync. Offline drafts get a temporary local number, and the final number is shown after sync and mapped in any printed copy |
| OFF-9 | Timestamps record both device time and server receipt time. A large clock skew (more than 5 minutes) is flagged in the audit entry |
| OFF-10 | Data at rest on the device is encrypted. Remote wipe or logout removes cached data. A lost-device report revokes the session |
| OFF-11 | Offline permission checks use the last synced policy snapshot. The server re-checks on sync and rejects anything no longer permitted, with a clear message |
| OFF-12 | Signatures captured offline carry device time and are verified against the record hash on sync (R-25) |
| OFF-13 | Photo and video capture preserves EXIF and a device-signed capture time (U-18) |
| OFF-14 | The user can see storage used, last sync time and pending items, and can clear the cache safely |
| OFF-15 | Data classes on the device (threat model D-10). Sensitivity class S3 (personal data such as identity numbers, injury details) and S4 (wages, bank details) are never stored offline: an offline copy omits or masks those fields, as the server already does for users without clearance (R-4). Class S2 (commercial) data is stored offline only when the user's role needs it and the device has passed attestation. S0 and S1 data may be stored. The cache is encrypted (OFF-10) |

### 8.11 Bilingual UI and multilingual content (BP-17.1.1, BP-17.1.2, U-11)

| Item | Requirement |
| --- | --- |
| Languages | English and Arabic for UI. User chooses, and the choice is stored per user |
| Direction | Full RTL layout for Arabic using logical properties. Mixed content (English reference numbers in Arabic text) renders correctly with bidi isolation. Icons that imply direction mirror |
| Numerals | User choice of Western digits or Arabic-Indic digits for display. Stored values are always Western |
| Dates | Gregorian primary. Hijri shown alongside on request, and in holiday views. Time zone: Gulf Standard Time (UTC+4) default per project, stored in UTC |
| Fonts | An Arabic-capable font with full shaping support in UI and generated PDFs |
| Bilingual fields | Titles and names of key entities have `name_en` and `name_ar`. If one is missing, the UI shows the other with a marker |
| Official outputs | Letters, reports, permits and safety signage export as bilingual PDFs, with layout rules per format (side by side or sequential) |
| Worker content (R2, U-11) | A content item (toolbox talk, induction, notice) has translations in Urdu, Hindi, Bengali, Malayalam, Tagalog and Nepali, plus English and Arabic. Each translation has a status (draft, reviewed) and a reviewer. Audio and pictorial variants are supported. Delivery by kiosk, QR or printed sheet, since labourers have no login (L-026) |
| Translation workflow | Machine translation is a draft. A human reviews before publish (R-33) |

## 9. Reports, dashboards and outputs

| Output | Audience | Contents | Filters | Format | Language |
| --- | --- | --- | --- | --- | --- |
| Portfolio dashboard (U-10) | Developer, group management | Projects with status, overdue approvals, progress, safety headlines | Project, emirate, date | Web, PDF, Excel | Bilingual UI |
| Project dashboard per role (U-10) | PM, consultant RE, developer rep | Role-relevant widgets: My Work, ball in court, SLA breaches, record counts by status, trend | Project, location, party, date | Web, PDF | Bilingual |
| Ball-in-court report | Consultant, developer, contractor | Open steps by organisation with age | Project, type, party | Web, Excel | Bilingual |
| Approval turnaround report | PM, developer | Cycle time and cycles per record type, per reviewer organisation | Project, type, period | Web, Excel, PDF | Bilingual |
| Audit report | Tenant admin, auditor | Events by record, user, action, period | Record, user, action, date | PDF, CSV | English and Arabic labels |
| Access review | Tenant admin | Users, roles, conditions, last activity | Project, role | Excel | Bilingual |
| Scheduled reports | Any permitted user | Any report above, emailed on a schedule | Frequency, recipients, filters | PDF or Excel | Recipient locale |
| BI feed (R2) | Customer BI team | OData endpoint on a read model | Entity sets | OData v4 | n/a |

Dashboard rules: widgets are permission-filtered, so a subcontractor never sees totals that include other parties' private data (R-3). Exports obey sensitivity classes (R-4). Report generation is a background job with status and a download link, and large exports are not built in the request.

## 10. Integrations

| System | Data | Direction | Format | Release |
| --- | --- | --- | --- | --- |
| Public REST API (U-13) | All entities by permission | In and out | OpenAPI 3.1, JSON, RFC 9457 errors | R2 (R1 internal but documented) |
| Webhooks (U-13) | An allow-listed subset of the events in 10.1, under the alias names in 10.1 (for example `record.submitted`, `step.overdue`, `document.ready`) | Out | JSON, HMAC signature, retry | R2 |
| Identity provider | Login, MFA, SSO federation | In | OIDC and SAML via Keycloak | R1 |
| UAE PASS | Identity and signing | In | OIDC via Keycloak brokering | R4 |
| Email | Notifications, scheduled reports | Out | SMTP or provider API | R1 |
| WhatsApp Business | Template notifications | Out | Provider API | R2 |
| Push | Mobile notifications | Out | Platform push services | R2 |
| Import kit (U-12) | Excel templates for users, organisations, LBS, WBS, documents index, snag lists. Importers from Procore and Aconex | In | XLSX, CSV, vendor exports | R2 |
| ERP connectors (SAP, Oracle Fusion, Dynamics 365, Odoo) | Master data, cost postings | Both | API, file | R4 |
| Planning and BIM tools | Schedules (XER, XML, MPP), models (IFC) | In | XER, XML, MPP, IFC | R2 and later, owned by specs 02 and 03 |
| Hardware (BP-17.3.3) | Attendance, weighbridge, GPS and scanner events | In | Signed device ingest API: per-device keys, request and event signing, and a restricted HMAC tier for vendor terminals (10.2) | R2 (credentials, ingest API, kiosk mode), R3 (biometric, face and turnstile adapters, weighbridge, GPS) |
| Rules module (internal) | Calendars, retention, locale | Internal | Section 6.9 | R1 |
| AI module (internal, ADR-0008) | Documents and record text for the assistant | Internal | Through permission-checked read API | R5 |

### 10.1 Events published by the platform and webhook aliases (integration map G-13)

Internal events are named `<aggregate>.<past_tense_verb>`, lowercase, dot separated. The names below are canonical. The producer owns the schema. Payloads carry identifiers and facts, not whole records, and the envelope is defined in `docs/product/INTEGRATION_MAP.md` section 0. Event transport is a transactional outbox, to be fixed by the future ADR-0013. This spec does not design it.

| ID | Canonical event | Webhook alias (U-13) | Trigger | Payload summary | Release |
| --- | --- | --- | --- | --- | --- |
| E-01 | `workflow.closed` | none | Final step outcome recorded (approved, approved with comments, rejected, noted, withdrawn) | `workflow_instance_id`, `record_ref`, `template_key`, `template_version`, `outcome`, `cycle`, `duration`, `closed_by` | R1 |
| E-02 | `workflow.sla_breached` | `step.overdue` | A step passes its due time | `workflow_instance_id`, `record_ref`, `step`, `overdue_by`, `escalation_target` | R1 |
| E-03 | `work_item.upserted`, `work_item.closed` | none | A task appears, changes owner or due date, or is done | `work_item_id`, `record_ref`, `assignee`, `organisation`, `due_at`, `location`, `ball_in_court_since` | R1 |
| E-04 | `document.ready` | `document.ready` | A file leaves scanning and processing cleanly | `document_version_id`, `sha256`, `mime`, `exif`, `received_at`, `page_count`, `ocr_status` | R1 |
| E-05 | `organisation.licence_status_changed` | none | Licence expiry reached or an alert offset crossed (section 6.10) | `organisation_id`, `licence_no`, `status`, `expiry_date` | R2 |
| E-06 | `rule_pack.published` | none | A reviewed rule-pack migration is applied | `keys[]`, `jurisdiction`, `effective_from`, `rule_pack_version` | R1 |
| E-07 | `participant.status_changed` | none | Participant invited, accepted, suspended or removed | `project_id`, `organisation_id`, `party_type`, `status` | R1 |
| E-08 | `project.status_changed` | none | Project activated, held, closed or archived | `project_id`, `status`, `effective_at` | R1 |
| none | `workflow.submitted` (audit action, section 5.1) | `record.submitted` | A record is submitted into a workflow | `workflow_instance_id`, `record_ref`, `template_key`, `cycle` | R2 (webhook) |

The `workflow.*` audit action names in section 5.1 (`workflow.submitted`, `workflow.step_approved`, `workflow.returned`, `workflow.resubmitted`, `workflow.noted`, `workflow.recalled`, `workflow.reassigned`) are written to `audit_event`. Only `workflow.closed` and `workflow.sla_breached` are also cross-module events. A webhook alias is the only difference between the two vocabularies. A tenant webhook receives only the events its subscriber may see (R-3, R-31).

### 10.2 Device credential model and ingest API (ADR-0010 D1, release R2)

Spec 01 owns the `device_credential` record and the ingest API. Spec 06 (`workforce`) owns the registry row, referenced by `device_id`. The ingest rules are R-39 to R-45.

- **Identity.** Every device that calls the ingest API has its own identity, bound to one tenant, one project and one location. There are no shared tenant keys and no mutual TLS.
- **Managed tier** (our kiosk app, handhelds, edge gateways): an ECDSA P-256 key pair generated in the platform keystore and non-exportable, key attestation at enrolment, signed requests (R-39, R-40) and individually signed events (R-41). There are no bearer tokens in transit.
- **Gateway tier.** A terminal that cannot sign is polled over the LAN by an enrolled edge gateway, which forwards signed events. This is the preferred path for vendor terminals.
- **Vendor HMAC tier** (restricted, fallback): a per-device HMAC secret (R-45). Events carry `assurance = vendor_asserted`. A tenant may add an IP allow-list and a tighter rate limit.
- **Enrolment.** A user with `attendance_device:manage` creates the registry entry (`pending`). The platform shows a one-time enrolment code, valid 15 minutes (product default (configurable)). A different user with `attendance_device:approve` activates the device (R-42).
- **Rotation.** Managed keys rotate every 12 months (product default (configurable)) or on demand. The device signs a rotation request with the old key and the new public key, and both are accepted for 7 days. HMAC secrets rotate with a 24-hour window where both are valid. The registry owner is warned 30 days ahead.
- **Revocation and loss.** Revocation takes effect within 60 seconds (R-43). "Report lost" revokes at once and queues a wipe for a managed device. A revoked key may use only the quarantine-only path.
- **Liveness.** Every device sends a heartbeat. No contact for longer than a tenant-configurable threshold (product default (configurable): 15 minutes during site hours) raises `device.heartbeat_missed` to the registry owner.
- **Peripherals are not devices.** An Emirates ID reader or keyboard-wedge scanner attaches to an authenticated console or an enrolled kiosk and has no credential of its own.
- **Other devices.** Weighbridges and GPS trackers (R3 and R4) enrol through the same protocol and have their own registries in their own modules.
- **Audit.** Security-relevant device events go to `audit_event`: `device.enrol_requested`, `device.enrol_approved`, `device.activated`, `device.key_rotated`, `device.secret_rotated`, `device.relocated`, `device.revoked`, `device.lost_reported`, `device.wipe_acked`, `device.auth_failed` (reasons `DEVICE_UNKNOWN`, `SIGNATURE_INVALID`, `REPLAY_DETECTED`, `CLOCK_SKEW`, `DEVICE_REVOKED`, with a generic 401 to the caller), `device.heartbeat_missed` and `device.heartbeat_recovered`. Attendance event semantics, assurance levels, offline staleness and the review queue are in spec 06 and ADR-0010 D3 and D4.

API requirements (U-13): per-tenant API keys with scopes, rate limits per key, cursor pagination, idempotency keys on writes, ETags, filtering and sorting conventions, versioning in the path, a sandbox tenant, and a changelog. Breaking changes need a deprecation period (product default (configurable): at least 6 months). **Errors** use RFC 9457 Problem Details with stable codes: `STALE_VERSION` (409, R-5), `NOT_FOUND` (404), `REFERENCE_INVALID` (422), `FORBIDDEN` (403) and `HAS_CHILDREN` (R-50). **Error rule (R-46):** an id in the URL path that does not exist or is not visible returns 404 `NOT_FOUND`. An id in the request body that does not exist or is not visible returns 422 `REFERENCE_INVALID`.

Import requirements (U-12): templates downloadable in English and Arabic, dry-run with a row-level error report, mapping screen, rollback of a committed import within a window (product default (configurable): 7 days), and an audit entry per job (R-29).

Signature requirements (U-14): drawn or typed signature on touch or mouse. A `signature_event` stores user, method, record hash, time, IP, device and geolocation (if permitted). Signed PDFs embed a visual mark and a verification link. Re-authentication (password or MFA) before signing. UAE PASS in R4 produces a higher assurance level (section 7 rule 5).

## 11. AI assistance opportunities

| Opportunity | Release | Data the platform must keep now |
| --- | --- | --- |
| Drawing and document reading (U-31, U-32) | R5 | Original files, OCR text with page and region provenance (ADR-0007), language per page |
| Submittal checks (U-33) | R5 | Link between a submittal, its spec section and its attachments, kept as `record_link` |
| Drafting letters, RFIs and MoM (U-34) | R5 | Bilingual templates, record histories, and participants and roles |
| Natural-language questions (U-35) | R5 | Clean, permissioned read models, stable entity glossary, audit trail of what was asked |
| Photo understanding (U-36) | R5 | Photos with EXIF, location and drawing pin, stored at original resolution |
| Search relevance | R1 onwards | Search click and no-result logs (tenant-scoped, no content) to tune Arabic matching |
| Approval insights | R5 | Cycle times, rejection reasons as structured codes, not only free text |

Platform rules for AI (ADR-0008): requests run as the calling user, so the permission service decides what the assistant can read (R-1). AI output is stored as a draft with an `ai_assisted` flag in the audit event. Tenants must opt in. No platform feature depends on AI in R1 to R4.

## 12. Acceptance criteria (R1 / next release)

### Tenancy and access

- **AC-1** Given two tenants each with a project, when a user of tenant A calls any list or get endpoint with an ID from tenant B, then the API returns `404` with the same body as a missing record, and no tenant B data (R-2, R-38).
- **AC-2** Given a subcontractor user on a project, when they list RFIs, then only RFIs owned by or assigned to the subcontractor's organisation are returned (R-3).
- **AC-3** Given a user with the `foreman` role and zone scope "Tower B", when they open an NCR in Tower A, then the API returns `404`, because the NCR is outside the foreman's scope and must not be revealed, and an audit event is written (R-38). Given the same foreman opens an NCR in Tower B that they can view but may not close, when they try to close it, then the API returns `403` with code `FORBIDDEN` and an audit event is written.
- **AC-4** Given a role without S4 clearance, when a worker record is fetched, then wage fields are absent from the response body (R-4).
- **AC-5** Given a new route without a declared permission, when the service starts, then startup fails naming the route (R-1).
- **AC-6** Given an attempt to create a user for a worker record, then the system rejects it with `WORKER_CANNOT_HAVE_LOGIN` (R-20).
- **AC-7** Given a role change, when it is saved, then the user's next request after at most 60 seconds uses the new permissions (R-21).

### Approvals

- **AC-8** Given a three-step serial template (contractor QA/QC, consultant RE, developer rep), when the author submits, then only step 1 assignees see the item in My Work, and the SLA clock for step 1 starts.
- **AC-9** Given a parallel group with join `all` and two assignees, when one approves, then the step stays open until the second approves.
- **AC-10** Given the business-time rules in section 6.6, when a step opens, then its due time equals the golden values below (R-9). Dates are illustrative days of the week.

  | Calendar | Working hours | Step opens | SLA | Expected due |
  | --- | --- | --- | --- | --- |
  | Federal week (Saturday and Sunday off) | Mon to Thu 07:30 to 15:30, Fri 07:30 to 12:00 | Thursday 10:00 | 2 working days | Monday 10:00 (Friday is day 1, Monday is day 2) |
  | Federal week | Same | Friday 11:00 | 1 working day | Monday 11:00 |
  | Federal week | Same | Friday 13:00 (after close) | 1 working day | Tuesday 07:30 (clock starts Monday 07:30) |
  | Federal week | Same | Thursday 14:00 | 1 working day | Friday 12:00 (14:00 is after the Friday close, so the due time is clamped to 12:00) |
  | Sharjah government week (Friday, Saturday, Sunday off) | Mon to Thu 07:30 to 15:30 | Thursday 10:00 | 1 working day | Monday 10:00 |
  | Federal week with a holiday block (illustrative, not a real announcement): Tuesday to Friday of one week are public holidays | Same | Monday 10:00 of that week | 2 working days | Tuesday 10:00 of the following week (the first working day after the block is Monday, which is day 1) |

- **AC-11** Given an overdue step, when the SLA breaches, then the escalation target is notified, the record shows "overdue", and the outcome is unchanged (R-10).
- **AC-12** Given a user delegates to a colleague for a date range, when the delegate approves, then the audit entry shows both users (R-7).
- **AC-13** Given a record returned with "revise and resubmit", when the author resubmits, then cycle becomes 2, cycle 1 decisions remain unchanged and new clocks start (R-8).
- **AC-14** Given a ball-in-court view, when a step is open with the consultant, then the consultant organisation and user show with the age of the step.

### Documents and attachments

- **AC-15** Given a file with extension `.pdf` whose content is an executable, when it is uploaded, then it is rejected with `CONTENT_TYPE_MISMATCH` (R-14).
- **AC-16** Given an infected test file (EICAR), when it is uploaded, then it is quarantined, never downloadable, and an admin is alerted (R-15).
- **AC-17** Given a scanned Arabic PDF, when processing completes, then a search for an Arabic word in its text returns the document with the page number.
- **AC-18** Given a photo with EXIF GPS and time, when it is attached, then the record shows the original EXIF values and the server receipt time.
- **AC-19** Given a record on legal hold, when the retention job runs after the retention period, then the record and its attachments are not purged (R-16).
- **AC-20** Given a user whose access to a record is removed, when they request one of its attachments, then the download is denied (R-17).
- **AC-21** Given a new version of a document, when it is uploaded, then the old version remains retrievable and unchanged (R-13).
- **AC-22** Given a drawing pin on sheet revision B, when revision C is issued, then the pin appears on revision C, or is flagged `needs_review` if its region changed (R-23).
- **AC-23** Given a printed-drawing QR code and a signed-out phone, when it is scanned, then only the sign-in prompt is shown: no drawing number, no revision and no status (R-24). Given a signed-in user whose role and project access allow the drawing, when they scan it, then they see the revision and its currency status and a link to the current revision. Given a signed-in user without access to that drawing, then they see "no access" and no drawing data.

### Audit, signatures and notifications

- **AC-24** Given any approval, when it is done, then an audit event exists with actor, time (UTC), device and record version hash, and no IP address (R-12, ADR-0018 O6).
- **AC-25** Given a database role used by the application, when it tries to update or delete an audit row, then the database refuses (R-11).
- **AC-26** Given a signed record, when it is edited afterwards, then the signature shows as invalid and a new signature is required (R-25).
- **AC-27** Given a user with quiet hours 20:00 to 06:00, when a non-urgent notification arises at 22:00, then it is deferred. A safety-critical alert is delivered immediately.
- **AC-28** Given an email send failure, when retries are exhausted, then the notification is marked failed with a cause, and it is visible to the admin (no silent loss).

### Search, localisation and dashboards

- **AC-29** Given a search query in Arabic with diacritics, when it is run, then it matches records containing the same word without diacritics.
- **AC-30** Given a user who may not view a record, when a search would match it, then the record does not appear and the result count excludes it.
- **AC-31** Given the UI language Arabic, when a screen loads, then layout is mirrored, English reference numbers display isolated in the right order, and no Arabic string is missing on R1 screens (R-32).
- **AC-32** Given a project calendar with the holiday pack for Dubai and a holiday announced on a date, when the admin enters the announced dates, then SLA calculations use them from that moment, with no release.
- **AC-33** Given a developer rep, when they open the portfolio dashboard, then it lists only projects they are a member of, and loads within the performance budget in the NFR table.
- **AC-34** Given a scheduled weekly report, when its time arrives, then a PDF is emailed to each recipient in their language, and a failure is logged and shown in the schedule.

### Approval engine: pause, joins, recall, delegation

- **AC-35 (SLA pause and resume)** Given the federal calendar (Monday to Thursday 07:30 to 15:30, Friday 07:30 to 12:00), a step with a 3-working-day SLA opened Monday 10:00 (due Thursday 10:00), and a template that pauses while the ball is with the submitter, when the assignee asks for clarification on Tuesday 10:00 and the submitter answers on Wednesday 14:00, then 1 working day has elapsed and 2 remain, the due time becomes Friday 12:00 (Wednesday 14:00 plus 2 working days is Friday 14:00, clamped to the Friday close), and audit events record the pause and the resume (R-9).
- **AC-36 (parallel `any`)** Given a parallel group with join `any` and three assignees, when the first approves, then the group completes, the other two steps are cancelled with the reason "joined by any", and they see the record as closed for them.
- **AC-37 (parallel `n_of_m`)** Given a parallel group with join `2_of_3`, when one assignee approves and one rejects, then the group stays open. When the third approves, the group completes as approved. When two reject, the group completes as rejected.
- **AC-38 (delegation while the delegate is on leave)** Given user A delegates to B for a date range, and B has an active out-of-office delegation to C, when a step is assigned to A in that range, then the step goes to C and the audit shows A, B and C. If the chain is longer than 3 hops or loops, the step goes to the escalation target and A is notified (R-36).
- **AC-39 (recall)** Given a record in `InReview` where no step has a decision, when the author recalls it, then it becomes `Withdrawn`, open steps are cancelled and clocks stop. Given a record where one step has already recorded a decision, when the author tries to recall it, then the API returns `409` with code `RECALL_NOT_ALLOWED` (R-35).
- **AC-40 (rejected is not terminal)** Given a record in `Rejected`, when the author resubmits, then it returns to `InReview` as cycle n+1 with new clocks and all earlier history unchanged (R-8).
- **AC-41 (for information)** Given a step with outcome `for_information` in the middle of a serial chain, when the assignee records it, then the chain moves to the next step and no approval is implied. Given it is the final step, then the record ends in `Noted`.

### Permissions

- **AC-42 (catalogue integrity)** Given every role template in sections 3.4.1 to 3.4.4 and the baseline in 3.3.1, when the contract test runs, then every `resource:action` string exists in the catalogue (R-34), and a template with an unknown string fails the build.

### Offline, forms, import, API and webhooks

- **AC-43 (offline conflict, OFF-6)** Given a snag edited offline (field `description`) and the same snag edited online by another user (field `due_date`) after the offline copy was downloaded, when the offline device syncs, then both edits are kept. Given both edited `description`, then sync stops for that record, shows both values, and requires the user to choose before it is saved.
- **AC-44 (offline versus approved, OFF-7)** Given a WIR edited offline that was approved on the server while the device was offline, when the device syncs, then the edit is not applied, the user sees "this record changed" with the options discard or copy to a new draft, and the approved record is unchanged.
- **AC-45 (forms publish and version)** Given a published form template version 1 with 3 submissions, when an admin edits it and publishes, then version 2 exists, the 3 submissions still show version 1, and editing version 1 in place is rejected.
- **AC-46 (import dry-run and rollback)** Given an Excel import with 100 rows of which 5 are invalid, when a dry run is requested, then no data is written and a row-level error report is returned. When the user commits after fixing, then all rows are created in one job. When the user rolls back within the rollback window, then the created rows are removed or marked deleted and the audit shows the rollback (R-29).
- **AC-47 (API key scope and revocation)** Given an API key scoped to `rfi:view`, when it calls an endpoint that creates an RFI, then the API returns `403`. Given the key is revoked, then the next request returns `401` within 60 seconds, and the key value is never shown again after creation (R-30).
- **AC-48 (webhook signing and retry)** Given a subscription to `record.submitted`, when the event fires, then the request carries an HMAC signature that the receiver can verify with the secret. Given the receiver returns `500`, then the platform retries with exponential backoff and jitter up to the maximum attempt count, then marks the subscription failing and notifies the tenant admin (R-31).

### Devices and QR (ADR-0010, release R2 for devices, R1 for QR)

- **AC-49 (replay and signature profile)** Given a managed device with a valid signed request, when the same request is sent again with the same `nonce`, then it is rejected with `REPLAY_DETECTED`. Given a request whose `created` is more than 5 minutes from server time, then it is rejected with `CLOCK_SKEW`. Given a request without `content-digest` among its covered components, then it is rejected with `SIGNATURE_INVALID` (R-39).
- **AC-50 (revocation within 60 seconds)** Given an active device that a user revokes at time t, when the device sends a normal ingest request at t plus 60 seconds or later, then the response is `DEVICE_REVOKED` and an audit event is written (R-43).
- **AC-51 (late event from a revoked device)** Given an attendance event signed by a device before it was revoked and uploaded after, when it arrives on the quarantine-only path, then it is stored `unverified` with reason `LATE_FROM_REVOKED_DEVICE`, it appears in the review queue, and it is not counted until a user with `attendance_review:decide` confirms it (R-43).
- **AC-52 (uniform token response)** Given a QR token that is malformed, unknown, expired or revoked, when each is scanned by a signed-out phone, then all four get the same status code and the same body, and responses do not differ in time by more than the configured latency floor (R-24).
- **AC-53 (resolver tenant isolation)** Given a valid token of tenant A, when it is scanned in a signed-in session of tenant B, then the user sees only "no access" and no tenant A data. Given the resolver's database role, when it queries any table other than the `qr_public_status` view, then the database refuses (R-24).
- **AC-54 (signature form and sequence)** Given a request signed with a DER-encoded ECDSA signature, then it is rejected (R-40). Given an uploaded batch whose per-device `seq` has a gap or a reused value, then the batch is flagged `SEQ_GAP` (R-41).
- **AC-55 (two-person activation)** Given a device `pending` that the same user enrolled, when that user tries to approve it, then the approval is refused and audited. Given a different user with `attendance_device:approve`, when they approve it, then the device becomes `active` (R-42).
- **AC-56 (device and tenant binding)** Given a device enrolled for project P of tenant A, when it submits an event whose body names tenant B or project Q, then the server ignores the body and applies tenant A and project P, and an event for a worker not deployed on P is stored `unverified` with reason `WORKER_NOT_DEPLOYED` (R-44).

### Audit, erasure and offline data classes

- **AC-57 (audit holds no personal data)** Given a worker whose personal data is erased on a PDPL request, when erasure runs, then the business tables pseudonymise the subject, and the audit chain still verifies. No audit column holds a name, an ID number or a contact detail (R-37).
- **AC-58 (offline data classes)** Given a signed-in user on an attested device who syncs a record with S3 and S4 fields, when the offline copy is written, then those fields are omitted or masked. Given a user whose role does not need S2 data, then S2 fields are not stored on the device. Given a device that has not passed attestation, then no S2 data is stored (OFF-15).

### API errors, hierarchy and ceilings

- **AC-59 (404 and 422)** Given an id in the URL path that does not exist, and another that exists but is outside the caller's project, when each is requested, then both return `404` with code `NOT_FOUND` and the same body. Given a request body that references a record id that does not exist, and another that is not visible to the caller, then both return `422` with code `REFERENCE_INVALID` (R-38, R-46).
- **AC-60 (codes and WBS nesting)** Given a WBS node created with code `a-1.b`, then it is stored as `A-1.B`, and a sibling with code `A-1.B` is refused. Given a code of 33 characters or one with a space, then it is refused. Given a second root, or an `activity` placed directly under the `project` root, then it is refused. Given a tree of depth 33, then it is refused (R-47, R-48).
- **AC-61 (location nesting)** Given a project with two plots and a building as roots, then all three are accepted. Given a `floor` under a `plot`, or a `unit` under a `building`, then each is refused. Given a `unit` under a `zone`, then it is accepted (R-49).
- **AC-62 (archive a leaf only)** Given a node with children, when it is archived, then it is refused with `HAS_CHILDREN`. Given a leaf, then it is archived as a soft delete and its code can be read in history (R-50).
- **AC-63 (party ceiling)** Given a role template that lists the Consultant party and grants `submittal:create`, when the contract test runs, then it fails, because `submittal:create` is not in the Consultant ceiling. Given the templates in 3.4.2 to 3.4.4, then no default grant is above the ceiling of a party its role lists (R-51).
- **AC-64 (manual attendance event checker)** Given a manual attendance event recorded by user A, when user A tries to approve it, then the API returns `403` with code `FORBIDDEN` and an audit event is written. Given a different user with `attendance_event:approve`, then the approval succeeds (R-52).
- **AC-65 (payment checker)** Given a payment created by user A, when user A tries to approve it, then the API returns `403` with code `FORBIDDEN` and an audit event is written. Given a different user with `payment:approve`, then the approval succeeds (R-53).
- **AC-66 (separation of duties)** Given each pair in R-54, when the same user tries to make and check (for example the user who created a tax invoice tries to approve its cancellation, or the user who raised a WIR tries to inspect it), then the API returns `403` with code `FORBIDDEN` and an audit event is written. Given a different user with the checker permission, then the action succeeds (R-54).
- **AC-67 (party class and type)** Given a participant with party type `pmc`, when the participant row is read, then `party_class` is `developer`. Given a migrated row with the old id `contractor`, then its type is `main_contractor`. Given a role template that grants a type something outside its narrowed ceiling, when the generator runs, then it fails (R-55, R-58).
- **AC-68 (several appointments)** Given one organisation that is both `lead_consultant` and `supervision_consultant` on a project, when its user switches participant, then the dashboard, My Work and permissions change with the chosen participant, and a second row with the same type is rejected (R-22, R-56).
- **AC-69 (nominated subcontractor)** Given a nomination by the client, when the main contractor contracts it, then `contracted_by_participant_id` is set, the subcontract has two contracting `contract_party` rows, and the organisation can accept the invitation. A nomination never contracted ends with `not_contracted` (R-57).
- **AC-70 (contract scope)** Given two contracts on one project, when a participant that is a party to only one requests the other contract's IPC by path id, then the API returns `404 NOT_FOUND`, by body reference `422 REFERENCE_INVALID`, and an action it may not perform on a visible record returns `403 FORBIDDEN`. The client's participant cannot read any record of a subcontract between the main contractor and a domestic subcontractor, nor any record of a nominated subcontract. A tenant administrator who is not on the contract cannot read it either (R-59 to R-61).
- **AC-71 (record-only party)** Given an `authority` participant, when an administrator tries to create a `project_member` for it, then the request is rejected. Its permit and NOC records are created by project team members with a "received from" reference (R-62).
- **AC-72 (landing dashboard)** Given each party type, when a user lands on a project, then the dashboard contains only the type's template widgets whose permissions the user holds, and a user with two participants on the project sees the picker with the party type of each (R-63, R-64).
- **AC-73 (no margin leak)** Given a domestic subcontract with a price and a main contract, when a consultant, PMC, cost consultant or client user opens a cost dashboard, earned-value widget, export, search or audit view, then no subcontract, supplier or manpower-agency value, count of priced lines or total derived from them appears, including in totals and snippets (R-65).
- **AC-74 (delay reaches the chain)** Given a delay event attributed to a domestic subcontractor, when it is created, then the main contractor, the lead and supervision consultants, the PMC and the client see it in "Delays by package or subcontractor" and receive a notification, and none sees the subcontract amounts (R-66).
- **AC-75 (time and money split)** Given a subcontractor delay claim with time and money, when it is saved, then the WSH row has no amount field and the CON row holds the cost, and a consultant can read the first and gets `404` for the second (R-67).
- **AC-76 (host class)** Given a project whose host tenant's organisation is a main contractor, a subcontractor or a supplier, when the project is created or its host changes, then it is rejected. A `developer` or `consultant` class host (project owner, consultant or PMC) is accepted (R-68).
- **AC-77 (designer appointed by the contractor)** Given a design sub-consultant appointed by the main contractor, when it opens the contractor's subcontract and supplier prices, then it gets `404`, and it reads only its own agreement. Given the same designer appointed by the lead consultant, then its permissions are identical (R-69).
- **AC-78 (delegation)** Given an organisation admin of a subcontractor, when it assigns or invites with a role that holds a permission it lacks, or one outside the invitee's party ceiling, or `tenant_admin` or `organisation_admin` without holding it, then the API refuses and writes nothing: `403 FORBIDDEN` for a permission or an admin role the caller does not hold, and `422 PARTY_TYPE_NOT_ALLOWED` for a role outside the invitee's party ceiling. Given a tenant admin, the same request for a role it holds and that fits the ceiling succeeds (R-71).

## 13. Open questions

### For the owner (business)

1. **Group and holding companies:** do R1 pilot customers need consolidated multi-project dashboards across several legal entities? We assume yes (portfolio view) in one tenant.
2. **Who pays for a subcontractor or consultant guest?** We assume guests are free inside the host's project (no extra licence), and that their own tenant is optional.
3. **Retention defaults:** which retention period do your target customers' contracts require? We use 10 years after project close until legal advice confirms.
4. **Working week default:** should the Dubai pilot default to a Monday to Friday office week with a Monday to Saturday site week? Customers can configure it, but we need a sensible default.
5. **WhatsApp Business in R2:** is a business account available for sending notifications, and are customers comfortable with confidential notices going through it?
6. **UAE PASS:** which customers require legally strong signatures before R4?
7. **Release change proposal:** consider bringing **advanced forms (U-07)** forward to R1 only if the pilot's paper forms are blocking. We have not moved it.
8. Out of scope (L-042): the platform ends at handover; there is no occupant or unit-QR defect reporting.

### For the leader (technical)

1. Permission catalogue ownership: done on 2026-12-07. Specs 02 to 07 proposals were merged into section 3.3, and `scripts/check_permission_catalogue.py` keeps them in step. The leader wires the script into CI. Two actions (`trn:override`, `worker_certificate:revoke`) have no default role (section 3.4.4).
2. Moving a project between host tenants (section 4.5) is described as an admin operation. Decide whether R1 needs it.
3. The default retention (10 years) and the hard-coded product defaults in section 8.6 should become rule-pack or tenant settings keys. Confirm key names with the Phase 3 `rules` module.
4. **Decided by the leader:** OWASP ASVS 5.0.0 Level 2 for the whole platform, plus the Level 3 requirements for authentication, access control and tenant isolation, session management, audit logging, and approval and signature integrity.
5. Search: confirm Postgres FTS with an Arabic configuration meets the AC-29 relevance bar. The ADR-0004 revisit trigger applies.
6. The sync engine spike (R2) must satisfy OFF-1 to OFF-15. Add them to the spike's acceptance list.
7. Verify the UNVERIFIED rules in section 7 (rule 3 effective date and holiday-transfer power, rule 5 detail, rules 6, 7, 8 and 9) from primary sources, ideally with a UAE legal adviser.
8. **Counsel check (PDPL erasure).** R-37 says the audit log keeps identifiers and hashes only, so erasure pseudonymises business tables and never edits the audit chain. Counsel confirms this before go-live. The legal deadlines stay UNVERIFIED (section 7 rule 6).
9. **Attendance release (resolved).** Following G-26, attendance events and ingest are R2 (`attendance_event`, `attendance_device`, `attendance_review`), and attendance days, timesheets and payroll are R3 (`attendance_day`). The old `attendance` resource is split in two.
10. **Defaults accepted by the leader.** `trn:override` is held by the Tax officer, `worker_certificate:revoke` by the HR supervisor, `attendance_device:approve` by the Contractor project manager and the Security supervisor (R-42 refuses self-approval), `attendance_event:approve` by the project manager and the Security supervisor (with R-52), and `payment:approve` by the Finance manager (with R-53).
11. **Follow-up: `lbs_node` naming.** The code uses the tables `wbs_nodes` and `location_nodes`. Specs 03 and 07, the glossary and the integration map still say `lbs_node`. Rename it to `location_node` there and keep "LBS" as the term, then update this spec.
12. **Required spec change for spec 07 (threat model D-13).** Add a payment approval step and the separation of duties: `payment:create` makes, `payment:approve` checks, and the approver is not the creator (R-53). Spec 07 has no such step today.

### Non-functional requirements

All values are targets for R1 pilot scale unless noted. They are proposals for leader review and are measured with evidence (ENGINEERING_STANDARDS section 1). None is a legal requirement.

| Area | Requirement | Target | How measured |
| --- | --- | --- | --- |
| API latency | Read endpoints p95 | 300 ms | Server RED metrics, excluding file transfer |
| API latency | Write endpoints p95 | 600 ms | Same |
| API latency | Search p95 | 800 ms | Same |
| Page performance | Largest Contentful Paint (p75, 4G mid-range phone) | 2.5 s or less | Real-user monitoring and Lighthouse CI. Core Web Vitals "good" threshold |
| Page performance | Interaction to Next Paint (p75) | 200 ms or less | Same |
| Page performance | Cumulative Layout Shift (p75) | 0.1 or less | Same |
| Notifications | Event to in-app notification | under 5 s p95 | Event timestamps |
| Files | Upload to Ready (10 MB PDF, p95) | under 60 s | Pipeline metrics |
| Availability | Monthly availability SLO (API and web) | 99.9% | Synthetic checks. Excludes announced maintenance of up to 4 hours per month |
| Recovery | RPO | 15 minutes or less (point-in-time recovery) | Backup restore drills |
| Recovery | RTO | 4 hours or less | Quarterly restore and failover drill |
| Backup | Database backups and object storage versioning, tested restore | Daily full plus continuous WAL. Restore drill each quarter | Drill report |
| Scale (R1) | Tenants | 200 | Load test baseline |
| Scale (R1) | Projects | 1,000 | Same |
| Scale (R1) | Named users | 20,000 (5,000 concurrent). Derivation: 200 tenants × about 100 named users each, including guests from other organisations. Concurrency assumed at 25% of named users at a peak | Same |
| Scale (R1) | Files and storage | 50 million files, 200 TB. Derivation: 1,000 projects (200 tenants × 5 projects on average) × 50,000 files per project over its life (site photos dominate, plus drawings, submittals and letters) = 50 million files. At an assumed blended average of 4 MB per file (photos about 3 MB, PDFs 5 to 10 MB, a few large CAD and video files) this is 50 million × 4 MB = 200 TB. These are planning assumptions to validate in the pilot, not measurements | Same, and pilot storage growth per project |
| Scale (R1) | Records per project | 2 million rows across tables, with performance budgets holding | Seeded dataset |
| Security | Application baseline | OWASP ASVS 5.0.0 Level 2 for the whole platform, plus the Level 3 requirements for authentication, access control and tenant isolation, session management, audit logging, and approval and signature integrity. **Decided by the leader** | ASVS checklist in CI and release review |
| Security | Authentication | MFA available to all, required for admin roles. SSO via OIDC or SAML | Keycloak configuration test |
| Security | Encryption | TLS 1.2 or higher in transit. Encryption at rest for database and objects. Field encryption for S3 and S4 with managed KMS keys | Config audit |
| Security | Testing | Dependency and secret scanning in CI. Annual third-party penetration test and before go-live | Reports |
| Security | Session | Idle timeout 30 minutes (web), refresh token rotation, device list with revoke | Test |
| Data residency | Production customer data, backups, logs and files stay in the UAE, on the provider each client chooses for its own deployment (hosting is owned by ADR-0012). Demos use synthetic data only. Processing outside the UAE only with explicit tenant opt-in (ADR-0005, ADR-0008). This spec assumes no single cloud provider or region | 100% of production data | Infrastructure review per deployment |
| Audit log retention | Audit events kept for the life of the tenant plus 10 years after closure (product default until the legal retention rule is verified, section 7 rules 7 and 8). The log holds identifiers and hashes only, so PDPL erasure never edits it (R-37). Never purged while on legal hold | Configurable upward only | Retention test |
| Audit log integrity | Append-only. Hash chain per tenant to make tampering detectable | Verified daily by a job | Integrity job report |
| Accessibility | WCAG 2.2 Level AA on web | AA | Automated and manual checks |
| Browser and device | Latest two versions of Chrome, Edge, Safari and Firefox. iOS and Android phones from the last 4 years | Supported list | Playwright matrix |
| Observability | Structured logs, request and tenant IDs, traces, RED metrics (ENGINEERING_STANDARDS section 5) | 100% of endpoints | Review |
| Localisation | English and Arabic parity for all R1 strings | 100% | i18n CI check |
| Data protection | Breach detection and notification process, data subject export and erasure tooling | Documented and tested before go-live | Runbook drill. Legal deadlines UNVERIFIED |
