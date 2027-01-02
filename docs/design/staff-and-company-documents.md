# Design: Staff and company documents, expiry watchtower, PRO cases and the project organisation chart (R1)

- **Status:** Draft for leader review
- **Implements:** ledger L-046 (the owner's ask), upgrades U-61 (organisation chart), U-62 (staff and company document register), U-63 (share with PRO) and U-69 (expiry watchtower) of `docs/product/research/coverage-l014-l047-and-brainstorm.md`. It pulls the document half of spec 06's workforce scope forward from R3 to the demo and R1. Payroll, WPS and camps stay later.
- **Reads with:** spec 01 §3.2 (ABAC), §3.3 (permission catalogue), §3.5 (sensitivity classes), §4.2 (core entities), §5.5 (participant lifecycle); spec 06 §4.1 (`worker`, `worker_document`, `worker_certificate`), §5.1 and §6.1 (R-1 to R-8); `docs/security/data-classification.md`; ADR-0005 with Amendments 1, 2 and 4 (PR #62: classes TEN, WSH, GRT, PRV and CON, the `app.party_org_id` and `app.participant_id` variables); ADR-0006 (rule packs); ADR-0007 (attachments); ADR-0013 (outbox); ADR-0014 (PR #43, approval engine); ADR-0015 (PR #59, notification planner and My Work); ADR-0017 (PR #60, document jobs); `docs/api/conventions.md`; the dashboards design (PR #76); `docs/design/04-quality.md` (format example)
- **Research input:** `docs/product/research/uae-staff-and-company-documents.md` (49 document types, a per-role mapping, the PRO practice) and `docs/product/research/uae-g10-project-organisation.md` (positions per entity). Both are on the leader branch until PR #86 merges. Their evidence tags are carried forward: **[V]** read on an official page, **[SN]** seen only in a search summary, **UNVERIFIED** not confirmed. No regulatory claim here is stronger than its tag there.
- **Binding inputs:** L-038 to L-049 and the leader decisions and rulings R1 to R9 in the brief of this design. Where this design leans on one it says so.

This is a technical design, not a spec. It decides how the L-046 scope is built. It changes no spec, ADR or catalogue. Everything it needs from them is listed in section 14 (spec changes) and section 16 (requests and questions). No permission string, event or error code is used as if it already existed: new ones are marked **(requested)** or **(new)**.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| SD-1 | **One document engine.** `person_document` serves everyone (users and workers who are not users) and `company_document` serves companies. Both are driven by a `document_type` reference table seeded from the research catalogue. There is no separate engine for certificates: a certificate is a person document whose type has `domain = competency`. | Leader decision 1. One lifecycle, one expiry clock, one PRO flow |
| SD-2 | **A `person_record` per employing organisation.** Every compliance row points at `person_record`, which points at exactly one of a `user` or a `worker`. The employer on the work permit owns it. | Avoids polymorphic foreign keys on four tables. Handles an agency worker or a user with two employers |
| SD-3 | **Staff documents are class PRV, owned by the employing organisation, with no project line.** The host tenant holds the rows (guests have no tenant in R1). A host administrator, a tenant administrator and every other party read zero rows. Passports, Emirates ID, visas and labour cards are S3. A `health` flag marks medical fitness and health insurance. Wage and bank data are not modelled here. | Leader decision 2. ADR-0005 Amendment 2 (PRV without project line for organisation-wide data) |
| SD-4 | **Other parties see a compliance status, never a document, and a named person's status only through a grant.** A named person's status is personal data, so `person_site_status` and `person_competency_flag` are class **GRT**, granted to the employer, the project host and the main contractor for its own subcontractors' staff (section 3.2). Every other party sees **aggregate counts only**, from the WSH table `org_status_count`. A consultant or client, host or not, reads no named status; its grant serves only the count refresh. All of them, and the company-level `org_compliance_flag` (WSH), are written only by one registered `SECURITY DEFINER` pair that reads the PRV rows and also writes the grants. A fixed column allow-list stops any date or number leaking into them. | Leader decision 3 and ruling B3 (N4) |
| SD-5 | **Immigration documents never show a date.** `conditional` is driven by competency certificates not by an immigration document nearing expiry. The employer is warned by the watchtower; other parties learn only that the person is `blocked` once a right-to-work document is not valid. | Leader decision 3 ("no number and no date"). A `conditional` caused by a near visa expiry would leak timing |
| SD-6 | **One expiry watchtower** for staff documents, company documents, authority permits, third-party plant certificates, bonds and insurance. Items are projected into three sibling tables by class (`expiry_item` PRV, `expiry_item_wsh`, `expiry_item_con`), read together through one `security_invoker` view. One hourly sweep per tenant emits thin alert events. Alert offsets are tenant-configurable defaults, not legal deadlines. Fines and grace periods come from rule-pack data. | Leader decision 4, R7, R9 |
| SD-7 | **Alerts go only through the ADR-0015 planner.** This module registers notification types and recipient resolvers and has no send call. | Leader decision 4, R8 |
| SD-8 | **A PRO case is a task, not an approval.** `pro_case` is class PRV, owned by the employing organisation. The company-level `pro` role holds no standing document permission. A case names documents (`pro_case_item`), and a new ABAC condition **A10 "case grant"** lets the assigned PRO read exactly those documents while the case is open. Closing the case ends the access. Nothing is sent to government. Email comes later and carries a link only. | Leader decision 5 |
| SD-9 | **The organisation chart carries no document data.** It is a view over `participant`, `project_member` and a new WSH `project_position` and `position_holder`. Who sees whom follows the participant visibility rules. A vacant mandatory position shows as a gap. | Leader decision 6 |
| SD-10 | **PRO work is a module task published through E-03, not an engine instance.** It has no chain, no SLA template and nothing for a tenant to edit. This is a deviation from the wording of R8 and is raised as question T-2. No person verifies a document (L-057, section 3.6). | Keeps ADR-0014 for decisions between parties |
| SD-11 | **Errors follow R3 and R4.** `409` only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`. Every other business rule is `422` with its own code (section 11). A path id that is missing or hidden is `404 NOT_FOUND`. A body id is `422 REFERENCE_INVALID`. A refused separation-of-duties check is `403 FORBIDDEN`. | R3, R4, quality design Q-8 and Q-9 |
| SD-12 | **Two modules.** `apps/api/src/modules/compliance/` (catalogue, people, documents, site status, watchtower, PRO cases) and `apps/api/src/modules/platform/org-chart/` (positions and the chart, owned by spec 01). Each has one public `index.ts` (Std §2). | One owner per concern |

## 1. Scope

### 1.1 In scope for the demo and R1

| Capability | Source | Section |
| --- | --- | --- |
| Document-type catalogue (49 types), the role list, the required-documents matrix per role, tenant-editable alert offsets | Research §2 and §3, U-71 (matrix only) | 2.3, 5 |
| Person records and person documents for users and for workers who are not users: metadata, encrypted number, scan, issue and expiry dates, renewal history, automatic field check | L-046, U-62 | 2.4, 3 |
| Company documents with the same engine, including the Dubai project insurance and contractor registration types | L-046, U-62 | 2.4 |
| Compliance status for other parties, per person per project, per competency, and per company | L-046, leader decision 3 | 2.5, 4 |
| Expiry watchtower and alerts to the owning company | U-69, leader decision 4 | 5 |
| Share with PRO, PRO inbox, case lifecycle, case-scoped document access | U-63, leader decision 5 | 6 |
| Project organisation chart with positions, holders and gaps | U-61 | 7 |
| Demo seed: synthetic people, an expiry spread, one PRO case in progress | Leader decision 7 | 13 |

### 1.2 Deferred or owned elsewhere

| Item | Where it goes |
| --- | --- |
| Payroll, WPS, wages, bank data (S4), camps and buses | Spec 06, R3. Nothing here stores or anticipates a wage column |
| Gate and kiosk consumers of `person_site_status` (rosters, permit-to-work checks, ready-to-mobilise gate U-72) | R2. The projection is built now and exposes `computedAt` so a consumer can fail closed |
| Time-boxed exceptions (spec 06 R-5) | R2, with the gate |
| Email to the PRO, and an external PRO or typing centre | Later. Section 6.7 reserves the hooks. It reuses the U-08 portal link design, scoped to one case |
| Any submission to MOHRE, ICP, GDRFA, DM or another authority | Not built. No public integration was found (research §4.6, UNVERIFIED). The PRO records the outcome by hand |
| OCR of scans | Spec 06 §13 lists it as opt-in and later. S3 scans are excluded from AI context (data classification §4.1) |
| Search and AI over staff documents | Excluded in R1 (section 3.7) |
| Real data migration | Per customer, at project start (L-046) |
| Passport custody | Never modelled. Scans only. The employer may not hold the original (research §4.1, Article 13 of Federal Decree-Law No. 33 of 2021, **SN** and UNVERIFIED: the article text was not read) |
| Insurance premiums, limits and bond amounts | Spec 05 (CON), R2. `company_document` stores no amount |
| "Request a re-check" from a host to an employer | Not built. The host uses chat or a blocker. Question O-3 |

### 1.3 Non-goals

- No anonymous access. Every route needs a session and a policy decision. A document link never works without sign-in.
- No download of a document by a party other than the employing organisation, in any release, without a new owner decision (research §7, first question).
- No cross-tenant read. A guest organisation's documents live in the host tenant (section 2.1). If a guest also has its own tenant, the two sides meet through exports and projections only (ADR-0005 Amendment 4, section 5).

## 2. Data model

### 2.1 Conventions that apply to every table below

- **Tenancy.** Every table has `tenant_id uuid NOT NULL`. Row-level security is `ENABLE` plus `FORCE`, with the canonical `tenant_isolation` policy. Each table declares one class in the registry (R9: one class per table, no `OR` in a policy). Derived rows live in a sibling table of the class the data belongs to.
- **PRV without a project line.** Person and company documents belong to an organisation, not to a project: a person works on several projects and the documents travel with them. These tables use the PRV predicate **without the project equality** (ADR-0005 Amendment 2, section 2: "a table with no `project_id` uses the PRV predicate without the project line"):

  ```sql
  CREATE POLICY party_isolation ON person_document
    AS RESTRICTIVE FOR ALL
    USING      (tenant_id    = nullif(current_setting('app.tenant_id',    true), '')::uuid
            AND owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)
    WITH CHECK (tenant_id    = nullif(current_setting('app.tenant_id',    true), '')::uuid
            AND owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);
  ```

  Every unique index on a PRV table includes `tenant_id` and `owner_org_id`, so a unique violation never reveals another organisation's value (Amendment 2, section 7).
- **Where the rows live.** In R1 every guest organisation (contractor, subcontractor, consultant) is an organisation row and a participant in the host's tenant, and has no tenant of its own. Its staff documents are PRV rows in the host tenant owned by that organisation (ADR-0005 Amendment 4, section 5). The tenant administrator and the host's staff hold no document permission, and RLS shows them zero rows. The residual risk is that the host's own IT could reach the database. That is owner question g (HANDOVER), and S3 field encryption with a per-tenant data key (ADR-0005) is the second layer. Question T-6 asks what happens when a guest later has its own tenant.
- **Names.** Columns and tables are `snake_case`. JSON is `camelCase` (R1). A document never mixes the two in one place.
- **Envelope** (spec 01 §4.1): `id uuid`, `ref` where stated, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version integer NOT NULL DEFAULT 1`, `deleted_at`. Optimistic concurrency is `row_version` only (R2): clients send `If-Match`, responses carry `rowVersion` and an `ETag`, a mismatch is `409 STALE_VERSION`. No request body has a version field. Timestamps are `timestamptz` UTC. Dates (`issue_date`, `expiry_date`, `due_on`) are `date` values on the **Asia/Dubai calendar day**. The UAE has no daylight saving, so there is no clock-change case.
- **Composite foreign keys.** A child references `(tenant_id, owner_org_id, parent_id)` on PRV parents and `(tenant_id, project_id, parent_id)` on WSH parents.
- **Enumerations** are `text` columns with a `CHECK (... IN (...))`, not native enums.
- **No money.** No table in this design has a `*_minor` or `currency` column. The fitness test of Amendment 4 stays satisfied by construction.
- **Soft delete.** A document is evidence. It is never hard deleted: `deleted_at` is set only for a `draft` that was never submitted. A replaced document is `superseded`, not deleted. Retention after offboarding is the open question O-4.
- **Audit.** The audit log holds identifiers and hashes only (R-37). No table below stores a value that audit would copy. Every reveal, submission, export and case-scoped read writes an audit event (section 3.4).
- **Synthetic marker.** Rows created by the demo seeder carry `is_synthetic boolean NOT NULL DEFAULT false` on `person_record` and `company_document` only, and the production configuration validator refuses a tenant that holds a synthetic row (ADR-0012 profile checks, section 13).

### 2.2 Table classes

| Table | Class | Holds |
| --- | --- | --- |
| `document_type`, `document_requirement`, `staff_role`, `position_requirement`, `compliance_settings`, `person_profile_version` | TEN | Reference data and tenant settings |
| `org_compliance_settings` | PRV (no project line) | One organisation's offsets |
| `person_record`, `person_document`, `company_document` | PRV | The documents themselves |
| `document_check_notes` | PRV | Notes of the automatic check (section 3.6), same owner and visibility as the document |
| `expiry_item` | PRV | Clock rows for staff and company documents (derived) |
| `pro_case`, `pro_case_item`, `pro_case_event` | PRV | A company's PRO work |
| `project_person` | PRV | Who an organisation has on a project (R1 roster). Names, roles and company only. No document data. Only the organisation that holds the record reads it, by row security (`named-people-privacy.md`) |
| `person_site_status`, `person_competency_flag`, `person_induction_state` | GRT | A named person's status. Readable only by the organisations granted in `record_party_grant` (section 3.2). Written only by the definer function (section 4) |
| `org_status_count`, `org_compliance_flag` | WSH | Aggregate counts per employer and status, and company document flags. No named person. Written only by the definer functions |
| `expiry_item_wsh` | WSH | Clock rows for permits (spec 02) and plant certificates (spec 06), project-visible, no amount |
| `expiry_item_con` | CON (`contract_id NOT NULL`) | Clock rows for bonds and insurance (spec 05, R2). Created when spec 05 ships |
| `project_position`, `position_holder` | WSH | The organisation chart |

`expiry_item_view` is a `security_invoker` `UNION ALL` view over the three expiry tables, so each table's own policy applies to the caller (the pattern of ADR-0015's `notification_inbox`). It is not a table and has no class.

### 2.3 Reference data (TEN)

All reference tables are seeded per tenant at tenant creation by a versioned migration from the research catalogue, and carry `origin` (`system` or `tenant`) and `catalogue_version`. There is no global reference table: ADR-0005 allows only the global tables on its list, which are now five (the tenant registry, `identity`, `identity_tenant`, the project host index, and `break_glass_approval` from ADR-0019).

#### `document_type`

A type with an active requirement row cannot be deactivated (`422 DOCUMENT_TYPE_LOCKED`). Evaluation never reads `document_type.active`.

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id` | uuid | |
| `code` | text | The research code, for example `P-EID`, `C-OHS-DM`, `O-INS-PROJ`. Unique per tenant |
| `name_en`, `name_ar` | text | Arabic names are drafts for an Arabic reviewer (research §2.1), never evidence |
| `subject_kind` | text | `person` or `company` |
| `domain` | text | `identity`, `immigration`, `employment`, `insurance`, `medical`, `licence`, `training`, `competency`, `company`. Decides the permission family (section 9.2) |
| `status_category` | text | `right_to_work`, `insurance`, `competency`, `induction` or `none`. Decides which flag in `person_site_status` the type feeds. Medical fitness and the residence documents feed `right_to_work`. Health insurance and ILOE feed `insurance` |
| `sensitivity` | text | `S0`, `S1`, `S2`, `S3`. Identity, immigration, employment, insurance, medical and licence types are `S3`. Competency types are `S1`. Company files are `S1` (status `S0`) |
| `health` | boolean | True for medical fitness and health insurance. Locked on for system types |
| `has_number`, `number_required` | boolean | |
| `has_expiry` | boolean | False for a degree or NEBOSH. No `expiry_item` row is created |
| `expiry_source` | text | `own`, or `organisation_licence` for the trade licence (the expiry stays on `organisation`, glossary C-13), or `external` for types owned by another spec |
| `external_owner` | text NULL | `spec04_induction`, `spec02_permit`, `spec07_party_tax_profile`. A type with `external` stores no row here. It exists so the requirement matrix and the chart can name it |
| `default_alert_offsets_days` | `int[]` | Research defaults: 90, 60, 30 for most, 120 for `C-OHS-DM`, 180 for `P-PASSPORT`, 30 for `C-SCAFINSP`. App defaults, not legal deadlines (research §2.1) |
| `alert_audience` | `text[]` | Organisation role keys that receive the alert: `hr_officer`, `hse_manager`, `pro`, `project_manager` |
| `emirate_profile` | text | `any`, `dubai`, `abu_dhabi` |
| `legal_basis` | text | `law`, `practice` or `unverified`, carried from the research |
| `source_ref` | text NULL | URL from the research, only where tagged [V] |
| `active` | boolean | |

Seeded rows: 12 person documents, 24 certificates and licences, 13 company documents, which is the research's 49. Four of them are `external` (`P-INDUCTION`, `O-PERMIT`, `O-VAT`) or organisation-backed (`O-TRADE`), so 45 hold their own rows. A tenant administrator may add `origin = tenant` types, may change `default_alert_offsets_days` and `alert_audience`, and may deactivate a type. For `origin = system` rows `code`, `domain`, `status_category`, `sensitivity`, `health` and `subject_kind` are immutable (`422 DOCUMENT_TYPE_LOCKED`).

#### `staff_role`

The one role list used for a person's job, a project position and the requirement matrix. Columns: `code` (for example `hse_manager`, `site_engineer`, `foreman`, `crane_operator`, `labourer`, `project_director`), `name_en`, `name_ar`, `department_code`, `tier` (`management`, `engineer`, `supervisor`, `trade`, `labour`), `party_types text[]` (party types that normally have it, from PARTIES.md and research §3 and the G+10 file), `sort_order`, `requirements_changed_at timestamptz NULL` (the version of this role's requirement rows, server-written only, section 4.6). It is not a permission role. Permission roles stay in spec 01.

#### `document_requirement`

The required-documents matrix (research §3, U-71). One row per `(role, type)`.

| Column | Notes |
| --- | --- |
| `staff_role_id` | A role, or NULL for the baseline that applies to every person |
| `document_type_id` | |
| `severity` | `blocking` (missing or expired turns the category false and the status to `blocked`), `conditional` (the status becomes `conditional`) or `advisory` (counted in completeness, never in the status) |
| `emirate_profile` | `any`, `dubai` or `abu_dhabi`. The person's `emirate_profile` selects the rows |
| `applies_to_regime` | `expatriate`, `uae_national`, `gcc_national`, or `any`. `P-PASSPORT`, `P-RESVISA`, `P-WORKPERMIT`, `P-HEALTHINS` and `P-MEDFIT` apply to expatriates only, so that none of them makes a UAE national ineligible for work (research §2.1 to §2.3) |
| `basis` | `law`, `practice`, `unverified`, carried from the research. A tenant may add rows and change `severity` of `practice` and `unverified` rows. A `law` row cannot be removed or relaxed (`422 REQUIREMENT_LOCKED`) |
| `active` | boolean NOT NULL DEFAULT true. A deactivated row is ignored by the evaluator. A removal of a seeded (`origin = system`) row sets `active = false` and keeps the row, so a catalogue upgrade never brings it back |
| `origin`, `catalogue_version` | `system` or `tenant`, as on the other reference tables |
| `source_ref`, `note` | |

Unique `(tenant_id, staff_role_id, document_type_id, emirate_profile, applies_to_regime)` among active rows, so a role has one row per type, profile and regime (`422 REQUIREMENT_DUPLICATE`).

**Who may edit the matrix (U-71).** `document_requirement:edit` is held by the **tenant administrator** and by nobody else in R1. No organisation role, project role or guest holds it, so a guest organisation cannot relax what the host requires of it, and the delegation rule (spec 01 R-71) cannot hand it out, because the delegator must hold it. Everyone who may see compliance may `view` it. The edit rules:

- a `law` row cannot be removed, deactivated or relaxed (`422 REQUIREMENT_LOCKED`). A `practice` or `unverified` row may change severity or be deactivated. A tenant may add rows (`origin = tenant`);
- the type must apply to the row's subject (`DOCUMENT_TYPE_NOT_APPLICABLE`), and a duplicate is `REQUIREMENT_DUPLICATE`;
- every write carries `If-Match`, and every write is audited in the same transaction (`compliance.requirement_changed`, section 10): ids, the kind of change and a hash of the row before and after, never a value, and a failed audit write fails the edit;
- a catalogue upgrade never overwrites a row the tenant changed and never reactivates a row the tenant deactivated, **except where the catalogue states a law: a law row wins.** The row the tenant holds for the same role, type, emirate and regime (or the seeded row that the catalogue now calls law) becomes the law row, never weaker than the severity it had; it is versioned, audited and named in the seed report. A newer version that states a law row already held as stricter, or from another source, updates it the same way, never to a weaker severity; one that repeats it writes nothing;
- a requirement an upgrade adds for a type the tenant switched off is added **inactive** and reported. A law requirement instead switches the type on again, which is audited and reported;
- **a catalogue upgrade is a matrix write.** For every requirement row it adds or changes, the upgrade step takes the same locks, writes the version of the row's scope and emits EV-S7, in the transaction that changes the row (section 4.6). A migration that changes rows without both fails the seed test;
- **a change re-evaluates the people it touches** (section 4.6).

**Seeded per position (U-71).** A versioned seeder, run by provisioning when a tenant is set up, seeds the matrix from the research §3 table: the **baseline set** (`staff_role_id` NULL: `P-PASSPORT`, `P-RESVISA`, `P-EID`, `P-WORKPERMIT`, `P-EMPCONTRACT`, `P-HEALTHINS`, `P-MEDFIT` and `P-ILOE`, with the induction taken from the induction state, section 4.3) and the **added documents of each of the 22 positions** of that table (for example the HSE manager's `C-OHS-DM` or `C-OSHAD`, `C-NEBOSH` and `C-FIRSTAID`). A position the research says needs "none beyond baseline" (the document controller) has no role row and evaluates against the baseline. An item the research calls optional is `advisory`. The source is one versioned data file in the module (`seed/document-requirements.v1.json`), so the seeder, the tests and the demo seed read the same rows. The seeder is idempotent.

The seeded matrix is the research §3 table. Where the research says UNVERIFIED (for example individual electrician cards, DM professional competency grades, scaffolder card scheme), the row is seeded with `basis = unverified` and `severity = advisory`, so it never blocks a person on a claim nobody has confirmed.

#### `position_requirement`

Mandatory positions per party type for the chart's gap display: `party_type`, `staff_role_id`, `min_count`, `basis`, `source_ref`, `condition_note`. Seeded from the G+10 file. Examples: a main contractor needs an HSE manager (the federal rule is a qualified health and safety officer for construction employers with 100 or more workers, Ministerial Resolution 44 of 2022, **[V]** via the u.ae page cited in the research; the headcount condition is in `condition_note`), a QA/QC manager, a project manager. Positions that are market practice carry `basis = practice`.

#### `compliance_settings` (one row per tenant)

`default_alert_offsets_days int[]` (default `{90,60,30,7}`), `expired_repeat_days int` (default 7, "weekly while expired"), `status_stale_after_hours int` (default 36, section 4.5), `requirements_changed_at timestamptz NULL` (the version of the **baseline** requirement rows) and `company_requirements_changed_at timestamptz NULL` (the version of the company-document rows). Both are server-written in the same transaction as the matrix write, are never client-written and are not in the `PUT` body (section 4.6), `row_version`.

#### `org_compliance_settings` (PRV, one row per organisation)

`alert_offsets_days int[] NULL` (an organisation may set its own list: 1 to 8 values, each 1 to 365, strictly descending), `row_version`. Resolution order for an item's offsets: organisation setting, then the tenant's `document_type.default_alert_offsets_days`, then `compliance_settings.default_alert_offsets_days`.

### 2.4 People and documents (PRV)

#### `person_record`

| Column | Notes |
| --- | --- |
| `id`, `tenant_id`, `owner_org_id` | The employing organisation |
| `subject_kind` | `user` or `worker` |
| `user_id`, `worker_id` | Exactly one is set (`CHECK (num_nonnulls(user_id, worker_id) = 1` and matches `subject_kind`). Composite foreign keys to `user` and to spec 06 `worker` (the identity-light core, pulled to R1, section 14) |
| `staff_role_id` | The person's job. Drives the requirement rows |
| `emirate_profile` | `dubai`, `abu_dhabi`, `other`. Selects the profile of the requirement rows |
| `residency_regime` | `expatriate`, `uae_national`, `gcc_national`. **S3**: it is nationality in effect. It never leaves this table. Only the requirement evaluator reads it |
| `status` | `active` or `offboarded`, with `offboarded_at` (when the record was closed in the app) and `end_of_service_at` (`date`, the person's last day of service with the employer, entered by the employer). **The retention clock starts at `end_of_service_at`**, never at `offboarded_at`, so late data entry cannot shorten retention |
| `is_synthetic` | Demo marker (section 2.1) |

Unique `(tenant_id, owner_org_id, user_id)` and `(tenant_id, owner_org_id, worker_id)` where not null. A person record for a `user` is created when the user's membership is activated and the organisation has the compliance feature on (default on). A person record for a `worker` is created with the worker. The record holds no name: the name comes from `user` or `worker`.

As built (M11-2a): `number_blind_idx`, `ref` and `scan_document_id` are not there yet. There is no key for a blind index, so duplicate numbers are not checked (RULINGS §29). The database makes the record with every new worker; `staff_role_id`, `emirate_profile` and `residency_regime` are null until the holder enters them, and such a person is not assessed. A person has one current (`submitted`) document of a type, except in the `competency` and `training` domains, which may have several.

#### `person_document`

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `owner_org_id` | | |
| `ref` | text | `PDOC-<org>-<seq>` from `NumberingService.allocateNumber` (R8). Gap-free is not required |
| `person_id` | uuid | Composite FK to `person_record` |
| `document_type_id` | uuid | Must be `subject_kind = person` (`422 DOCUMENT_TYPE_NOT_APPLICABLE`) |
| `state` | text | `draft`, `submitted`, `superseded`, `archived`, `purged` (sections 3.5 and 3.7) |
| `supersedes_id` | uuid NULL | The earlier document this one renews. Same person and same type, enforced by composite FK and `CHECK` |
| `number_enc` | bytea NULL | Application-level field encryption (ADR-0005 envelope, per-tenant data key). **S3** |
| `number_mask` | text NULL | Server-computed mask (`••••1234`) for the default read. Spec 06 R-2 allows the last four characters. The full number is returned only through a reveal (section 3.4) |
| `number_blind_idx` | bytea NULL | HMAC with the per-tenant blind-index key (threat model T-15). Unique `(tenant_id, owner_org_id, document_type_id, number_blind_idx)` among non-superseded rows |
| `issue_date`, `expiry_date` | date NULL | `expiry_date` is required when the type `has_expiry` and the state leaves `draft`. A document is valid **through** its expiry date and expired from the next day |
| `issuing_body` | text NULL | Free text, 120 characters. S1 |
| `health` | boolean | Copied from the type at insert and immutable. It lets the policy and the export gate act without a join |
| `created_by_user_id` | uuid | |
| `submitted_by_user_id`, `submitted_at` | | Set on `submitted` |
| `scan_document_id` | uuid NULL | ADR-0007 `document` reference. The scan is attached through an `attachment_link` with role `person_document_scan`. The attachments pipeline scans for malware and applies the **S3** handling rules of data classification §4.1. **Private attachment path:** attachments slice 1 (#58) is class TEN and accepts only WSH record types, so it cannot hold a PRV scan. Staff and company document scans **depend on the attachments `prv_` sibling tables of attachments slice 2**, whose rows carry the parent's owner policy (`owner_org_id`, the PRV predicate). Until slice 2 ships, the document engine ships without scan upload (the document row, number and dates work, `DOCUMENT_SCAN_REQUIRED` is waived behind a feature flag in the demo seed only). **The API serves a file only through a parent the caller can read:** the attachment route resolves the parent `person_document` or `company_document` under the caller's policy, and a caller who cannot read the parent gets `404 NOT_FOUND`, never the file or its existence |

Renewal creates a new row with `supersedes_id` set. When the new row is submitted, the old row becomes `superseded` in the same transaction. History is never edited (spec 01 R-8 pattern).

#### `company_document`

Columns: `id`, `tenant_id`, `owner_org_id` (the company), `ref` (`CDOC-<org>-<seq>`), `document_type_id` (`subject_kind = company`), `scope_project_id uuid NULL` (a project-specific document such as the Dubai project insurance, a plain column and not a policy input), `state` (same set as `person_document`), `supersedes_id`, `reference_no text NULL` (S1: licence or policy number), `issuer text NULL`, `issue_date`, `expiry_date`, `expiry_source` (`own` or `organisation_licence`), `created_by_user_id`, `submitted_by_user_id`, `submitted_at`, `scan_document_id`, `is_synthetic`.

As built (M11-2a): `owner_org_id` is the organisation that holds the row and `company_org_id` is the company the document is about. They differ only for a record-only company, whose documents the main contractor holds (RULINGS §14), as for a worker. `ref` and `scan_document_id` are not there yet: record numbers belong to a project (RULINGS §5), and no private attachment table exists.

For a type with `expiry_source = organisation_licence` (the trade licence) the expiry stays owned by `organisation` (glossary C-13, spec 06 R-48): the row holds the scan and `expiry_date` is NULL, and the watchtower reads the date through the organisation read port and re-evaluates on E-05 `organisation.licence_status_changed`. No second copy of the date exists.

### 2.5 The status projections (GRT and WSH)

#### `project_person` (the R1 roster)

`id`, `tenant_id`, `project_id`, `owner_org_id` (the organisation that holds the record), `employer_org_id`, `subject_kind`, `user_id`, `worker_id` (exactly one), `from_date`, `to_date NULL`, `status` (`planned`, `active`, `ended`), `row_version`. It says "this organisation has this person on this project, in this trade" (`trade_id`, spec 01's trade list). M11-4a built it for workers, with the identity-light `worker` table (name, employer, status); the `user_id` side arrives with `person_record` (M11-2a). For a user it is created from `project_member`. For a worker the employer's HR or the main contractor's timekeeper creates it. Spec 06's R2 `deployment` extends this table (question T-4). It holds no document data and carries a person's identity, role and company only. The table class is PRV: a RESTRICTIVE `prv_owner_org` policy (`owner_org_id = app.party_org_id`) shows a row only to its holder, and within that organisation a caller also needs `worker:view`. The holder is the employer, or the main contractor for a record-only employer (RULINGS §14). A consultant or client, host or not, gets no row whatever permission it was given, only counts by trade and company (`named-people-privacy.md` §2 to §5). The organisation chart (L-046) is separate and shows only the people placed in its seats. It is not a status and holds no date beyond the assignment dates.

#### `person_induction_state` (GRT)

Class **GRT**, with the same grants as `person_site_status` (section 2.5): the employer, the host and the contracting chain. It holds a named person's induction expiry, so it is not readable by every project member. `id`, `tenant_id`, `project_id`, `employer_org_id`, `subject_kind`, `user_id`, `worker_id`, `valid_until date NULL`, `ok boolean`, `computed_at`, `row_version` (the same shape as the other GRT projections, so the allow-list of section 2.5 names exactly these columns). Written from E-35 `induction.status_changed` (spec 04 owns induction) by the four-argument overload of `refresh_person_site_status` (section 4.1), never by `pm_app`. The refresh function reads it and writes its grants. This module never reads spec 04's tables.

#### `person_site_status`

| Column | Notes |
| --- | --- |
| `id`, `tenant_id`, `project_id`, `employer_org_id` | |
| `subject_kind`, `user_id`, `worker_id` | Identifies the person to the reader without exposing `person_record` or any PRV id |
| `staff_role_id` | The role the status was computed for. A reader uses it to pick the role version (section 4.6). Not a date and not PRV: the role is already on the organisation chart |
| `status` | `cleared`, `conditional` or `blocked`. **A missing row means "not assessed" and every consumer treats it as not cleared** (fail closed) |
| `right_to_work_ok`, `insurance_ok`, `induction_ok`, `competency_ok` | `boolean NOT NULL`. A `false` value is a reason category. There is no medical category: medical fitness is part of the residence process and folds into `right_to_work` (deviation DV-2) |
| `computed_at` | `timestamptz`. The time of computation, never a document date |
| `row_version`, `created_at` | |

Unique `(tenant_id, project_id, subject_kind, user_id, worker_id)` with nulls not distinct.

#### `person_competency_flag`

`id`, `tenant_id`, `project_id`, `employer_org_id`, `subject_kind`, `user_id`, `worker_id`, `document_type_code`, `valid boolean`, `valid_until date NULL`, `computed_at`. One row per required competency type per person per project. The leader's rule: a competency certificate is shown as a valid flag and `valid_until`. Spec 04 already says permit issuers see "competency and induction validity, no ID numbers". Only types with `domain = competency` ever appear here. A `health`-flagged type never appears.

#### `org_compliance_flag`

`id`, `tenant_id`, `project_id`, `organisation_id`, `document_type_code`, `valid boolean`, `valid_until date NULL`, `computed_at`. One row per company type that the host requires of a participant of that party type (trade licence, classification, insurance, civil defence approval, utility enrolment). Insurance shows `valid` and `valid_until` only, never a premium or a limit. The U-72 mobilisation gate (R2) reads it.

#### `org_status_count` (WSH)

`id`, `tenant_id`, `project_id`, `employer_org_id uuid NULL`, `is_pool boolean`, `cleared_count`, `conditional_count`, `blocked_count`, `total_count` (all `int`), `computed_at`. It names nobody. **Rule (leader ruling, replacing cell suppression).** The headcount per employer is already public through the organisation chart, so suppressing small cells cannot hold. For a viewer without a grant on named status, a per-employer row exists **only for an employer with at least 5 people on the project** (the threshold is a planning default, tenant-configurable upward only). All smaller employers fold into **one pooled row** (`employer_org_id` NULL, `is_pool` true, labelled "other employers"), which exists **only if it holds at least 5 people**. Otherwise it is not written and nothing is shown. Cells inside a written row are exact. A `CHECK` requires `total_count >= 5` on every row. The rows are maintained by a third registered definer function, `compliance.refresh_status_counts(p_project_id uuid)`, run by a job that sets the **host organisation** as `app.party_org_id` (the host holds a grant on every named row, so it reads them all legitimately), and writes this table only. **Why the host context is deliberate:** `refresh_status_counts` asserts that `app.party_org_id` is the project's host organisation, because the host holds a grant on every named row (section 2.5) and the function counts only rows the caller could legitimately read. When the host is a consultant and the developer is not the host, the consultant is the grantee and the writer, the developer holds no grant and reads the pooled counts only. **Accepted residual:** homogeneity. A row that says 5 of 5 blocked tells the reader every person in it is blocked. This is recorded as counsel question C-6. Consultants, the PMC, the PQS, the developer (when not the host) and unrelated subcontractors read this table only.

**A count can be out of date.** A count row is current only if `computed_at` is at or after the baseline version, every role version and the newest `person_profile_version.changed_at` of the employers it counts (for the pooled row, every employer without a row of its own). Otherwise the screen shows "updating" and never presents the counts as cleared. `refresh_status_counts` counts a named status row that is itself not current in `blocked_count`, never in `cleared_count` or `conditional_count`. It takes the shared version locks (baseline, then every role in id order) before it reads, and stamps `computed_at = clock_timestamp()`. A profile change triggers a count refresh, and the hourly sweep runs one per project. A count refresh that overlaps an uncommitted profile change can show the previous count until that change's own event refreshes it. Counts never open a gate, and the hourly sweep is the backstop.

#### `person_profile_version` (TEN)

`tenant_id`, `employer_org_id`, `subject_kind`, `user_id`, `worker_id`, `changed_at`. Unique `(tenant_id, employer_org_id, subject_kind, user_id, worker_id)` with nulls not distinct. It says only that a person's profile changed, and when. It holds no role, regime, emirate profile or other personal value, so every reader of a status can read it. `pm_app` holds `SELECT` only. The one writer is the definer function `compliance.record_person_profile_change` (section 4.1).

#### Grants of a named status

`person_site_status`, `person_competency_flag` and `person_induction_state` are class GRT (ADR-0005 Amendment 2, section 4). Their rows carry the policy of that section: the project predicate plus a semi-join to `record_party_grant` for `app.party_org_id`, with `record_type` of `person_site_status`, `person_competency_flag` or `person_induction_state`. For each row the refresh function writes these grants, and nothing else writes them:

| Grantee | Role | Source of the grant |
| --- | --- | --- |
| The employing organisation | `originator` | `employer_org_id` |
| The project host's organisation | `reviewer` | The host participant of the project (consultant or project owner, L-043) |
| The organisation that contracted the employer on this project, and that organisation's own contracting parent up to the main contractor | `reviewer` | `participant.contracted_by_participant_id` of the employer's participant (spec 01 §5.5, Amendment 4). The walk follows `contracted_by` upward and **stops at the main contractor: it never includes a developer-class organisation that is not the host** (a developer that contracted the main contractor is not granted the main contractor's or any subcontractor's staff unless it is the host). A main contractor is therefore granted its own staff and its subcontractors' staff for site access control. A subcontractor is never granted another subcontractor's staff |

The grant set is recomputed on every refresh and when a participant is removed or re-contracted (the existing "removing an organisation revokes its grants in the same transaction" rule). A consultant that is not the host, the PMC, the PQS and the developer when it is not the host hold no grant, so they read counts only. A grant alone shows nothing: reading a named row also needs `compliance_status:view`, which no consultant or client role holds (RULINGS §14), so a consultant or client **host** reads counts only too. Its grant remains because `refresh_status_counts` runs in the host's context. This answers the leader's ruling on who sees a named person (B3).

**The column allow-list.** The projection tables (the five of this section, including `person_induction_state`, which may hold only `valid_until` as a date) may hold exactly the columns above. The fitness test fails the build if any other column appears, and in particular any `date` or `timestamptz` column other than `valid_until` (on `person_competency_flag` and `org_compliance_flag`), `computed_at`, `created_at` and `from_date` or `to_date` on `project_person`. This is what stops a visa expiry date from reaching a WSH table (mutation M6, section 4.4).

### 2.6 Expiry items (derived, three siblings)

All three have the same columns, so the sweep is one query shape per table.

| Column | Notes |
| --- | --- |
| `id`, `tenant_id`, `owner_org_id` | PRV adds the owner policy. WSH and CON carry `project_id` and, for CON, `contract_id NOT NULL` |
| `item_kind` | PRV: `person_document`, `company_document`. WSH: `permit`, `plant_certificate`. CON: `bond`, `insurance_policy` |
| `person_document_id`, `company_document_id` | PRV only, exactly one set, composite FK. The WSH and CON tables carry `source_ref uuid` (the other module's id, no foreign key across a module boundary) and `source_module` |
| `due_on` | date NOT NULL. The expiry date of the source, copied. For the PRV table this is the S3 date and the table is PRV |
| `validity` | `valid`, `expiring`, `expired`, `renewing` |
| `next_alert_at` | timestamptz NULL. The next offset boundary, or the next weekly repeat while expired |
| `last_alert_offset_days` | int NULL. The dedupe key with `due_on` (section 5.3) |
| `muted_by_case_id` | uuid NULL, PRV only. Set while an open PRO case names the document (section 6.5) |
| `row_version` | |

Index `(tenant_id, next_alert_at) WHERE next_alert_at IS NOT NULL` on each table. A source module writes its sibling row in the same transaction as its own record, through the registered `ExpirySource` port (section 5.1). Items about a CON record are CON, as R7 says: a bond item never sits in a WSH table.

### 2.7 PRO cases (PRV)

#### `pro_case`

| Column | Notes |
| --- | --- |
| `id`, `tenant_id`, `owner_org_id` | |
| `ref` | `PROC-<org>-<seq>`, `NumberingService.allocateNumber` |
| `subject_kind` | `person` or `company` |
| `person_id` | NULL for a company case |
| `requested_action` | `renew_residence_visa`, `renew_labour_card`, `renew_emirates_id`, `renew_health_insurance`, `renew_medical_fitness`, `renew_iloe`, `renew_driving_licence`, `renew_certificate`, `renew_trade_licence`, `renew_company_document`, `renew_passport`, `renew_person_document`, `new_application`, `cancel_document`, `correct_document`, `other` (a paper is sent as its renewal unless the company names something else; `other` needs a note) |
| `status` | `open`, `in_progress`, `submitted_to_authority`, `completed`, `blocked`, `cancelled` (section 6.3) |
| `target_date` | date. Expiry minus a processing buffer, defaulted by the server and editable |
| `initiated_by_user_id`, `assigned_pro_user_id NULL` | `NULL` means the organisation's PRO pool |
| `notes` | S1, 2,000 characters. Never an identity number |
| `closed_at`, `closed_outcome` | `completed` or `cancelled` |
| `row_version` | |

#### `pro_case_item`

`id`, `tenant_id`, `owner_org_id`, `case_id`, `person_document_id NULL`, `company_document_id NULL` (exactly one), `item_role` (`subject` or `renewal`), `added_by_user_id`, `removed_at NULL`. Composite FKs to the case and to the document, and a check that a `subject` item's document belongs to the case's person or company (`422 PRO_CASE_ITEM_SUBJECT_MISMATCH`). **The set of non-removed `subject` and `renewal` items on an open case is the access grant of A10** (section 6.4). A `renewal` item is the new pending document the PRO uploaded.

#### `pro_case_event`

Append-only (`INSERT` and `SELECT` grants only): `id`, `case_id`, `kind` (`created`, `assigned`, `status_changed`, `note`, `note_added` (a note sent with a paper the case already names), `item_added`, `item_removed`, `renewal_uploaded`, `closed`), `actor_user_id`, `from_status`, `to_status`, `note` (S1, 1,000 characters), `created_at`. This is the case timeline. A document view is an audit event, not a timeline entry.

### 2.8 The organisation chart (WSH)

#### `project_position`

`id`, `tenant_id`, `project_id`, `participant_id` (composite FK), `staff_role_id`, `department_code NULL`, `slot_label NULL` (to tell two site engineers apart), `title_en NULL`, `title_ar NULL` (overrides the role name), `sort_order`, `row_version`. One row is one seat on the chart.

#### `position_holder`

`id`, `tenant_id`, `project_id`, `position_id`, `holder_kind` (`user` or `contact`), `user_id NULL`, `contact_name NULL`, `contact_work_phone NULL`, `contact_work_email NULL` (a named person who has no account, for example an authority case officer or an owner's signatory), `valid_from`, `valid_to NULL`, `is_primary`, `contact_visibility` (`project`, `organisation`, `hidden`, default `project`), `row_version`. Exactly one of `user_id` or `contact_name`. At most one primary holder per position at a time (`422 POSITION_HOLDER_CONFLICT`). **No personal phone or personal email column exists.** Work contact fields are returned only as `contact_visibility` allows, masked server-side otherwise.

The chart holds a name, a company, a position and a work contact. It never joins `person_document` or `person_site_status`.

### 2.9 Entity relationships

```mermaid
erDiagram
    person_record ||--o{ person_document : "has"
    document_type ||--o{ person_document : "typed by"
    document_type ||--o{ company_document : "typed by"
    person_document ||--o| expiry_item : "clock"
    company_document ||--o| expiry_item : "clock"
    pro_case ||--o{ pro_case_item : "names"
    pro_case_item }o--o| person_document : "grants read of"
    person_record ||--o{ project_person : "deployed as"
    project_person ||--o| person_site_status : "projected to"
    project_position ||--o{ position_holder : "held by"
```

## 3. Classification, visibility and handling

### 3.1 Classes of data

| Data | S-class | Table class | Who reads it |
| --- | --- | --- | --- |
| Passport, Emirates ID, visa, labour card, driving licence (number and scan) | S3 | PRV | The employing organisation, by permission and reveal reason |
| Medical fitness and health insurance (number, scan, dates) | S3 with `health` | PRV | The employing organisation, and only holders of `person_document:view_health` (requested) |
| Employment contract file | S3 for the file | PRV | The employing organisation. Wage fields inside it are S4 and out of scope: a scan that contains pay terms is classified by its most sensitive content, and the upload screen warns the uploader to use the offer-letter page without pay terms where possible. Open point O-5 |
| Role certificates and training records | S1 | PRV | The employing organisation |
| Company document files | S1 | PRV | The employing organisation |
| Named person status and competency flag | Personal data, not public: S1 handling for a named person | GRT | The granted organisations only (section 3.2), with `compliance_status:view` |
| Status counts per employer, company flag | S0 within the project | WSH | Holders of `compliance_status:view_counts` (requested) |
| Organisation chart | S0 for roles and companies, S1 for work contacts | WSH | Participants, by visibility (section 7.3) |
| Wages, bank data | S4 | Not modelled here | No role holds `worker:view_wage` in R1 |

The tenant ceiling of data classification §3 applies. A `SENSITIVE` tenant blocks export of S3 unless it enables it, and a `health` document is exported only when the tenant also allows health data export (section 3.7).

### 3.2 What each party sees

**Record-only employers (L-061, RULINGS §14).** A subcontractor has no user. For such an employer the main contractor acts as the owner: it enters, holds and sees the workers' documents, under the "Employing organisation" rows below, and it manages the devices. Every other row, and the counts-only rule for the host, the client side and the consultant, is unchanged. The record-only slice moves these rights in the same change that removes the logins.

| Reader | Person or company document | Status and flags | Chart |
| --- | --- | --- | --- |
| Employing organisation: HR officer, timekeeper | Yes. Number masked by default, reveal with a reason | Yes, for its own people | Yes |
| Employing organisation: HSE manager | Competency certificates and training. Not identity, immigration or health documents | Yes | Yes |
| Employing organisation: PRO | Only the documents named on a case assigned to it, while the case is open (A10) | Own cases only | Yes |
| Employing organisation: project manager | No document. Status of its own people | Yes (originator grant) | Yes |
| Project host (consultant or client) | **No document.** | **No named person.** Counts only (`org_status_count`, counts by trade and company) and company flags (RULINGS §14) | Yes |
| Main contractor | **No document** of an employer that has a login (record-only employers: see below) | Named status of its own staff and of the staff of the subcontractors it contracted (site access control), by grant | Yes |
| Consultants that are not the host, PMC, PQS, developer when not the host | No document | **Counts only** (`org_status_count`) and company flags. No named row | Yes |
| Another guest organisation (a different subcontractor, a supplier) | Nothing | **Zero named rows.** Counts only, if it holds `compliance_status:view_counts` | Per section 7.3 |
| Host tenant administrator, platform support | **Nothing.** `tenant:admin` and `organisation:admin` carry no document permission. Support "view as" is read-only, consented and audited (ADR-0005 Amendment 2 §6), and a `SENSITIVE` ceiling forbids it | Nothing | Yes |

A caller outside the predicate gets `404 NOT_FOUND`, never `403` (R4, threat D-04). A caller who can see the record but may not do the action gets `403 FORBIDDEN`.

### 3.3 What a non-employer reads

- **`person_site_status`** (grantees only): `status` and the four category flags. A `false` category tells a reader which kind of gap exists (right to work, insurance, induction, role competency) and nothing more.
- **`person_competency_flag`:** a type, a valid flag and `valid_until`. For example "crane operator certificate: valid until 2027-02-28". It carries no certificate number.
- **Immigration documents:** only as `right_to_work_ok`. No number, no date, no document type beyond the category.
- **`org_compliance_flag`:** a company type, a valid flag and `valid_until`.
- A named status is **personal data**, so it is not visible to every project member (ruling B3). The research (§4.5) called a status S0 within the project. That holds for the counts and the company flags only. A named status names a person (`user_id` or `worker_id`) because a gate must say who, and only the granted organisations of section 2.5 read it.
- **Inference note (N3).** A grantee sees the status flip from `cleared` to `blocked`. That reveals the day a right-to-work document stopped being valid, so it lets the grantee infer the expiry day of an immigration document, even though no date is stored. This is accepted for the granted organisations, who need it for site access, and it is the reason section 2.5 limits the grant. Counsel is asked in C-2.

### 3.4 Handling rules for the S3 and `health` data

| Control | Rule |
| --- | --- |
| Storage | Application-level field encryption of `number_enc` with a per-tenant data key wrapped by the deployment's key-management port (ADR-0005, ADR-0011 provider-neutral key port). Scans are stored through ADR-0007 with the S3 handling class (encrypted at rest, malware scanned, never inline in a browser tab, `Content-Disposition: attachment`) |
| Default read | Masked. The number never reaches the browser unmasked (spec 01 §3.5) |
| Reveal | `POST .../documents/{documentId}/reveal` with a `reasonCode` from a closed list (`document_check`, `renewal_filing`, `gate_dispute`, `audit`, `other_with_note`). Needs `worker:view_identity` for S3 and `person_document:view_health` for `health` types. Returns the number and a short-lived (60 second) presigned scan URL. Every reveal writes an audit event (ids and the reason code, never the number). It is rate limited per user (default 30 an hour, a product default) |
| PRO read | The same reveal, through the case route (section 6.4). The audit event names the case |
| Logs and errors | The redaction list gains `number`, `numberEnc`, `numberMask` and the scan object keys (threat T-29). A `422` for a duplicate number says `DOCUMENT_NUMBER_DUPLICATE` and never echoes the number |
| Export | `person_document:export` (requested) plus `worker:view_identity`, audited, through ADR-0017 with a label. Exports hold masked numbers unless the caller holds both. A `health` row is excluded unless the tenant allows it |
| Offline and devices | Never stored offline (OFF-15). Never shown at a kiosk (ADR-0010 D3): a kiosk may say "document problem" and nothing more |
| AI | Excluded from AI context by default (data classification §4.1, proposed). A named status is not S0: the assistant reads it only as the asking user, through the grants of section 2.5. Counts and company flags may be used where ADR-0008 allows S0 |
| Notifications and email | An email about a staff document names no document type (for any document, not only `health`), no action, no offset, no date, no number and no person name. It is the generic line of section 5.4 with a case reference and a sign-in deep link (ADR-0015 D6). In-app rows are ids and are rendered through `describe` after a fresh authorisation check |
| Backups | Encrypted, UAE only, key held outside DBA control (T-15) |

### 3.5 Document lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft: create
    draft --> submitted: submit (scan attached)
    submitted --> superseded: a renewal is submitted
    submitted --> archived: archive (person offboarded)
    draft --> [*]: delete (never submitted)
```

| Item | Rule |
| --- | --- |
| No human check | No person verifies, returns or approves a document (L-057). One employee uploads it and enters its fields. Submitting it makes it count. The automatic check of section 3.6 only writes notes |
| Counting | A document counts toward a status category only when `state = submitted` and the validity is `valid` or `expiring`. A `draft` counts as missing. A check note never changes what counts |
| Renewal | `POST .../documents/{documentId}/renewals` creates the new `draft` with `supersedes_id`. The old document stays `submitted` and valid until the new one is submitted, so a late scan does not break the status |
| Offboarding | `person_record.status = offboarded` archives open documents after the tenant retention rule (open question O-4). The alerts stop at once |
| Number uniqueness | Per organisation, on the blind index (deviation DV-1: spec 06 R-1 says per tenant, ADR-0005 Amendment 2 §7 forces per organisation) |
| Edit after submit | A submitted document is immutable except `issuing_body`. A correction is a renewal |

### 3.6 The automatic document check

Uploading a document runs the `DocumentFieldCheck` job (L-057, RULINGS §10). It reads the attachment, compares what it finds with the entered fields (for example name, number and expiry date), and writes rows to `document_check_notes`.

| Item | Rule |
| --- | --- |
| `document_check_notes` | PRV, with the same class, owner organisation and visibility as the document it belongs to. Columns: the document, the field, the kind (`mismatch` or `not_run`), the note and the check time. No note goes to logs, events or search |
| No block | The job and its notes never change clearance, never block a write and never return a 4xx |
| Failure | A check that fails or cannot run writes a `not_run` note. It never passes in silence |
| Boundary | The extraction goes through the ADR-0008 boundary with redaction. The model's location is not a constraint (L-055 k). A tenant flagged `government` follows the same AI switch rule as review hints (RULINGS §8) |
| Audit | The note's existence is audited with identifiers only |

### 3.7 Search, indexing and AI

The documents of this design are **not indexed** in the search module in R1 (ADR-0016): S3 and PRV rows are not searchable text. A person is found by name through the normal user and worker search. Nothing in this design sends a document to a model.

### 3.8 Retention, erasure and backups

Every article-level claim about the federal personal data law (Federal Decree-Law No. 45 of 2021) is **UNVERIFIED** (research §4.5, §8: the article text returned HTTP 403, and the executive regulations may not exist). The mechanics below are designed to work whatever counsel decides, and the open points are listed for counsel in section 16.3 (C-1 to C-5).

| Step | Rule |
| --- | --- |
| Offboarding | `person_record.status = offboarded` archives every open document (`state = archived`) and stops every alert and open case item. A **retention clock** starts at **`end_of_service_at`**: `retain_until = end_of_service_at + retention period`. Offboarding requires `end_of_service_at`; it may not be in the future (`422 DOCUMENT_DATES_INVALID`). The period is a tenant setting. Product defaults, not legal values: copies of passport and Emirates ID, 1 year; other personal documents, 2 years; records linked to health and safety, **5 years floor** (see below). Counsel confirms the periods (question O-4) |
| Purge | A purge job runs daily per tenant. For each document past `retain_until` it **first checks** that every project the person was on has passed its `retention_floor_until` (ADR-0019, the maximum across those projects) and that no legal hold applies, and refuses otherwise. It then writes the erasure-ledger record (below), and deletes the scan (through the ADR-0007 purge path) and sets `number_enc`, `number_mask` and `number_blind_idx` to `NULL`. It keeps a **tombstone row**: `id`, `ref`, `person_id`, `document_type_id`, `state = 'purged'`, `purged_at`, and no S3 data. A tombstone proves a document existed and was removed. A person record past all retention is pseudonymised the same way (ADR-0005, spec 01 R-37). Purge is batched with `SKIP LOCKED`, idempotent and audited by ids |
| Legal hold | A document under legal hold (spec 01 R-16) is never purged. A hold blocks the job and is shown on the document |
| Erasure request | **Who may file:** the employing organisation's administrator or HR officer (holding `worker:offboard`), on behalf of the person or at the person's written request, which is attached to the request as a scan. A former employee has no account, so the request reaches the employer, and the tenant administrator cannot file or see it. **Scope:** `person_document` and `person_record` only. The command does **not** cover `company_document`, which is not personal data (`POST .../people/{personId}/erasure-requests`). It never deletes at once. The server lists, per document, whether it can be purged now or is retained, and the **reason** where retained: `safety_record_floor` (the 5-year floor for exposure and injury records, **[V]** on the u.ae health and safety page for establishments of 50 or more workers), `legal_hold`, or `retention_not_elapsed`, or `project_retention_floor`. Purgeable documents go in the next purge. Counsel confirms which reasons are lawful (C-5) |
| Audit log | Identifiers and hashes only (D-14, spec 01 R-37). It never holds a number, a name or a date of a document, so an erasure never edits it. A purged document leaves its audit events with ids and the hash chain intact |
| Backups | Backups are encrypted per tenant. A purged row stays in a backup until the backup expires, so backup retention is bounded (ADR-0019, PR #73, in review: the tenant data lifecycle). **Crypto-shredding is per tenant, not per person.** Destroying a tenant's wrapped data keys makes `number_enc` in every backup unreadable, but one person's data leaves backups **only when the backups that hold it expire**. It is delayed, never instant (ADR-0019 D10.4). This design adds no mechanism of its own |
| Erasure ledger and restore | **Every document purge or erasure first writes a `scope = subject` record to the ADR-0019 erasure ledger**: tenant id, an opaque subject id, execution time and the request reference, **no personal values** (ADR-0019 D10). **A restore re-applies the ledger** (ADR-0019 step 5, check C10), so a person purged after a backup does not reappear. Routine subject-scope purges run as a **separate registered retention job role** (named by ADR-0019, requested from its author), not the ADR-0019 break-glass purge role, and never as `pm_app`. The ledger's opaque subject id **is the document id**, and the tombstone keeps `person_id`. The tombstone row and the ledger record together prove the purge |
| Classification rules | The data classification retention rows (`docs/security/data-classification.md` §4.1, "Retention") apply: S3 retention period UNVERIFIED, erasure pseudonymises the business record and never edits the audit log |
| Demo | Synthetic data only. The sandbox is deleted on expiry |

A `purged` state is added to the `state` set of `person_document` and `company_document`.

## 4. The status projection function

### 4.1 Who writes the projection

The five projection tables (`person_site_status`, `person_competency_flag`, `person_induction_state`, `org_status_count` and `org_compliance_flag`) are written **only** by three registered `SECURITY DEFINER` functions (a fourth, `record_person_profile_change`, writes only `person_profile_version`): `refresh_person_site_status` (writes the first three and its `record_party_grant` rows), `refresh_org_compliance_flags` (writes `org_compliance_flag`) and `refresh_status_counts` (writes `org_status_count`). `pm_app` has `SELECT` on the five tables and **no `INSERT`, `UPDATE` or `DELETE` grant** on them (checked from `information_schema.table_privileges`). **The owner is a dedicated `NOLOGIN` role, `compliance_definer` (ruling R10), not `pm_migrator`.** Under `FORCE` row security `pm_migrator` would see no PRV rows, or would need a policy that reads across organisations. `compliance_definer` has no `LOGIN`, no `BYPASSRLS`, owns only the four functions, and holds only the grants and policies listed below. `pm_app` holds `EXECUTE` on the functions and nothing else on this role. This is the pattern of ADR-0016 condition h (PR #63): a dedicated definer role with its own tenant-only policy per table it touches. The functions read PRV rows by their own policy for this role, and **enforce the organisation themselves** from `app.party_org_id`.

```sql
CREATE FUNCTION compliance.refresh_person_site_status(p_person_id uuid, p_project_id uuid)
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id',    true), '')::uuid;
  v_org    uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  v_proj   uuid := nullif(current_setting('app.project_id',   true), '')::uuid;
BEGIN
  IF v_tenant IS NULL OR v_org IS NULL OR v_proj IS NULL OR v_proj <> p_project_id THEN
    RAISE EXCEPTION 'context mismatch' USING ERRCODE = '42501';
  END IF;
  -- 0. take the person's exclusive advisory lock, before any other lock or read (section 4.6)
  -- 1. the person must belong to the calling organisation and be on this project
  -- 2. take the shared advisory locks of the baseline version and then the role version
  --    (section 4.6), and only then evaluate the requirement rows for the role, profile and regime
  -- 3. count only state = 'submitted' and validity in ('valid','expiring')
  -- 4. upsert person_site_status (with staff_role_id) and person_competency_flag, project-scoped,
  --    with computed_at = clock_timestamp() (never now(), the transaction start), plus the
  --    record_party_grant rows of section 2.5 (org_status_count is written by refresh_status_counts)
  -- 5. write an audit event with ids and the new status only
  -- 6. emit compliance.person_site_status_changed.v1 through emitEvent when the status changed
END $$;
REVOKE ALL ON FUNCTION compliance.refresh_person_site_status(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION compliance.refresh_person_site_status(uuid, uuid) TO pm_app;

-- The four-argument overload used by the E-35 consumer. It writes person_induction_state,
-- then performs the same refresh. It is its own registered signature.
CREATE FUNCTION compliance.refresh_person_site_status(
    p_person_id uuid, p_project_id uuid, p_induction_ok boolean, p_induction_valid_until date)
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- the same context assertions as the two-argument form (tenant, party org, project equality,
  -- person belongs to the calling organisation and is on the project), then:
  -- take the person lock first, then upsert person_induction_state for (project, person) with computed_at = now(), write its
  -- record_party_grant rows, then PERFORM compliance.refresh_person_site_status(p_person_id, p_project_id)
END $$;
REVOKE ALL ON FUNCTION compliance.refresh_person_site_status(uuid, uuid, boolean, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION compliance.refresh_person_site_status(uuid, uuid, boolean, date) TO pm_app;
```

`compliance.refresh_org_compliance_flags(p_org_id uuid, p_project_id uuid)` has the same shape for company documents (it locks the company version and stamps `computed_at` the same way), and `compliance.refresh_status_counts(p_project_id uuid)` (section 2.5) maintains the counts. Neither function takes a tenant argument, and neither reads a value from a request.

`compliance.record_person_profile_change(p_person_id uuid)` has the same attributes (`SECURITY DEFINER`, owner `compliance_definer`, pinned `search_path`, `EXECUTE` for `pm_app` only, no tenant argument). The service that changes a person's `staff_role_id`, `emirate_profile`, `residency_regime` or `status` calls it **first, in the same transaction** as the change. It raises unless `app.tenant_id` and `app.party_org_id` are set and the person belongs to that organisation, takes the person's exclusive advisory lock and upserts `person_profile_version` with `changed_at = clock_timestamp()`. The old clearance therefore stops at the commit of the change, with no event needed. The function body is written out in the implementation PR and reviewed line by line, as for the other registered functions.

#### The role, its tables and its policies

| Table | Class | Read by | Written by | Policy `TO compliance_definer` |
| --- | --- | --- | --- | --- |
| `person_record`, `person_document`, `company_document`, `expiry_item` | PRV | All four functions | None | `FOR SELECT`, tenant predicate only. **No owner-organisation predicate**: the function asserts `app.party_org_id` |
| `document_type`, `document_requirement` | TEN | `refresh_person_site_status`, `refresh_org_compliance_flags` | None | `FOR SELECT`, tenant predicate |
| `staff_role`, `compliance_settings` | TEN | The three refresh functions | None | `FOR SELECT`, tenant predicate |
| `person_profile_version` | TEN | `refresh_status_counts` | `record_person_profile_change` | `FOR ALL`, tenant predicate |
| `organisation`, `participant` | TEN, WSH | All three (licence expiry, party type, `contracted_by`, the host participant) | None | `FOR SELECT`, tenant predicate, and the project predicate on `participant` |
| `project_person` | PRV | `refresh_person_site_status`, `refresh_status_counts` | None | `FOR SELECT`, tenant and project predicates |
| `person_induction_state` | GRT | `refresh_person_site_status` | `refresh_person_site_status` | `FOR ALL`, tenant and project predicates |
| `person_site_status`, `person_competency_flag` | GRT | `refresh_person_site_status`, `refresh_status_counts` | `refresh_person_site_status` | `FOR ALL`, tenant and project predicates |
| `org_compliance_flag` | WSH | `refresh_org_compliance_flags` | `refresh_org_compliance_flags` | `FOR ALL`, tenant and project predicates |
| `org_status_count` | WSH | `refresh_status_counts` | `refresh_status_counts` | `FOR ALL`, tenant and project predicates |
| `record_party_grant` | WSH | `refresh_person_site_status` | `refresh_person_site_status` | `FOR ALL`, tenant and project predicates, restricted by the function to the three record types |

The tenant and project values are read from the transaction settings (`app.tenant_id`, `app.project_id`), as in every other policy. The existing restrictive policies of the tables are declared `TO pm_app` so they do not apply to this role, and the new policies are permissive and apply to nothing else. `compliance_definer` holds `SELECT` on the read tables and `SELECT, INSERT, UPDATE, DELETE` on the written tables, and no other grant. The role never reads a table outside this list. The policies and grants go in the fitness registry (section 4.4).

### 4.2 Who calls it, and when

The caller of the refresh functions is a **status-refresh consumer** (ADR-0013 consumer) and the expiry sweep, never an HTTP handler. The consumer sets the three variables from the **event or row it is processing**, never from a request, then calls the function:

1. A document write (create, submit, renew, archive, expiry transition) commits and emits E-50 `person_document.status_changed.v1` through the outbox in the same transaction.
2. The consumer reads the person's `project_person` rows (it must set the project variable per project, so it loops: one transaction per project) and calls `refresh_person_site_status(person, project)` in each.
3. The E-35 consumer calls `refresh_person_site_status(person, project, induction_ok, induction_valid_until)`, whose optional third and fourth arguments carry the induction state. The function writes `person_induction_state` and recomputes in one call. `pm_app` cannot write the table directly.
4. A new `project_person` row calls it once for the new project.
5. The sweep (section 5) drives time-based changes through the same consumer.
6. A change to the requirement matrix drives a re-evaluation of the people it touches through the same function (section 4.6).
7. A change to a person's `staff_role_id`, `emirate_profile`, `residency_regime` or `status` calls `record_person_profile_change` in its own transaction, which stops the old clearance at once, and commits EV-S8 `compliance.person_profile_changed.v1` with it. The consumer then calls the refresh for each of the person's projects, and after that runs `refresh_status_counts` for each project in a separate transaction under the host. EV-S8 only speeds the recompute. A lost EV-S8 leaves the person not current, never cleared.
8. The hourly sweep also queues a refresh for every status row that is not current, and runs `refresh_status_counts` for each project. This recovers a lost EV-S7 or EV-S8.

**Latency and fail-closed behaviour.** The target is a refresh within 5 seconds at p95 (a planning default, to be measured in slice 6). A downgrade matters most. A consumer that cannot refresh keeps retrying with the ADR-0013 backoff, and every reader sees `computedAt`: a consumer that gates access treats a row as not cleared when it is older than `compliance_settings.status_stale_after_hours` (default 36) or is not current against its requirement and profile versions (section 4.6). R1 has no gating consumer, so the dashboard shows the age.

### 4.3 The evaluation rule

For a person on a project, take the requirement rows for the baseline, the person's role, the person's `emirate_profile` and `residency_regime`. Group by `status_category`.

| Result | Rule |
| --- | --- |
| Category flag `false` | Any `blocking` requirement of that category with no submitted, unexpired document |
| `competency_ok` | `true` when every `blocking` or `conditional` competency requirement is met |
| `induction_ok` | From `person_induction_state.ok`. No row means `false` |
| `blocked` | Any of `right_to_work_ok`, `insurance_ok`, `induction_ok` is `false`, or a `blocking` competency is not met |
| `conditional` | Not blocked, and a `conditional` competency is unmet, or a **competency certificate is within its alert window** |
| `cleared` | Neither of the above |

An offboarded person is `blocked`. A gate also requires an `active` `project_person` row.

An immigration or insurance document nearing expiry does **not** make the status `conditional` (SD-5). A competency certificate nearing expiry does, because its `valid_until` is visible by rule.

`person_competency_flag.valid` is true when a submitted document of the type exists and today is on or before `expiry_date` (or the type has no expiry). Edge: on the expiry date the document is valid. On the next day it is expired.

### 4.4 Fitness-registry entry and mutation tests

**Registry entry** (the reviewed allow-list of `rls-fitness.ts`):

| Field | Value |
| --- | --- |
| Function | `compliance.refresh_person_site_status(uuid, uuid)` and its overload `compliance.refresh_person_site_status(uuid, uuid, boolean, date)` (each registered by its full signature, each with its own `REVOKE` from `PUBLIC` and `GRANT` to `pm_app`), `compliance.refresh_org_compliance_flags(uuid, uuid)` and `compliance.refresh_status_counts(uuid)` |
| Reason | The only writers of the status projections (GRT, WSH) and of their `record_party_grant` rows. They read PRV documents as the employing organisation and write project-scoped rows, which no single session context allows |
| Conditions | `SECURITY DEFINER`, owner the dedicated `NOLOGIN` role `compliance_definer` (no `BYPASSRLS`, no `LOGIN`), `search_path = pg_catalog, pg_temp`, `EXECUTE` revoked from `PUBLIC` and granted to `pm_app`, no tenant argument, raises when `app.party_org_id` or `app.project_id` does not match, returns `void`, audits and emits in the same transaction |
| Table checks | Registry classes: `person_site_status`, `person_competency_flag` and `person_induction_state` GRT, `org_status_count` and `org_compliance_flag` WSH. `pm_app` holds `SELECT` only on all five and no write grant on `record_party_grant` rows of these record types. The grant policy references `app.party_org_id`. The column allow-list of section 2.5 holds. No policy contains `OR`. The function maps `record_type` through a fixed allow-list of these three types |
| Scope | The three refresh functions and `record_person_profile_change` are the only `SECURITY DEFINER` functions of this design. The PRO case grant (A10) is enforced in the policy service and a query helper, with no definer function |

**Mutation tests.** Each mutation is applied to the function or its migration, and the named test must then fail. A mutation that survives is a test gap and blocks the merge.

| # | Mutation | Test that must fail |
| --- | --- | --- |
| M1 | Remove the `app.party_org_id` assertion and the person-belongs-to-caller check | A caller in organisation B calls the function for organisation A's person and the call must raise |
| M2 | Remove `v_proj <> p_project_id` | A call with a mismatched project must raise and write nothing |
| M3 | Treat a missing required document as present | A person with no valid residence document must be `blocked` |
| M4 | Treat `expiry_date = today` as expired, and `expiry_date = today - 1` as valid | Boundary tests on both sides of the expiry date |
| M5 | Drop the `state = 'submitted'` filter | A `draft` document must not satisfy a requirement |
| M6 | Add a date column (for example `expires_on`) to `person_site_status` | The column allow-list test fails the build |
| M7 | Grant `INSERT` or `UPDATE` on a projection table to `pm_app` | The grants test fails |
| M8 | Remove the `search_path` pin | The definer fitness test fails |
| M9 | Let an immigration near-expiry set `conditional` | The test "visa expires in 20 days: still `cleared`, other parties see no change" fails |
| M10 | Write `person_competency_flag` rows for a `health` type or an `identity` type | The test "only competency-domain types appear" fails |
| M11 | Skip the audit write | The test "a status change leaves one audit event with ids only" fails |
| M12 | Write a grant for an organisation other than the employer, the host and the contracting chain | The test "an unrelated subcontractor, a non-host consultant and the PMC read zero named rows, by id and by list" fails |
| M13 | Drop the revocation of grants when a participant is removed or re-contracted | The test "a removed main contractor reads no named row" fails |
| M14 | Make `org_status_count` carry a name or an id of a person | The column allow-list test fails |
| M15 | Write a row for an employer with fewer than 5 people, or relax the `CHECK` | The test "a raw `SELECT` on `org_status_count` as a non-grantee never shows a row with `total_count` below 5" fails |
| M16 | Show a small employer on its own row, or write a pooled row below 5, or leave a small employer out of the pool | The test "for employers of 1, 2, 3, 4, 5 and 6 people, a non-grantee's raw read never reveals a count for an employer under 5, and the pooled row exists only at 5 or more" fails |
| M17 | Make `person_induction_state` WSH, or write its grants for an organisation outside the chain | The test "an unrelated subcontractor reads zero `person_induction_state` rows, by id and by list" fails |
| M18 | Grant `compliance_definer` `BYPASSRLS`, drop the tenant predicate from any of its policies, add an owner-organisation `OR`-free widening, or let it read a table outside the section 4.1 list | The fitness test (registry of the role's policies and grants, ADR-0016 condition h pattern) fails |
| M19 | Remove the parent-readable check from the attachment route for staff and company document scans | AC-SD-31: a user of another organisation, the HSE manager (for a visa scan) and a status grantee must each get `404` for the scan, and the test fails when the check is removed |
| M20 | Remove the context assertions, the person-belongs-to-caller check or the `REVOKE` and `GRANT` from the four-argument overload of `refresh_person_site_status` | The tests of M1 and M2 repeated against the overload, and the definer fitness test that checks `EXECUTE` per signature, fail |
| M21 | Remove the person lock from the refresh or from `record_person_profile_change` | AC-SD-44 |
| M22 | Drop the `record_person_profile_change` call from a profile write, or drop the profile version from the current rule | AC-SD-45 |
| M23 | Count a status row that is not current as `cleared`, or ignore the versions when reading a count | AC-SD-47 |
| M24 | Drop the `record_person_profile_change` call from offboarding, or let an offboarded person evaluate as anything but `blocked` | AC-SD-48 |
| M25 | Let a gate clear a person without an `active` `project_person` row | AC-SD-49 |

**Other tests for this section.** Two-tenant isolation. A grantee reads the status of a subcontractor's person and gets no PRV row, by id or by list. A tenant administrator reads zero `person_document` rows. A direct `SELECT` on `person_document` by a user of another organisation returns zero rows. The member of a different subcontractor reads no flag of the first one's staff when the project predicate and the `compliance_status:view` rule say so.

### 4.5 Why a function and not a trigger

A trigger on `person_document` would run in the writer's context, which holds one project variable, so it could not write a person's status on every project at once. It would also give a document write the power to write WSH rows. The function is called by one consumer that sets each context from a trusted row, and it is the only thing that can write the projection. The alternative of letting the consumer write the tables as `pm_app` was rejected: any later bug in any handler could then write a `cleared` status. Question T-1 asks the leader to confirm.

### 4.6 When the matrix changes (U-71)

A person's status depends on two inputs: the documents and the matrix. Sections 4.1 to 4.3 react to documents and to time. This section reacts to the matrix. Without it, editing a requirement would change nothing until each person's next document write, and the statuses other parties read would be wrong.

**Requirement versions.** There is one version per role and one for the baseline, so a change for one role says nothing about the status of people in other roles.

| Scope of the changed row | Version written | Applies to |
| --- | --- | --- |
| A role (`staff_role_id` set) | `staff_role.requirements_changed_at` | The people with that role |
| Baseline (role NULL, a person document) | `compliance_settings.requirements_changed_at` | Every person |
| A company document type | `compliance_settings.company_requirements_changed_at` | `org_compliance_flag` rows only, never a person |

A write that moves a row between scopes writes the version of both. A person's status is **current** when `computedAt` is at or after the newest of: the baseline version, the version of the role in the row's `staff_role_id`, and the person's `person_profile_version.changed_at`. A NULL or missing version means never changed and is ignored. An `org_compliance_flag` row is current against the company version by the same rule. A competency flag follows the current or not current state of its person's status row.

**Locks.** Timestamps alone would race. A refresh could read the old matrix, or a person's old role, and write after a newer change with a later time. Two kinds of transaction advisory lock stop this, in separate key namespaces:

- **The person lock**, exclusive, on `(tenant, person)`. Every refresh and every profile write takes it before any other lock or read, and holds it to commit. So a refresh that read the old role has committed before the change can, and no refresh can write an old role after it.
- **The version lock** on `(tenant, scope)`: exclusive for a matrix write, shared for a refresh before it reads the requirement rows.

**Lock order:** person locks in ascending person id, then the baseline version, then role versions in ascending id. A matrix write takes only version locks, a profile write only person locks, a count refresh only version locks, and a person refresh takes both in that order. Every transaction acquires in one total order, so no cycle of waits can form. Each side reads `clock_timestamp()` only after it holds its locks.

A transaction that refreshes a page of people holds **one role**. The consumer takes all the page's person locks first, in ascending id, then reads their roles again. It leaves out a person who has moved to another role, whom EV-S8 recomputes, and only then calls the function for the rest.

**Steps.**

1. A write to `document_requirement` (add, change severity or scope, deactivate) commits in one transaction with: the row, the new version of its scope (below), the audit entry `compliance.requirement_changed` and the outbox event EV-S7 `compliance.requirement_changed.v1` (section 10).
2. The consumer `requirement-reevaluation` (an ADR-0013 consumer, never an HTTP handler) reads the changed row. A row with a `staff_role_id` touches the people with that role. A baseline row (role NULL) touches every person. A row whose type is a company document touches the organisations (`refresh_org_compliance_flags`) and no person. Then it lists the organisations that hold affected people and, for each, the projects they are on (`project_person`).
3. For each (organisation, project, role) it opens **one transaction** per keyset page of up to 200 people in ascending id (locks as above), sets the three variables from the organisation and project rows (never from a request, section 4.2), and calls `refresh_person_site_status(person, project)` for each. It does **not** refresh counts here. It checkpoints `(eventId, organisationId, projectId, staffRoleId, lastPersonId)`, so a crashed run resumes where it stopped. After all employers are done, it calls `refresh_status_counts(project)` once per project, in a separate transaction with the **host** organisation as `app.party_org_id` (section 2.5).
4. The function recomputes from the current rows, so the run is **idempotent**. A redelivered event, or a second edit during a run, ends in the state of the newest matrix.

**Before the consumer exists** (slices before SD-4b) matrix writes answer `pending`: nothing is queued. When the consumer ships it **catches up from the version stamps** (every person or company whose status is older than the version that applies to it), not from old EV-S7 events, which may no longer be retained. **Where a law row and an advisory row both apply to one person for one type, the strictest severity wins**; the evaluation never picks by row order.

**What a change does to a person.**

| Change | Effect on a person the row applies to |
| --- | --- |
| A `blocking` row is added, or a row is raised to `blocking` | `cleared` or `conditional` becomes `blocked` when the document is missing or expired. Unchanged when it is held and valid |
| A row is added or raised to `conditional` | `cleared` becomes `conditional` when the document is missing. A `blocked` person stays `blocked` |
| A row is lowered to `conditional` or `advisory`, or deactivated | `blocked` becomes `conditional` or `cleared` when that row was the only unmet requirement. A person with another unmet row keeps the worse status |
| `emirate_profile` or `applies_to_regime` of a row changes | People move into or out of the row's scope, and their status follows |

`cleared` is the compliant state. A status change emits EV-S4, and the planner tells the owning organisation (`compliance.person_blocked` for a newly blocked person). A move to `cleared` sends nothing.

**The window between a change and the recompute fails closed.** A matrix edit or a profile change stops the old clearance in its own transaction, because the new version is committed with it. Until the recompute reaches the person, the status is not current. The status read returns `computedAt`, `requirementsChangedAt` (the newest version that applies to that person) and `notCurrentReason` (`profile_changed`, `requirements_changed` or `stale`). A gate treats a row that is not current as **not cleared**, and the screens show "updating" with the reason. A person the change does not touch stays current and keeps their clearance. A relaxation leaves a person held a little longer, which is the safe direction.

**Target and gate procedure.** A person is current again within 5 seconds at p95 after a profile change, and within the full-run target below after a matrix edit (planning defaults). A lost event is recovered by the next hourly sweep. While a person shows "updating", the gate officer does not admit them on the system's status. The officer reads it again, and after 5 minutes (a planning default) calls the employer's HR or the main contractor's HSE manager, who apply the site's manual access procedure. The system records no override.

**Failure, scale and observability.** A failed page is retried with the ADR-0013 backoff, and the run is resumable. The target is a full run over 5,000 people within 60 seconds at p95 (a planning default, measured in slice SD-4). Metrics: `requirement_reevaluation_duration_seconds`, `requirement_reevaluation_people_total{outcome}` (`unchanged`, `blocked`, `conditional`, `cleared`) the gauge `requirement_reevaluation_pending` and the gauge `person_status_not_current` (alert when a row stays not current for more than 5 minutes). The run ends with the audit entry `compliance.requirement_reevaluation_completed`, which holds the counts and the event id and no name. Section 15.3 has the runbook line.

## 5. The expiry watchtower (U-69)

### 5.1 Parts

| Part | What it is |
| --- | --- |
| `ExpirySource` port | Each owning module registers a source: `kind`, the class of its items (`prv`, `wsh`, `con`), `describe(refs[], viewer)` (the S0 presentation, or `null` when the viewer may not see the item) and `recipients(item)` (a pure function over the item). A source writes its sibling row in the same transaction as its own record. Registered at boot, validated at startup: a duplicate `kind`, a missing `describe` or a `con` source without `recipientsFrom: contract_party` fails startup (the ADR-0015 D1 pattern) |
| Sources in R1 | `person_document` and `company_document` (this module), `permit` (spec 02, which already tracks permit expiry, glossary C-4). Plant certificates (spec 06 E-59) and bonds and insurance (spec 05) register when their modules ship. The watchtower holds no copy of their data beyond `due_on`, the validity and the alert state |
| Clock | A pure function `computeAlertSchedule(dueOn, offsets, repeatDays, today)` in `modules/compliance/watchtower/clock.ts`. It returns the validity and the next alert instant. Property tests cover boundaries, unsorted offsets, offsets longer than the validity, and repeat while expired |
| Sweep | One repeatable job per tenant, hourly (BullMQ, ADR-0004), `expiry.sweep`. It claims due rows with `FOR UPDATE SKIP LOCKED` in batches of 200 per table. The PRV table is swept organisation by organisation with the three variables set from the organisation row, the way data backfills run (ADR-0005 Amendment 2 §6). The WSH table is swept per project, the CON table per contract membership |
| Alert event | The sweep writes the new `validity`, `next_alert_at` and `last_alert_offset_days` and emits `compliance.expiry_alert_due.v1` through the outbox in the same transaction (section 10) |
| Planner | ADR-0015 turns the event into notifications. This module registers the types and the recipient resolver (section 5.4) |
| Calendar read | `expiry_item_view` plus `describe`, behind `GET .../expiry-watch` (section 8) |

### 5.2 Offsets

`computeAlertSchedule` reads the resolved offsets of section 2.3, for example `{90, 60, 30, 7}`, an alert on the expiry date, and `expired_repeat_days` after expiry. **These are app defaults** that the tenant and the organisation edit. They are not legal deadlines. The only text the research found on timing is "renewal allowed up to six months before expiry" for the Emirates ID (**SN**, the u.ae page was unreachable on re-check, UNVERIFIED), which is a permission and not a deadline. The system never states a statutory renewal deadline unless a verified rule-pack entry provides one.

### 5.3 Idempotency

A paper whose cancellation the PRO has completed is chased no more (`requested_action = cancel_document`, case `completed`, the paper still a subject of it). Asking for the cancellation or giving it up changes nothing.

An alert is identified by `(item, due_on, offset)`. `last_alert_offset_days` and `due_on` together make a repeated sweep a no-op. A renewal changes `due_on`, which restarts the schedule. A redelivered outbox event creates one notification (ADR-0013 inbox dedupe plus the ADR-0015 unique key). An item with no expiry has no row.

### 5.4 Recipients and notification types

Registered with `registerNotificationType` (ADR-0015 D1). Every `paramsSchema` carries S0 values only.

| Type key | Class | Recipients | In-app params (`params`) | Email params (`emailParams`) |
| --- | --- | --- | --- | --- |
| `compliance.document_expiring` | `deadline` | Members of the owning organisation who hold the type's permission and whose organisation role is in `document_type.alert_audience` | `offsetDays`, `itemKind`, a type label only when the type is not `health` | none |
| `compliance.document_expired` | `deadline` | The same members. The PRO pool receives a **separate** row of type `compliance.pro_action_needed` | As above | none |
| `compliance.pro_action_needed` | `assignment` | The organisation's PRO pool, planned only when the expired document is named on an open case or the organisation has set a PRO pool and the item is in the PRO's `alert_audience` (the explicit rule that lets it plan) | `caseRef` if a case exists. **No type, no action** | none |
| `compliance.pro_case_assigned` | `assignment` | The assigned PRO, or the PRO pool | `caseRef` | `caseRef` |
| `compliance.pro_case_status_changed` | `outcome` | The initiator | `caseRef`, `status` | `caseRef` |
| `compliance.person_blocked` | `deadline` | Members of the owning organisation only. For a record-only employer's people these are the main contractor's members, because it acts as owner (RULINGS §14) | `statusCode` only. The person's name is rendered in-app by `describe` after the check | none |
| `compliance.chart_gap` | `activity` | The host project manager and the participant's administrator | `roleCode`, `participantRef` | none |

`class` is the ADR-0015 class. An alert on a document is `deadline` (in-app locked on, email default on). **Email rules (leader ruling B1).** An email about a staff document is the generic line "You have a compliance item to review", a case reference where a case exists, and a sign-in deep link (ADR-0015 D6, no magic links). The document type, the offset, the requested action and the target date stay in-app only. Each email-rendered type therefore declares an `emailParams` set that holds none of them (the table above: empty, or `caseRef` only. `status` is never an email parameter), and the registry refuses a type whose `emailParams` accepts a field marked S1 or above. The hostile-fixture template test renders every type and fails if a type label, action, offset or date appears in an email body or subject. Staff alerts never reach another organisation. The planner's plan-time check runs `canView` per recipient, so a user who lost the permission after the event gets nothing.

A notification for an expiring document of a person goes to the people who handle it, **not to the person**, unless the person is a user with an account and the organisation setting `notify_subject` is on (default off, because some employers do not want staff to see a renewal queue they have not started). Question O-6.

### 5.5 Fines, grace periods and cost of delay

None of these are in code. They are rule-pack entries (ADR-0006) resolved by `RulePack.resolve(key, date)`, each with an official source URL and a verified date. The PRO case shows a "cost of delay" line only when the entry exists and is verified. Otherwise it shows "rule not verified". In a production context an unverified pack refuses to resolve (`RULE_PACK_UNVERIFIED`, ADR-0006). The proposed keys, with the research's evidence tag for the figure that would seed them:

| Proposed key | Candidate fact | Tag in the research |
| --- | --- | --- |
| `labour.expiry.alert_days` | 90, 60, 30 (spec 06 BP-8.1.2 default) | Product default |
| `fine.emirates_id.late_renewal` | AED 20 a day after a month, capped at AED 1,000 | **SN** (secondary sources). The u.ae Emirates ID page the research cites was unreachable on re-check, so this is UNVERIFIED against a primary page |
| `fine.work_permit.late` | AED 200 a month, capped at AED 2,000, since Cabinet Resolution No. 21 of 2020 | **SN**. An older 2017 report says AED 100 a day. UNVERIFIED which is current |
| `fine.iloe.not_subscribed` and `fine.iloe.unpaid` | AED 400 and AED 200 | **[V]** on the dubai.ae ILOE page only. The u.ae page differs and is not used |
| `fine.residence_visa.overstay` and its grace | AED 50 a day after a grace of 10, 30 or 60 days | **SN**, sources disagree. UNVERIFIED |
| `fine.trade_licence.late` | AED 200 to 250 a month, grace not codified | **SN**. Free zones differ |

The rule-pack seed for this design ships with only the **[V]** entries marked verified. The rest are seeded unverified, or not at all.

### 5.6 Failure handling

| Failure | Behaviour |
| --- | --- |
| Sweep job crashes mid-batch | The claim transaction rolls back. Rows are claimed again on the next run. No alert is lost and none is duplicated (section 5.3) |
| The planner is down | The outbox holds the events (ADR-0013). Items keep their state. Nothing is dropped |
| A source module is not deployed | Its items are simply absent from the view. No error |
| The sweep falls behind | A metric `expiry_sweep_lag_seconds` per tenant. An alert fires above 2 hours (a planning default) |
| An `expiry_item` row is orphaned | A nightly reconciliation compares items against sources and repairs, reporting a count. It never deletes a source |

### 5.7 Observability

Metrics (low cardinality, no personal data in labels): `expiry_alerts_emitted_total{kind,offset_bucket}`, `expiry_sweep_duration_seconds`, `expiry_sweep_lag_seconds`, `person_status_refresh_total{result}`, `person_status_refresh_lag_seconds`, `pro_cases_open{status}`. Logs carry ids and counts only. A trace span names the module and the item kind and never an id of a person. Section 15 lists the troubleshooting runbook entries.

## 6. The PRO case (U-63)

### 6.1 The role

A **company-level `pro` role** (permission scope `organisation`, not project). It is distinct from spec 01's "permits liaison (PRO)" role, which handles project permits and NOCs for spec 02 and holds `noc:*` strings. To avoid a clash in the UI and in the catalogue this design asks that spec 01 rename the existing role to **Permits liaison** everywhere and reserve **PRO** for the company-level role (research §5, finding 5). The `pro` role holds `pro_case:view`, `pro_case:process`, `company_document:view` and `person_document:view` **only through A10** (section 6.4). It holds no standing document permission, no `worker:view_identity` and no project access.

An organisation may have several PROs, a pool. Members are users of the organisation with the `pro` role, assigned by the organisation's administrator through an organisation-scoped role assignment (a spec 01 change, section 14). An organisation with no PRO sees the "Share with PRO" button disabled with a message to ask its administrator to assign one.

### 6.2 The "Share with PRO" button

On a document row (or on a person's page for several rows at once):

1. The HR officer, timekeeper, HSE manager or project manager (any holder of `pro_case:create`) clicks **Share with PRO**.
2. `POST /v1/organisations/{organisationId}/people/{personId}/documents/{documentId}/share-with-pro` with a `requestedAction` (defaulted from the document type), an optional `targetDate`, and a note. It needs an `Idempotency-Key`.
3. The server finds an open case for the same person and `requestedAction`. If one exists it adds the document to it and returns it (`200`). Otherwise it creates a case (`201`) with the document as a `subject` item and the target date defaulted to the expiry date minus the case buffer (default 14 days, a planning default).
4. **Linked documents are suggested, not added silently.** A health insurance lapse blocks the work permit (MOHRE guidance of 27 October 2026, **VS**, via the research §4.1), so the response lists the person's other documents that are `expiring` or `expired` as `suggestedItems`, and the screen offers to add them. The user decides.
5. The planner notifies the PRO pool or the assigned PRO (`compliance.pro_case_assigned`).

A company document shares the same way: `POST /v1/organisations/{organisationId}/company-documents/{documentId}/share-with-pro`.

### 6.3 Case lifecycle

```mermaid
stateDiagram-v2
    [*] --> open: share with PRO
    open --> in_progress: PRO starts
    in_progress --> submitted_to_authority: PRO records the filing
    submitted_to_authority --> completed: PRO attaches the renewal
    in_progress --> completed: PRO attaches the renewal
    open --> blocked: PRO blocks (reason)
    in_progress --> blocked: PRO blocks (reason)
    submitted_to_authority --> blocked: PRO blocks (reason)
    blocked --> in_progress: PRO resumes
    open --> cancelled: initiator or admin cancels
    in_progress --> cancelled: initiator or admin cancels
    blocked --> cancelled: initiator or admin cancels
    completed --> [*]
    cancelled --> [*]
```

| Transition | Who | Rules |
| --- | --- | --- |
| start | The assigned PRO, or any PRO of the pool (it then assigns itself) | Needs at least one item (`422 PRO_CASE_NO_ITEMS`) |
| submit to authority | The assigned PRO | A recording of what the PRO did outside the platform. **Nothing is sent to any authority.** The note is free text with no number |
| block | The assigned PRO | A reason is required. The initiator is notified |
| complete | The assigned PRO | For `renew_*` actions a `renewal` item is required (`422 PRO_RENEWAL_MISSING`). Completion closes the case and ends A10 access. The alert clears when the renewal is submitted, not at completion (section 6.5) |
| cancel | The initiator, or a holder of `pro_case:assign` | A reason is required |
| reassign | A holder of `pro_case:assign` | The target must hold the `pro` role (`422 PRO_ROLE_REQUIRED`) |

A case in `completed` or `cancelled` accepts no change (`422 PRO_CASE_NOT_OPEN`). `row_version` and `If-Match` guard every transition. Every transition writes a `pro_case_event`, an audit event and an outbox event.

### 6.4 The case grant (A10)

**A10 "case grant".** The principal may act on a record only when it is named by a non-removed `pro_case_item` on a case that is `open`, `in_progress`, `submitted_to_authority` or `blocked`, **assigned to the principal or unassigned and in the principal's organisation**. It is enforced in the policy service and in one shared query helper `readableForCase(principal)`, used by every PRO read path, with a generated test per route. Because the PRO is in the same organisation as the documents, row-level security already passes. A10 is the layer that narrows the PRO from "the whole organisation" to "the named documents".

- The PRO reads a named document through `GET /v1/organisations/{organisationId}/pro-cases/{caseId}/items/{itemId}/document` and the case reveal route. A document that is not on an open case of the principal is a `404 NOT_FOUND`.
- **The grant ends when the case closes.** The access predicate reads the case status at request time, so there is no cleanup job to forget. Removing an item ends access to that document at once. Both are tested (section 15).
- Every PRO view is audited with the case id.
- A `health` document in a case additionally needs `person_document:view_health` on the PRO's role. By default the PRO role does not hold it, so health documents are processed by HR (question O-7).
- The PRO may upload a **renewal**. It creates a `draft` `person_document` with `supersedes_id` and a `renewal` item. The PRO holds `person_document:create` only through A10 and only for a document named on its case. It counts once submitted (section 3.5).

### 6.5 Alerts while a case is open

An open case that names a document sets `muted_by_case_id` on its `expiry_item`, so the weekly repeat stops while someone is working. The mute lifts when the case becomes `blocked`, is `cancelled`, or passes its `target_date` without completing, and the alert resumes. When the renewal is submitted the `expiry_item` moves to the new document's date and the schedule restarts.

### 6.6 PRO inbox

`GET /v1/organisations/{organisationId}/pro-cases` lists cases of the caller's organisation, filtered by status, assignee (`me`, `pool`), `dueBefore` and `requestedAction`. It sorts by `target_date`. Each row shows the case reference, the action, the status, the target date, a person label rendered by `describe` for authorised readers, and the number of days to the target. Cases also appear in **My Work** as module-sourced tasks published through E-03 (SD-10). A status change refreshes the signal over SSE (ADR-0015).

### 6.7 Email, later

When email arrives it is an ADR-0015 notification email for the type `compliance.pro_case_assigned`: the generic line, a case reference and a **deep link that needs sign-in**. The action and the target date stay in-app. It carries no document, no number and no person name (ADR-0015 D6). A PRO who has no account, such as an outside typing centre, would receive a case-scoped link built on the U-08 portal link service (spec 02: token stored as a hash, expiry default 14 days, hard maximum 90, revocable, rate limited, audited, neutral page for every failure), limited to the items of one case and to a view-and-upload action. That is a later release and needs its own design. R1 stores no PRO email address of its own: a PRO is a user, and the user's address is the one the identity provider holds.

### 6.8 Cost of delay

The case screen shows the days to the target date and, where a verified rule-pack entry exists, the cost of delay of section 5.5. Without one it shows "rule not verified". It never invents a figure.

## 7. The project organisation chart (U-61)

### 7.1 What it is

A tree of the project's organisations and the people in the seats, built at read time from `participant`, `project_position`, `position_holder` and the `user` directory. It adds nothing from documents. It is the owner's "who is the owner, who is the consultant, who is the person from every department" chart.

```mermaid
flowchart TD
    P[Project] --> D[Developer: project director, development manager]
    P --> M[PMC: project manager, planning engineer]
    P --> L[Lead consultant: principal, project architect]
    L --> S[Design sub-consultants: structural, MEP]
    P --> R[Supervision consultant: resident engineer, inspectors]
    P --> C[Main contractor: project manager, HSE manager, QA/QC manager]
    C --> N[Subcontractors: PM, engineer, HSE officer]
    P --> A[Authorities, record-only: named case officer]
```

### 7.2 How seats are made

- A project manager (`position:create`: the host's, or the participant's own for its own seats) opens **Positions** and adds a seat from `staff_role`, optionally with a department and a slot label. The system **suggests** a default set of seats for each party type from `position_requirement` and the G+10 research (the main contractor's key positions, the consultant's supervision team) and marks them `suggested` until confirmed. Nothing is created without a person confirming.
- A seat is held by a user (from the participant's `project_member` list) or by a named contact with a work phone and work email, which is how an owner's signatory or an authority's case officer appears (authorities never log in, L-040). A seat can have one primary holder and, over time, a history (`valid_from`, `valid_to`), so a handover of a role is visible.
- A user holding a seat is **not** thereby given any permission. The chart is a directory, not a role assignment. The responsibility matrix (U-39) and routing are separate features.

### 7.3 Who sees whom

The chart follows the **participant visibility rules** of spec 01 §3.7 and PARTIES.md, with one addition for work contacts:

- A caller sees the chart of a project it is a participant of, within `org_chart:view` (granted to every login party type in the baseline, spec 01 §3.3.1).
- Every participant appears with its party type and legal name. A **record-only** participant (authority, insurer, bonding bank) appears, because the chart's purpose is to show who is involved. Its named contacts appear as the participant's host recorded them.
- A subcontractor's own seats are visible up the chain (site status, L-039) and to the other participants of the project that may see the participant. Which participant types may see which is the visibility matrix of PARTIES.md. This design adds **no new visibility rule**. If PARTIES.md lets a domestic subcontractor see another domestic subcontractor's name, the chart shows it. Open question L-3 asks whether the chart needs a narrower rule for subcontractors under different main contractors.
- Work phone and work email follow `contact_visibility`. The default `project` shows them to every participant who can see the seat. A holder or an administrator may narrow them to `organisation` or `hidden`.
- **The chart never shows a person's documents, status or number of documents.** A fitness test asserts that the chart's read model has no join to any PRV or projection table.

### 7.4 Vacant mandatory seats (gaps)

A party type's `position_requirement` rows say which seats are expected. A seat is a **gap** when the participant has fewer active holders than `min_count`. The chart marks it, and the host project manager and the participant's administrator are notified once (`compliance.chart_gap`, class `activity`). A gap is information. It blocks nothing. The label carries the evidence basis (`law`, `practice`) so a practice-only seat is not presented as a legal duty.

### 7.5 Rendering

The tree is returned as nodes and edges (`GET .../org-chart`). The web app draws it as an accessible tree (keyboard navigable, a table alternative, RTL aware, no text in colour only), as in the dashboards design §5.3. An export to PDF or PNG goes through ADR-0017 with `commercialScope: none`.

### 7.6 Rules decided at the review of M11-6a

These replace anything above that says otherwise.

1. **Each company manages its own seats.** `position:create`, `edit` and `remove` belong to the
   leading project role of each party with a login: developer representative and project director,
   the consultant's design manager (project lead) and resident engineer, the contractor's and
   subcontractor's project manager. The main contractor also records the seats of a company without
   a login. Nobody changes another company's seats, the host included.
2. **Contacts.** A contact narrowed to `organisation` or `hidden` is shown only to the holder's own
   company (and, for a company without a login, to the main contractor that records it). Another
   contractor on the project reads companies, seats and the names of office staff, and a contact
   only when its holder chose `project`.
3. **Roles fit the company.** A seat takes only a staff role whose `partyTypes` include the
   company's type, in the service and in the picker. `project_director` and `project_manager`
   include `developer`.
4. **Foremen.** A `foreman` seat is held only by a person who signs in, never by a named contact
   (L-061, RULINGS §14).
5. **Every company that works on the site.** A testing laboratory, inspection agency,
   commissioning agent or hotel operator with a login reads the chart and fills its own seats
   (role `Verifier lead`). A design subconsultant takes the design roles of the lead consultant.
   An insurance broker and a bonding bank get neither the chart nor seats.

## 8. API

### 8.1 Conventions

All routes follow `docs/api/conventions.md` and the leader rulings. JSON is camelCase (R1). Every response of a versioned record carries `rowVersion` and an `ETag`, and a write needs `If-Match` (R2, `428 PRECONDITION_REQUIRED` when missing, `409 STALE_VERSION` on mismatch). A missing or hidden id **in the path** is `404 NOT_FOUND`, in the **body** `422 REFERENCE_INVALID`, a refused action `403 FORBIDDEN` (R4). Every `POST` that creates or runs a command accepts an `Idempotency-Key` through the one platform store (R6). Lists use cursor pagination with a hard maximum of 100, and filters are allow-listed. Every handler declares its permission and goes through the policy service (deny by default). Problem Details carry a stable top-level `code` (section 11).

**Where the routes sit.** The tenant is never in the URL. Staff and company documents are **organisation-owned, not project-owned**, so they sit under `/v1/organisations/{organisationId}/...`, which the conventions allow for tenant-level resources (§1.2, rule 2). The path organisation must be the caller's own organisation (its active participant's organisation). Any other value, including one that exists, is `404 NOT_FOUND`. A tenant or host administrator gets `404` too, because they hold no document permission. Everything that is **project-owned** (status, positions, the chart, project expiry items) sits under `/v1/projects/{projectId}` (R5).

### 8.2 Reference data and settings (tenant level)

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /v1/compliance/document-types` | `document_type:view` | Filters `subjectKind`, `domain`, `active`. Any signed-in member |
| `POST /v1/compliance/document-types` | `document_type:edit` | A tenant type (`origin = tenant`) |
| `PATCH /v1/compliance/document-types/{documentTypeId}` | `document_type:edit` | `If-Match`. `422 DOCUMENT_TYPE_LOCKED` for a locked field of a system type, or for deactivating a type with an active requirement row |
| `GET /v1/compliance/requirements` and `GET /v1/compliance/staff-roles` | `document_requirement:view` | A role held on one project is enough: the matrix names no project |
| `POST /v1/compliance/requirements`, `PATCH`, `DELETE .../{requirementId}` | `document_requirement:edit` (tenant administrator only) | `PATCH` and `DELETE` need `If-Match` (`428`, `409 STALE_VERSION`). `422 REQUIREMENT_LOCKED` for a `law` row, `422 REQUIREMENT_DUPLICATE`, `422 DOCUMENT_TYPE_NOT_APPLICABLE`. `DELETE` deactivates (section 2.3). A `200` or `201` answer that changes a status input carries `reevaluation: { state: "pending" }` while no consumer exists, and `"queued"` once the consumer of section 4.6 does |
| `GET`, `PUT /v1/compliance/settings` | `compliance_settings:view`, `compliance_settings:edit` | `PUT` replaces the singleton. `If-Match` |
| `GET`, `PUT /v1/organisations/{organisationId}/compliance-settings` | `compliance_settings:view`, `compliance_settings:edit` | The organisation's own offsets |

### 8.3 People and documents (organisation level)

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /v1/organisations/{organisationId}/people` | `worker:view` | Filters `staffRoleId`, `status`, `projectId`, `hasExpiring`. Returns the person card and counts only (no number, no date) |
| `POST /v1/organisations/{organisationId}/people` | `worker:create` | Creates a worker-backed person record (and the identity-light `worker`). A user-backed record is created by the membership flow |
| `GET`, `PATCH /v1/organisations/{organisationId}/people/{personId}` | `worker:view`, `worker:edit` | Role, profile, regime. Regime is S3 and returned only with `worker:view_identity` |
| `POST .../people/{personId}/offboard` | `worker:offboard` | Archives open documents per the retention rule. Alerts stop. The clearance stops in the same transaction (section 4.2) |
| `GET .../people/{personId}/documents` | `person_document:view` and `person_certificate:view` (by `domain`) | A list returns only the rows the caller may read, by a shared predicate. Numbers masked. Filters `domain`, `state`, `validity`, `typeCode` |
| `POST .../people/{personId}/documents` | `person_document:create` or `person_certificate:create` | Body: `documentTypeId`, optional `number`, `issueDate`, `expiryDate`, `issuingBody`. The server encrypts the number, computes the mask and the blind index. `422 DOCUMENT_TYPE_NOT_APPLICABLE`, `422 DOCUMENT_DATES_INVALID`, `422 DOCUMENT_NUMBER_DUPLICATE` |
| `GET`, `PATCH .../documents/{documentId}` | view or edit | `PATCH` only while `draft`, plus `issuingBody` after submission |
| `GET .../documents/{documentId}/check-notes` (the same route under company documents) | `person_document:view`, `person_certificate:view` or `company_document:view`, as for the document | Returns the notes of section 3.6. A caller who cannot read the document gets `404` |
| `POST .../documents/{documentId}/submit` | `person_document:create` or `person_certificate:create`, or the matching edit | `422 DOCUMENT_SCAN_REQUIRED` with no scan. `422 DOCUMENT_DATES_INVALID` when a type with expiry has none. Starts the check of section 3.6 and returns without waiting for it |
| `POST .../documents/{documentId}/renewals` | create | New `draft` with `supersedes_id`. `422 DOCUMENT_ALREADY_SUPERSEDED` when the source is not current |
| `POST .../documents/{documentId}/reveal` | `worker:view_identity` (and `person_document:view_health` for `health`) | Body `reasonCode`. Returns the number and a 60-second presigned scan URL. Audited. Rate limited |
| `POST .../documents/{documentId}/share-with-pro` | `pro_case:create` | Section 6.2 |
| `DELETE .../documents/{documentId}` | create | Only a `draft` never submitted (soft delete). `204`. A second delete is `404` |
| `GET .../people/{personId}/compliance` | `worker:view` | The person's own completeness: required types, which are met, which are missing or expiring. This is the employer's view. It never leaves the organisation |
| Scan upload | `person_document:create` | Through the ADR-0007 presigned upload flow, with `recordType = person_document`. The attachments module asks this module's `canAttach` and `canView` (it never decides alone) |

As built (M11-2a): list, create, read, change, `submit`, `renewals` and `POST .../{documentId}/archive` for both kinds of document, and list, create, read and change for people. Not built yet: `reveal`, `share-with-pro`, `DELETE`, `offboard`, `check-notes`, `compliance` and the scan upload, and the list filters `projectId`, `hasExpiring` and `validity`.

As built for the screens, both company routes under the same private rows:

| Method and path | Permission | Answers |
| --- | --- | --- |
| `GET /v1/organisations/{organisationId}/expiry-watch` | `expiry_watch:view` | Current papers of people and companies that expired or fall due within `withinDays` (90 at most), soonest first. Read from the document tables until the watchtower has its own view |
| `GET /v1/organisations/{organisationId}/held-companies` | `worker:view` | The company itself and, for a main contractor, its record-only companies |

A person's answer carries `papers` (current, expired, due within 90 days). Lists and counts leave
out every type the reader may not open, health included.

Company documents mirror this shape: `GET`, `POST /v1/organisations/{organisationId}/company-documents`, `GET`, `PATCH .../{documentId}`, `submit`, `renewals`, `share-with-pro`, `DELETE`, with `company_document:*` permissions. A company document has no `reveal` (its file is S1) and its `GET` returns the reference number unmasked to holders of `company_document:view`.

### 8.4 Status for other parties (project level)

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /v1/projects/{projectId}/compliance/people` | `compliance_status:view` and a grant (no consultant or client role, host or not) | Lists `person_site_status` rows: person label (rendered by `describe`), employer, `status`, the four category flags, `computedAt`, `requirementsChangedAt` and `notCurrentReason` (per person, section 4.6). Filters `employerOrgId`, `status`, `category`. Cursor pagination. A person never appears with a date or a number |
| `GET /v1/projects/{projectId}/compliance/people/{statusId}` | `compliance_status:view` and a grant | One row, with its competency flags (type, `valid`, `validUntil`) |
| `GET /v1/projects/{projectId}/compliance/summary` | `compliance_status:view_counts` | Counts by status and by employer from `org_status_count`, for the dashboard widget. Rows below the threshold are absent or pooled in the table itself (section 2.5), not hidden by the API. No named row |
| `GET /v1/projects/{projectId}/compliance/organisations` | `compliance_status:view_counts` or `compliance_status:view` | `org_compliance_flag` rows: company, type, `valid`, `validUntil` |
| `GET`, `POST /v1/projects/{projectId}/people` and `PATCH`, `DELETE .../{projectPersonId}` | `worker:view`, `worker:create` | The R1 roster (`project_person`). An employer's staff are created by that employer only (A2, spec 06 R-8), and by the main contractor for a record-only employer (RULINGS §14). A consultant or client, host or not, gets no roster and no row: counts by trade and company only |

A caller without a route's permission gets `404` on it.

### 8.5 Expiry watchtower

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /v1/organisations/{organisationId}/expiry-watch` | `expiry_watch:view` | Reads `expiry_item_view` under the caller's policies. Filters `itemKind`, `band` (`expired`, `d7`, `d30`, `d60`, `d90`), `projectId`, `dueBefore`. Rows are rendered through `describe`. **Hidden items are omitted and uncounted** |
| `GET /v1/organisations/{organisationId}/expiry-watch/summary` | `expiry_watch:view` | Counts per band and per kind, over the checked set |
| `GET /v1/projects/{projectId}/expiry-watch` | `expiry_watch:view` | Project-owned sources only (permits, plant certificates, and for contract members bonds and insurance) |

### 8.6 PRO cases

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /v1/organisations/{organisationId}/pro-cases` | `pro_case:view` | The inbox. Filters `status`, `assignee`, `dueBefore`, `requestedAction`. A PRO sees the cases of its own organisation |
| `POST /v1/organisations/{organisationId}/pro-cases` | `pro_case:create` | Creates a case with items. `422 PRO_CASE_ITEM_SUBJECT_MISMATCH` |
| `GET`, `PATCH .../pro-cases/{caseId}` | `pro_case:view`, `pro_case:edit` | `If-Match`. Notes, target date, action |
| `POST .../pro-cases/{caseId}/start`, `submit-to-authority`, `block`, `resume`, `complete`, `cancel` | `pro_case:process` (`cancel`: initiator or `pro_case:assign`) | Section 6.3. `422 PRO_CASE_NOT_OPEN`, `422 PRO_CASE_NO_ITEMS`, `422 PRO_RENEWAL_MISSING` |
| `POST .../pro-cases/{caseId}/assign` | `pro_case:assign` | Body `assignedProUserId` (`422 REFERENCE_INVALID` for a missing or hidden user, `422 PRO_ROLE_REQUIRED` for one without the role) |
| `POST`, `DELETE .../pro-cases/{caseId}/items`, `.../items/{itemId}` | `pro_case:create` | Add or remove a named document. Removal ends access to it |
| `GET .../pro-cases/{caseId}/items/{itemId}/document` | `pro_case:process` with A10 | The document metadata, masked. `404` when not on an open case of the principal |
| `POST .../pro-cases/{caseId}/items/{itemId}/reveal` | `pro_case:process` with A10 | Section 3.4. Audited with the case id |
| `POST .../pro-cases/{caseId}/renewals` | `pro_case:process` with A10 | Creates the renewal `draft` and the `renewal` item |
| `GET .../pro-cases/{caseId}/events` | `pro_case:view` | The timeline |

### 8.7 Organisation chart

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /v1/projects/{projectId}/org-chart` | `org_chart:view` | Nodes and edges, gaps flagged. Work contacts masked per `contactVisibility` |
| `GET`, `POST /v1/projects/{projectId}/positions` | `org_chart:view`, `position:create` | Filters `participantId`, `staffRoleId`. `422 REFERENCE_INVALID` for a participant or role in the body that is missing or hidden |
| `PATCH`, `DELETE /v1/projects/{projectId}/positions/{positionId}` | `position:edit`, `position:remove` | A2: the participant's own administrator, or the host's |
| `GET`, `POST /v1/projects/{projectId}/positions/{positionId}/holders` | `org_chart:view`, `position:edit` | `422 POSITION_HOLDER_CONFLICT` for a second primary |
| `PATCH`, `DELETE .../holders/{holderId}` | `position:edit` | |
| `POST /v1/projects/{projectId}/org-chart/exports` | `org_chart:view` and `report:export` | An ADR-0017 job, `commercialScope: none`, result at `/v1/projects/{projectId}/jobs/{jobId}` |

### 8.8 Concurrency

Updates to `person_document`, `company_document`, `pro_case`, `position_holder` and settings use `row_version`. Two HR users editing one document: the second gets `409 STALE_VERSION` and refetches. Two PROs starting one pool case: the first wins, the second gets `409 STALE_VERSION` on the case version and refetches (the claim is a version-guarded update). The refresh function is idempotent: it recomputes from source rows, so concurrent refreshes converge.

## 9. Permissions

**Who holds the staff roles (RULINGS §29).** `hr_officer` and `timekeeper_hr` are held in the company. The company's administrator (`organisation_admin`) appoints and removes them for members of the company, through `/v1/organisations/{organisationId}/members/{membershipId}/company-roles`, and each change is in the audit log. Nobody gives themselves a role; giving one up is allowed, and a suspended company may still take one away. A person who leaves the company takes no staff role with them. A project seat may carry the same role for that project's own work, but it never opens the company's staff or company documents. A guest company's roles count only while it has an appointment that is active or suspended, and are read only while every appointment is suspended. The role is given only where it works: in a company whose party type may hold it (a contractor).

### 9.1 Reused from spec 01 and spec 06

`worker:view`, `worker:create`, `worker:edit`, `worker:view_identity`, `worker:offboard`, `worker:export`, `organisation:*`, `participant:view`, `report:export`, `portal_link:*` (later). `worker_document:*` and `worker_certificate:*` in spec 06 (R3) are **replaced** by the families below (section 14). `worker:view_wage` is untouched and no role gets it.

### 9.2 Catalogue requests (spec 01 §3.3)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

Nothing here is used as a permission until it is added.

| Resource | Actions | Release | Scope mark | Notes |
| --- | --- | --- | --- | --- |
| `person_document` | `view`, `create`, `edit`, `export`, `view_health` | R1 | (T) none, org-owned | Domains `identity`, `immigration`, `employment`, `insurance`, `medical`, `licence`, `training`. `view_health` is needed in addition for `health` rows |
| `person_certificate` | `view`, `create`, `edit` | R1 | org-owned | Domain `competency` |
| `company_document` | `view`, `create`, `edit` | R1 | org-owned | |
| `compliance_status` | `view`, `view_counts` | R1 | (G) project | `view` reads named GRT rows and needs a grant. `view_counts` reads the WSH counts and company flags |
| `compliance_settings` | `view`, `edit` | R1 | (T) | Tenant and organisation settings |
| `document_type` | `view`, `edit` | R1 | `edit` (T) | `view` is baseline: every signed-in member reads the names, which hold no personal data |
| `document_requirement` | `view`, `edit` | R1 | `edit` (T) | `edit` is held by the tenant administrator only (section 2.3). Request: add `document_requirement:edit` to the `tenant_admin` role and `view` to the HR officer, HSE manager and project manager roles |
| `pro_case` | `view`, `create`, `edit`, `process`, `assign` | R1 | org-owned | |
| `expiry_watch` | `view` | R1 | (G) | The calendar. What a caller sees is decided by each row's class |
| `org_chart` | `view` | R1 | (G) | Baseline grant to every login party type |
| `position` | `create`, `edit`, `remove` | R1 | (G) | A2 for a participant's own seats |

The domain-to-permission mapping lives in the module's policy registration, not in the request: the policy service reads `document_type.domain` and requires `person_certificate:*` for `competency`, `company_document:*` for `company`, and `person_document:*` for the rest.

### 9.3 New ABAC condition and role

- **A10 "case grant"** (requested): the record is named by a live `pro_case_item` of an open case assigned to the principal (section 6.4). Attached only to the `pro` role's `person_document:view`, `person_document:create`, `company_document:view` and `pro_case:process`.
- **Role `pro` (company)**, scope `organisation`: `pro_case:view`, `pro_case:process`, `pro_case:create`, `person_document:view`, `person_document:create`, `company_document:view`, all with A2 and A10 as above. No project permission.
- **Existing roles that gain grants** (suggested): HR officer and Timekeeper/HR (contractor): all `person_document`, `person_certificate`, `company_document`, `pro_case:create`, `pro_case:view`, `worker:view_identity` (already), `expiry_watch:view`. HSE manager and HSE officer: `person_certificate:view`, `person_certificate:create`, `expiry_watch:view`, `compliance_status:view_counts` and, for its own people, `compliance_status:view`, `pro_case:create`. Project manager (all contractors): `compliance_status:view` (own organisation's people), `expiry_watch:view`, `pro_case:create`, `org_chart:view`, `position:edit` (own participant). Main contractor HSE manager: `compliance_status:view` (the grants decide which rows it reads). Supervision consultant HSE adviser and PMC HSE adviser: `compliance_status:view_counts` only, host or not (RULINGS §14). Tenant admin and organisation admin: **none of the document permissions**.
- **No verify permission.** `person_document:verify`, `person_certificate:verify` and `company_document:verify` are not used: no person verifies a document (L-057). Spec 01 and the catalogue drop them.

## 10. Events

New events follow ADR-0013 D6: thin, S0 and S1 fields only, every field annotated, no free text, no document dates, no numbers, no person names. The integration map assigns E-ids. Local ids are used here.

| Local id | Event | Producer | Payload | Consumers |
| --- | --- | --- | --- | --- |
| EV-S1 | `person_document.status_changed.v1` (extends E-50, which spec 06 names for worker documents and certificates) | compliance | `personDocumentId`, `ownerOrgId`, `state`, `validity` | The status-refresh consumer, the watchtower, the planner |
| EV-S2 | `company_document.status_changed.v1` | compliance | `companyDocumentId`, `ownerOrgId`, `state`, `validity` | `org_compliance_flag` refresh, the watchtower |
| EV-S3 | `compliance.expiry_alert_due.v1` | the sweep | `itemClass`, `itemKind`, `itemId`, `ownerOrgId`, `offsetDays` (or `expired`) | The planner only |
| EV-S4 | `compliance.person_site_status_changed.v1` | `refresh_person_site_status` | `projectId`, `employerOrgId`, `subjectKind`, `userId` or `workerId`, `status`, `categoriesFailed[]` | The planner (`compliance.person_blocked`), the dashboards cache, spec 04 R2 permit rosters |
| EV-S5 | `compliance.pro_case.status_changed.v1` | compliance | `caseId`, `ownerOrgId`, `status`, `requestedAction`, `assignedProUserId?` | The planner, the E-03 work-item publisher |
| EV-S7 | `compliance.requirement_changed.v1` | compliance | `requirementId`, `staffRoleId?` (NULL for the baseline), `documentTypeId`, `changeKind` (`added`, `severity_changed`, `scope_changed`, `deactivated`) | The `requirement-reevaluation` consumer only |
| EV-S6 | `compliance.org_chart.changed.v1` | org-chart | `projectId`, `participantId` | The dashboards cache, the gap notifier |
| EV-S8 | `compliance.person_profile_changed.v1` | compliance | `personId`, `ownerOrgId` (no role, profile or regime value) | The status-refresh consumer, which also refreshes the counts |

EV-S5 is PRV-scoped: its consumers are the planner and the E-03 publisher for the **owning organisation only**. EV-S5 carries `requestedAction` and `status`. **The email and notification rules of section 5.4 keep both out of any non-employer consumer's task title, work item, notification and email** (a non-employer consumer does not exist for this event, and the hostile-fixture test asserts that neither field renders outside the owning organisation).

**Consumed:** E-35 `induction.status_changed` (spec 04) into `person_induction_state`; E-05 `organisation.licence_status_changed` (spec 01) for organisation-backed company documents; `membership` activation and deactivation (spec 01) to create and offboard person records for users; E-59 and spec 05 bond and insurance changes as those sources register; E-03 is **published** for My Work tasks (case assigned, case target near).

**Audit events** (identifiers and hashes only): `person_document.created`, `.submitted`, `.check_noted`, `.revealed`, `.exported`, `.superseded`, `.archived`; `company_document.*` likewise; `pro_case.created`, `.started`, `.submitted_to_authority`, `.blocked`, `.completed`, `.cancelled`, `.assigned`, `.item_added`, `.item_removed`, `.document_viewed`; `compliance.site_status_changed`; `position.created`, `.holder_changed`; `compliance.settings_changed`; `compliance.requirement_changed` (ids, change kind, a hash of the row before and after); `compliance.requirement_reevaluation_completed` (event id and counts).

## 11. Error codes

Added to `@pm/contracts` (`PROBLEM_CODES`) in the same change as the module, each with a status, an English and an Arabic title and a test. All are `422` unless stated. No generic or banned code is used.

| Code | Meaning |
| --- | --- |
| `DOCUMENT_TYPE_NOT_APPLICABLE` | The type does not apply to this subject kind or this document family |
| `DOCUMENT_TYPE_LOCKED` | A locked field of a system type was edited, or a type with an active requirement row was deactivated |
| `DOCUMENT_DATES_INVALID` | Expiry before issue, or no expiry for a type that has one |
| `DOCUMENT_NUMBER_DUPLICATE` | The same number (by blind index) already exists for this organisation and type. The number is never echoed |
| `DOCUMENT_SCAN_REQUIRED` | Submit without a scan |
| `DOCUMENT_ALREADY_SUPERSEDED` | A renewal was started from a document that is no longer current |
| `PERSON_OFFBOARDED` | A document was added to an offboarded person |
| `REQUIREMENT_LOCKED` | A `law` requirement row cannot be removed, deactivated or relaxed |
| `REQUIREMENT_DUPLICATE` | A second active row for the same role, type, profile and regime |
| `PRO_CASE_NOT_OPEN` | An action on a completed or cancelled case |
| `PRO_CASE_NO_ITEMS` | Start with no document named |
| `PRO_CASE_ITEM_SUBJECT_MISMATCH` | A named document does not belong to the case's person or company |
| `PRO_RENEWAL_MISSING` | Complete a renewal case with no renewal item |
| `PRO_ROLE_REQUIRED` | The assignee does not hold the `pro` role |
| `POSITION_HOLDER_CONFLICT` | A second primary holder on one position |

Reused, not new: `STALE_VERSION` (409), `IDEMPOTENCY_IN_PROGRESS` (409), `IDEMPOTENCY_KEY_REUSED`, `REFERENCE_INVALID`, `NOT_FOUND`, `FORBIDDEN`, `VALIDATION_FAILED`, `PRECONDITION_REQUIRED`, `PARTY_TYPE_NOT_ALLOWED`, `RATE_LIMITED`. A reveal without a valid `reasonCode` is `400 VALIDATION_FAILED`.

## 12. Acceptance criteria

Each criterion is testable. AC-SD numbers are local to this design.

### 12.1 Documents and visibility

- AC-SD-1: An HR officer of organisation A creates and submits a passport for one of its workers. The number is stored encrypted, the default read returns the mask, and the plain number appears only after a reveal with a reason.
- AC-SD-2: A user of organisation B, a user of the main contractor, the developer's project director and the tenant administrator each request organisation A's document by id and get `404`. A direct `SELECT` on `person_document` under each of their contexts returns zero rows.
- AC-SD-3: The HSE manager of A reads A's competency certificates and gets `404` for A's visa. A user holding `person_document:view` but not `view_health` gets `404` for the medical fitness result and the health insurance document, and these never appear in a list, a count or an export.
- AC-SD-4: A document submitted with a wrong expiry date, against a scan that shows another date, is saved and counts, and one `mismatch` note names the field. When the check cannot run, a `not_run` note is written and the submission still succeeds.
- AC-SD-5: Renewing a submitted residence visa keeps the old document valid until the new one is submitted, then marks the old one `superseded`.
- AC-SD-6: Two documents with the same passport number in the same organisation return `DOCUMENT_NUMBER_DUPLICATE`. The same number in two organisations does not collide and reveals nothing.

### 12.2 Status for other parties

- AC-SD-7: A worker with a valid submitted passport, visa, Emirates ID, labour card, medical fitness, health insurance and induction is `cleared`. Expiring the visa (the date passes) turns the status to `blocked` with `rightToWorkOk = false`, within 5 seconds at p95 of the document change or the sweep.
- AC-SD-8: A visa with 20 days left leaves the status `cleared` and changes nothing the host can see. The employer's watchtower shows it as expiring.
- AC-SD-9: A crane operator whose certificate is within its alert window is `conditional` with `competencyOk` true and a `validUntil` shown. The same certificate after expiry is `blocked`.
- AC-SD-10: The projection tables contain no number and no immigration date: a schema test reads their column list against the allow-list and fails on any addition.
- AC-SD-11: A person with no `project_person` row on a project has no status there, and a consumer that reads a missing row treats it as not cleared.
- AC-SD-11a: An unrelated subcontractor, a non-host consultant, the PMC and a supplier each read zero named status rows, by id (`404`) and by list, and read counts only. A consultant or client host reads no named row either (`404` by id and by list, also on the people and roster routes) and reads counts only. The main contractor reads its own staff and its subcontractors' staff, not another main contractor's.
- AC-SD-11b: A raw read of `org_status_count` by a non-grantee shows a per-employer row only for employers with at least 5 people, one pooled "other employers" row only when the pool holds at least 5, and nothing otherwise, enumerating employers of 1 to 6 people. Cells in a shown row are exact.
- AC-SD-11c: An unrelated subcontractor, a non-host consultant and the PMC read zero `person_induction_state` rows, by id and by list. The contracting chain reads them through its grants. A consultant or client host reads none, because it holds no `compliance_status:view`.
- AC-SD-12: The mutation tests M1 to M25 of section 4.4 each fail the suite when applied.

### 12.3 Expiry watchtower

- AC-SD-13: A document with expiry in 90, 60, 30 and 7 days produces one alert at each offset, one on the expiry date, and a repeat every 7 days while expired. Running the sweep twice in a row produces no second alert.
- AC-SD-14: Changing the tenant default offsets changes the next alert and does not change past ones. An organisation's own list overrides the tenant's.
- AC-SD-15: An alert reaches only members of the owning organisation in the type's audience. A user of another organisation gets no notification, no count and no digest line. No email names a document type, an action, an offset or a date, for any document. The PRO pool's expired-document row carries no type and no action.
- AC-SD-16: A permit from spec 02 and a staff document appear in one calendar for a user who may see both, and a CON item (a bond) appears only for a member of its contract.
- AC-SD-17: An unverified fine rule shows "rule not verified". A verified [V] entry (the ILOE fines) shows its source.

### 12.4 PRO

- AC-SD-18: "Share with PRO" on an expiring labour card creates one case, assigned to the pool, with the document as the only item. Pressing it again on the same person and action adds to the same case and returns `200`.
- AC-SD-19: The assigned PRO reads the named document and gets `404` for every other document of the same person. After the case is completed or cancelled the same request returns `404`. Removing an item ends access to it at once.
- AC-SD-20: Starting a case with no items returns `PRO_CASE_NO_ITEMS`. Completing a renewal case without a renewal returns `PRO_RENEWAL_MISSING`.
- AC-SD-21: A PRO uploads a renewal. HR submits it. The old document is superseded, the alert clears and the case reads completed.
- AC-SD-22: Every PRO view, every reveal and every transition writes an audit event with the case id and no number.
- AC-SD-23: No call in the module reaches an authority. A search of the code for outbound hosts finds none.

### 12.5 Organisation chart

- AC-SD-24: A project manager of the main contractor adds the seats of the main contractor from the suggested set and assigns a user and a named contact. The chart shows the owner, each consultant, the main contractor, a subcontractor and a record-only authority contact.
- AC-SD-25: A main contractor with no HSE manager shows a gap, and a notification reaches the host project manager once. Adding the person removes the gap.
- AC-SD-26: The chart read model has no join to any document or status table (a static check on the query plan and the repository code).
- AC-SD-27: A work phone set to `organisation` is masked to a user of another organisation.

### 12.6 Cross-cutting

- AC-SD-28: Every list route is paginated with a maximum of 100 and rejects an unknown filter. Every write route rejects a missing `If-Match` with `428` and a stale one with `409 STALE_VERSION`. Every `POST` replays the same result for the same `Idempotency-Key`.
- AC-SD-29: Arabic and English labels exist for every type, role and status, the screens work in RTL, and numbers and dates render with the tenant's digit setting.
- AC-SD-30: Purging a document writes a `scope = subject` erasure-ledger record with an opaque id and no personal values before any deletion, runs as the registered retention job role, and refuses while a legal hold applies or a project's `retention_floor_until` has not passed. After a restore the ledger is re-applied and the purged number and scan do not reappear. The retention clock is measured from `end_of_service_at`. The design states that a single person leaves backups only by backup expiry.
- AC-SD-31: A user of organisation B who knows the id of a scan of organisation A requests it through the attachment route and gets `404`. The HSE manager of A gets `404` for A's visa scan. A grantee of the status gets `404` for any scan. Removing the parent-readable check from the attachment route makes this test fail (mutation M19).

### 12.7 Required documents per position (U-71)

- AC-SD-32: The tenant administrator changes the severity of a `practice` row and gets `200`. An organisation admin, an HR officer, an HSE manager and a project manager each get `403 FORBIDDEN` on `POST`, `PATCH` and `DELETE` of a requirement and each get `200` on `GET`. The organisation admin cannot assign itself `document_requirement:edit` (spec 01 AC-78).
- AC-SD-33: Deleting, deactivating or relaxing a `law` row is `422 REQUIREMENT_LOCKED`. A second active row for the same role, type, profile and regime is `422 REQUIREMENT_DUPLICATE`. A type that does not apply to the subject is `422 DOCUMENT_TYPE_NOT_APPLICABLE`. A write without `If-Match` is `428`, and a stale one is `409 STALE_VERSION`.
- AC-SD-34: Each matrix write writes exactly one `compliance.requirement_changed` entry in the same transaction, with ids, the change kind and hashes of the row before and after, and no value. A forced audit failure leaves the row unchanged and fails the call. A mutation that skips the audit write fails the test.
- AC-SD-35: A new tenant has the baseline rows and the rows of all 22 positions of the research §3 table, every `UNVERIFIED` item as `basis = unverified` and `severity = advisory`. Running the seed migration twice adds no row. A labourer with the baseline documents is `cleared`. An HSE manager with the baseline and no `C-OHS-DM` (a `law` row) is `blocked`. An electrician with no `C-ELEC` stays `cleared`, because that row is advisory.
- AC-SD-36 (tighten): Raising an `advisory` row to `conditional` turns every `cleared` person of that role who lacks the document into `conditional`. Raising it to `blocking` turns them `blocked`. People who hold a submitted, valid document keep their status.
- AC-SD-37 (relax): Lowering a `practice` `blocking` row to `advisory`, or deactivating it, turns a `blocked` person whose only unmet row it was into `cleared`. A person with another unmet row keeps the worse status.
- AC-SD-38 (fail closed): With the re-evaluation paused, a person who the edit would block has `computedAt` older than `requirementsChangedAt`. The status read returns both values, the dashboard shows "updating", and a gating consumer treats the row as not cleared. After the run the row is current and the status is correct. A two-transaction test runs a refresh against an uncommitted edit in both start orders and never ends with a current row computed from the old matrix. A mutation that drops the version write, drops either lock or stamps `computed_at` with `now()` fails the test.
- AC-SD-39 (scope): A change to a `crane_operator` row writes only the `crane_operator` version and re-evaluates only people with that role, in every organisation and project they are on. A baseline change writes the baseline version and re-evaluates everyone. A company-document row writes only the company version and re-evaluates no person. A person of another tenant is never touched (two-tenant test). Every call sets the three variables from the organisation of the person it evaluates, and none reads another organisation's rows. A test counts the function calls per case.
- AC-SD-40 (idempotent and resumable): Running the re-evaluation twice leaves the same state and emits no second EV-S4. Killing it mid-run and restarting it completes the run. A second matrix edit during a run ends in the state of the newest matrix.
- AC-SD-41 (no leak): A person who becomes blocked produces `compliance.person_blocked` for the owning organisation only. No notification, count or audit entry from the run holds a name, a document type name or a date. The completion audit entry holds counts. The status counts follow the minimum-group rule (AC-SD-11b).
- AC-SD-42 (scope fields): Changing a row's `emirate_profile` from `dubai` to `abu_dhabi` removes it from a Dubai person's evaluation and adds it to an Abu Dhabi person's. A row with `applies_to_regime = expatriate` never affects a UAE national.
- AC-SD-43 (one role does not touch another): With the re-evaluation paused, a matrix change for `crane_operator` leaves a `cleared` foreman current and cleared at the gate, with `computedAt` and `requirementsChangedAt` unchanged and no "updating". Every `crane_operator` is "updating" and not cleared until recomputed, then current. A baseline change makes both "updating". A person who moves to another role is not current until recomputed for the new role. A mutation that compares against one tenant-wide value fails the test.
- AC-SD-44 (role race): Two-transaction tests run a refresh against a change of the person's role in both start orders, including a second refresh queued behind the change. No order ends with a current `cleared` row computed for the old role. A page refresh running against matrix writes and profile writes does not deadlock.
- AC-SD-45 (lost event): With EV-S8 dropped, a change of role, emirate profile or regime makes the person not current in the same transaction, with `notCurrentReason` `profile_changed`, and a gating consumer treats them as not cleared. The next sweep recomputes them. The same holds for a dropped EV-S7.
- AC-SD-46 (catalogue upgrade): An upgrade that adds or changes a requirement row writes that scope's version and one EV-S7 per changed row in the same transaction, and the affected people show "updating" until recomputed. An upgrade step that omits either fails the test. A row the tenant changed gets no write, no version and no event.
- AC-SD-47 (stale count): After a matrix edit or a profile change and before the count refresh, the count rows it affects show "updating" and are never presented as cleared. A count refresh that runs while a person is not current puts that person in `blocked_count`. A matrix run calls `refresh_status_counts` once per project under the host, after all employers, and the page transactions never call it.
- AC-SD-48 (offboarding): With EV-S8 dropped, offboarding a `cleared` person makes their status not current in the same transaction, and a gating consumer treats them as not cleared. After the recompute the status is `blocked`.
- AC-SD-49 (roster at the gate): A gating consumer treats a `cleared` person whose `project_person` row is `planned`, `ended` or missing as not cleared.
- AC-SD-50 (type deactivation): Deactivating a document type that has an active requirement row, a `law` row included, is `422 DOCUMENT_TYPE_LOCKED` and changes nothing. An evaluation gives the same status whatever `document_type.active` holds.

## 13. Demo seed

The demo seed (`docs/design/demo-seed/`) gains a file, `06-staff-and-company-documents.yaml`, written in the same small YAML subset and checked by the same script. This design does not write that file. It fixes the shape so the seed author and the schema change are one piece of work.

**Rules.** Everything is synthetic and obviously fake. Numbers use a visible pattern, never a plausible one: Emirates ID `784-0000-0000-0001` style with a running suffix, passport `DEMO00001`, labour card `LC-DEMO-0001`. Names reuse the personas of `02-parties.yaml` (for example `u-faris`, `u-dina`, `u-tomas`) and add fictional labourers and engineers. No real firm or authority appears (the deny list applies). Dates are `*_day` offsets from the clone day, so the spread stays current. A scan is a generated one-page placeholder reading "SYNTHETIC SAMPLE", created by the seeder, never an image of a real document. Every seeded person and company row sets `is_synthetic`, and the production validator refuses a tenant that contains one (ADR-0012).

**Shape (fields are illustrative).**

```yaml
schema_version: 1
people:
  - id: 'p-zaid'
    company: 'nsc-sentinel-vision'
    user: null                # record-only employer: no login, the main contractor keeps the record
    staff_role: 'foreman'
    emirate_profile: 'dubai'
    regime: 'expatriate'
    documents:
      - type: 'P-PASSPORT'
        number: 'DEMO00001'
        issue_day: -900
        expiry_day: 700
        state: 'submitted'
      - type: 'P-WORKPERMIT'
        number: 'LC-DEMO-0001'
        issue_day: -400
        expiry_day: 18          # expiring within 30 days
        state: 'submitted'
  - id: 'p-labourer-07'
    company: 'dom-meadowlark-ceilings'
    worker: 'w-07'            # a worker who is not a user
    staff_role: 'labourer'
    documents: []
company_documents:
  - id: 'cd-ironbark-trade'
    company: 'gc-ironbark'
    type: 'O-TRADE'
    expiry_day: 140
    state: 'submitted'
pro_cases:
  - id: 'proc-01'
    company: 'dom-meadowlark-ceilings'
    subject: 'p-labourer-07'
    requested_action: 'renew_labour_card'
    status: 'in_progress'
    assigned_to: 'u-pro-ironbark'     # the main contractor's PRO: the subcontractor has no user
    target_day: 12
    items: ['p-labourer-07/P-WORKPERMIT']
positions:
  - company: 'gc-ironbark'
    staff_role: 'hse_manager'
    holder_user: 'u-hse-ironbark'
```

**Volume and spread.** About 45 synthetic people across the main contractor, the MEP and ceiling subcontractors, the CCTV subcontractor, the supervision consultant and the lead consultant, with the research's baseline documents plus the role certificates of section 3 of the research (an HSE manager with `C-OHS-DM` and `C-NEBOSH`, a crane operator, a rigger, a scaffolder, an electrician). Across all seeded person documents: about 3 expired, about 7 expiring within 30 days, about 6 expiring between 31 and 90 days, the rest valid, so the watchtower, the status and the chart each have something to show. The story the demo tells:

- One person is `blocked` (an expired labour card) and one is `conditional` (a crane operator certificate inside its window), so the main contractor's compliance widget has both.
- One **PRO case is in progress**: a labourer's labour card renewal at the ceiling subcontractor, assigned to the main contractor's seeded PRO user, with the renewal not yet uploaded. The demo visitor who signs in as the main contractor's HR officer sees the "Share with PRO" button on the next expiring document, and can press it.
- Company documents: each company has a trade licence, one has the Dubai project insurance, and one subcontractor's insurance is expiring.
- The chart seeds the seats of every company in the persona list, with one deliberate **gap** (the CCTV subcontractor has no HSE officer) and one named contact for a record-only authority.

The demo persona entry design lists personas as `user`. The seeder creates a user-backed person for each, a worker-backed person for labourers, and the `project_person` rows. The demo banner (L-041) stays. No document leaves the sandbox, no email is sent, and the sandbox is rate limited and expiring as the persona entry design says.

**Seed records for the required-documents matrix (U-71).** This design does not edit the seed. The seed worker adds these to the staff-documents seed file (today `07-provisional-staff-documents.yaml`, and this section's `06-staff-and-company-documents.yaml` name is the one to settle with the seed README). The matrix is tenant reference data, so it is seeded once per tenant by the migration of section 2.3. The demo seed adds only the people below, so the matrix has something to evaluate.

| Seed id | Person and story | Fields |
| --- | --- | --- |
| `p-foreman-02` | **The U-71 story.** Reema Fitzgerald (`u-reema`, `mep-palmcool`, project manager) opens her compliance widget and sees one foreman `conditional` because the position needs `C-LIFTSUP` and he has none. Every baseline document is submitted | `company: mep-palmcool`, `staff_role: foreman`, `regime: expatriate`, baseline documents `submitted`, no `C-LIFTSUP` |
| `p-hse-01` | An HSE manager at `gc-ironbark` with the baseline and `C-OHS-DM`, `C-NEBOSH` and `C-FIRSTAID`, all submitted. He shows `cleared`, which proves a position with several added documents evaluates | `company: gc-ironbark`, `staff_role: hse_manager`, `emirate_profile: dubai` |
| `p-electrician-03` | An electrician with the baseline and no `C-ELEC`. He stays `cleared`, because that row is `advisory` (UNVERIFIED in the research) | `company: mep-palmcool`, `staff_role: electrician` |
| `p-labourer-07` | Already in the seed for the PRO story. A labourer evaluates against the baseline alone. No change for U-71 | unchanged |

The seed also records every requirement version (baseline, company and each role) as empty. The seed check script (`scripts/check_demo_seed.py`) gains one rule: every `staff_role` used by a seeded person exists in the seeded role list, and every seeded status is the one the evaluation rule of section 4.3 gives for that person's documents.

## 14. Spec and catalogue changes

**Spec 06 (workforce).** Payroll, WPS, camps and attendance stay later.

| Item | Change |
| --- | --- |
| `worker_document` (R3, labourers only) | **Replaced** by `person_document`, for every person, from the demo and R1. Rename the template-key family and the permissions of §3 (`worker_document:*` becomes `person_document:*`) |
| `worker_certificate` (R3) | **Replaced** by `person_document` of domain `competency`, with `person_certificate:*` permissions. The `scope` fields of BP-8.1.3 (equipment class, welding process) become `document_type` attributes or a later `scope` column. Spec 04 R2 permit checks (U-21) read `person_competency_flag` (R1) and the full certificate in R3 |
| `worker` identity-light core (R2) | **Pulled to R1**: `employer_org_id`, `full_name`, `trade_id`, `designation`, `status`, `photo_doc_id`. No wage, no ID number, which stay in `person_document` (encrypted) and, for wage fields, out of scope |
| `competency_requirement` (R3) | Stays for permit-to-work scopes (R3). The new `document_requirement` (R1) is the per-role document matrix and a separate table |
| R-1 (numbers unique per tenant) | Becomes "unique per employing organisation" (DV-1) |
| R-4 (alert offsets) | Generalised: offsets resolve from the organisation, then the type, then the tenant, and are not legal deadlines. The rule-pack key stays as the seed default |
| R-5 (gate checks) | Unchanged and still R2. It reads `person_site_status` |
| R-6 (creator cannot verify) | Superseded by L-057: no person verifies. The automatic check writes notes only |
| §5.1 lifecycle | Replaced by section 3.5 of this design, and the clocks by section 5 |
| E-50 | Extended to person documents and certificates, payload per EV-S1 |
| §13 and the release table | Move BP-8.1.1 (documents only) and BP-8.1.2 and BP-8.1.3 (documents and competency flag) to R1. BP-8.1.1's identity numbers, which spec 06 held to R3, are in R1 as encrypted, masked, audited values |
| `deployment` (R2) | Extends `project_person` (question T-4) |

**Spec 01.**

| Item | Change |
| --- | --- |
| Roles | Rename "Permits liaison (PRO)" to **Permits liaison**. Add the company-level role **PRO** (scope `organisation`) and an organisation-scoped role assignment on `membership` |
| Catalogue | The strings of section 9.2, the A10 condition, the baseline `org_chart:view` grant |
| §4.2 entities | Add `staff_role`, `project_position`, `position_holder` to the platform module and the entities of this design to a new compliance module |
| §3.5 | Add the document types to the field-sensitivity table: S3 for identity, immigration, employment, insurance, medical and driving; `health` flag; S1 for competency; and the rule that the number is masked by default |
| R-22 and PARTIES.md | No change. The chart reads `participant` as it is |
| Data classification | Add the `health` flag to §1 as a handling attribute (not a class), and the rule that a `SENSITIVE` ceiling blocks health export |

**Other.**

- **Spec 02:** `permit` registers as an `ExpirySource` (WSH). The permits-liaison rename. The U-08 portal link is reused later for an external PRO.
- **Spec 04:** keeps `induction`. E-35 is consumed. The permit roster check in R2 reads `person_site_status`.
- **Spec 05:** `bond` and `insurance_policy` register as `ExpirySource` of class CON in R2.
- **Dashboards (PR #76):** add widgets for the compliance summary (W-C1, over `compliance/summary`, counts only), the expiry watch (W-C2, over `expiry-watch/summary` for the employer) and the organisation chart (W-C3). They are requests to the leader to place in PARTIES.md. The status widgets need `compliance_status:view_counts` (a named list widget needs `view` and a grant), and the employer widgets need `expiry_watch:view`.
- **ADR-0006:** the rule-pack keys of section 5.5.
- **ADR-0015:** the six types of section 5.4.
- **INTEGRATION_MAP:** E-ids for EV-S1 to EV-S8 and the consumed events.

## 15. Slice plan, tests and troubleshooting

### 15.1 Slices

| Slice | Content | Depends on | Key tests |
| --- | --- | --- | --- |
| SD-1 | `document_type`, `staff_role`, `document_requirement`, settings, seed catalogue (including the matrix per position), registry entries | API core (tenancy), policy service | Catalogue seed matches the research counts (49) and the 22 positions, locked fields, RLS two-tenant, AC-SD-32 to AC-SD-35 |
| SD-2 | `person_record`, `person_document`, scan link, encryption, masked read, reveal, submission, automatic check, renewal | SD-1, attachments slice 2 (`prv_` sibling, ADR-0007), the key port | AC-SD-1 to AC-SD-6, a hostile fixture that searches logs for a number, composite-FK checks |
| SD-3 | `company_document`, the organisation-backed trade licence | SD-2, spec 01 organisation | The licence expiry is read from `organisation`, never copied |
| SD-4 | `project_person`, `person_induction_state`, the refresh functions, projections, grants, counts, consumer | SD-2, E-35, outbox, `record_party_grant` | AC-SD-7 to AC-SD-12, AC-SD-49, M1 to M20 and M25, the allow-lists |
| SD-4b | The `requirement-reevaluation` consumer, EV-S7 and EV-S8, the requirement and profile versions, `record_person_profile_change`, the fail-closed read, metrics (section 4.6) | SD-1, SD-4 | AC-SD-36 to AC-SD-48 and AC-SD-50, mutations M21 to M24, a mutation that drops a version write, and a kill-and-resume test |
| SD-5 | `expiry_item` tables, `ExpirySource`, clock, sweep, planner types, calendar | SD-2, ADR-0015 | AC-SD-13 to AC-SD-17, property tests, sweep crash and redelivery |
| SD-6 | PRO role, A10, cases, inbox, share action, renewal | SD-2, SD-5, spec 01 role changes | AC-SD-18 to AC-SD-23, A10 mutation: remove the case-status predicate and the closed-case test fails |
| SD-7 | `project_position`, `position_holder`, chart, gaps, export | SD-1, participant | AC-SD-24 to AC-SD-27, the no-join static check |
| SD-8 | Web: document register, expiry calendar, PRO inbox, status widgets, chart | SD-2 to SD-7, dashboards | Playwright flows, axe, RTL, keyboard |
| SD-9 | Demo seed file and seeder | SD-2 to SD-7, demo persona entry | The seed check script, `is_synthetic` guard, the story of section 13 |

### 15.2 Test plan

- **Integration (real PostgreSQL, CI):** two-tenant and two-organisation isolation for every table, including a direct `SELECT` by each wrong reader; the column allow-lists; grants of the projection tables; the A10 case grant with the closed-case, removed-item and reassigned-case cases; the sweep under crash and replay; the refresh consumer's retry. The container for this session has no Docker, so these run only in CI.
- **Mutation:** M1 to M25, and the A10 predicate mutation. A surviving mutation blocks the merge.
- **Property:** `computeAlertSchedule`, the status evaluation rule (any combination of requirement and document states gives the expected status, and an immigration date never changes `conditional`).
- **Security:** a hostile fixture puts numbers and dates into every field and asserts none appears in a log line, an event payload, a notification row, an email, an export row for a non-holder, a projection table or an error body. The OWASP checks for IDOR on every `{documentId}` route use the two-organisation fixture.
- **Accessibility and RTL:** the register, the calendar, the PRO inbox and the chart pass axe, work by keyboard, and render in Arabic.

### 15.3 Troubleshooting (runbook entries)

| Symptom | Look at |
| --- | --- |
| A person shows `blocked` and the employer thinks the documents are fine | `GET .../people/{personId}/compliance` (the employer's own view: which required type is missing or expired), then `person_site_status.computedAt` against `expiry_sweep_lag_seconds` |
| Status looks stale | `person_status_refresh_lag_seconds` and the outbox backlog for EV-S1. The refresh is retried with backoff. Check the consumer log by `requestId` |
| An alert did not arrive | `expiry_item.next_alert_at`, `last_alert_offset_days`, whether `muted_by_case_id` is set, the recipient's role against `alert_audience`, then the planner's suppression counter `notification_suppressed_total{reason="authz_denied"}` |
| A PRO cannot open a document | The case status, whether the item is removed, whether the PRO is the assignee or the pool, and whether the document is `health` and the PRO lacks `view_health` |
| The chart shows a gap that is wrong | `position_requirement` for the party type, the holder's `valid_from` and `valid_to`, whether the holder is `is_primary` |
| A person's status is wrong after a matrix edit | The versions that apply (`compliance_settings.requirements_changed_at` the role's `staff_role.requirements_changed_at` and the person's `person_profile_version.changed_at`) against `person_site_status.computedAt`, the gauge `requirement_reevaluation_pending`, the outbox backlog for EV-S7, then the audit entry `compliance.requirement_reevaluation_completed` for the event id |
| A reveal is refused | The reason code, the rate limit counter, the caller's `worker:view_identity` |

Every handler logs a `requestId`, the module and ids. No log holds a number, a name or a date of a document.

## 16. Open questions, requests, deviations and unverified facts

### 16.1 Questions for the leader (technical)

| # | Question | Default taken here |
| --- | --- | --- |
| T-1 | Confirm the definer-function design for the five projections and the four registered functions (section 4.5) | A consumer sets the three variables from a trusted row and calls the function |
| T-2 | R8 says decisions go through the ADR-0014 engine. PRO cases are single-actor tasks with no chain. May they be module-sourced tasks published through E-03, as the quality design does for its tasks? | Yes. If not, PRO cases stay tasks |
| T-3 | Spec 01 roles are project-scoped. The PRO role is organisation-scoped. Is an organisation-scoped role assignment on `membership` acceptable, with the policy service reading it? | Yes |
| T-4 | Is `project_person` an acceptable R1 roster that spec 06's R2 `deployment` later extends, or should it be named `deployment` now? | Name it `project_person` now and have `deployment` extend it |
| T-5 | Which ADR-0015 class for `compliance.document_expiring`: `deadline` (locked on in-app) or `activity`? A locked class makes every alert mandatory in-app | `deadline` |
| T-6 | A guest organisation that later has its own tenant: its staff documents then exist in two places. Which tenant is authoritative, and how does the host see status? | Not decided. The host tenant holds rows for R1. A later projection design (Amendment 3 pattern) |
| T-7 | The host's own IT could read the database (owner question g). Should S3 scans of guest organisations be encrypted with a key the host cannot unwrap? | Field encryption with the per-tenant key. A per-organisation key would help but multiplies keys and breaks recovery. Needs a decision |

### 16.2 Questions for the owner (business)

| # | Question | Proposal |
| --- | --- | --- |
| O-1 | May the PMC or the developer ever see a staff **document** itself, under a signed data-sharing agreement? (research §7) | No. Status only |
| O-2 | May a small company with one administrator verify its own documents? | Closed (L-057): no person verifies any document |
| O-3 | Should the main contractor be able to send a "please re-check this person" request to an employer from the status screen? | Not in R1. Use chat |
| O-4 | How long are staff documents kept after a person leaves? Counsel (research §7) | Tenant-configurable, a five-year floor for health and safety-linked records ([V] for exposure and injury records at establishments of 50 or more workers), a shorter default for passport and ID copies. Counsel confirms |
| O-5 | May an employment contract scan that contains pay terms be stored in R1, or must the offer letter without pay terms be used? | The offer letter without pay terms. Wage data is S4 and out of scope |
| O-6 | May an employee with an account see their own renewal queue, or only the people who handle it? | Only the handlers, by default |
| O-7 | Should the PRO role be able to read health documents (medical fitness, health insurance) when a case names them? | No by default. HR handles them, or an organisation grants `view_health` to its PRO |
| O-8 | Whether the product sells a "PRO service" later (an outside typing centre). Business | Later. Section 6.7 reserves the hooks |

### 16.3 Questions for counsel

| # | Question |
| --- | --- |
| C-1 | Which exception under Federal Decree-Law No. 45 of 2021 covers processing needed for statutory employer duties (permits, insurance, safety), and does the employing organisation act as the controller with the platform as processor? The research marks every article-level claim UNVERIFIED because the article text returned HTTP 403 |
| C-2 | Does naming a person with a `blocked` status to the granted organisations (the contracting chain; the host's grant serves only the count refresh) need a legal basis or a data-sharing clause? Does the status flip let a grantee infer an immigration expiry day, and is that acceptable for site access control? Is the category `insurance` (health insurance) personal health data? |
| C-3 | Do the executive regulations of the PDPL exist yet? The research found only a single secondary source (3 December 2026) saying not |
| C-4 | Does an employer's storage of scans of identity documents conflict with the rule against withholding a worker's documents (Article 13, Federal Decree-Law No. 33 of 2021, per commentary)? |
| C-5 | Which reasons may justify retaining a document after an erasure request (the 5-year safety-record floor, legal hold, an employer's statutory record duty), and are the product-default retention periods of section 3.8 acceptable? The retention periods and every PDPL article-level claim in this design are UNVERIFIED until counsel confirms. The research did not cover two further points that counsel must confirm: the reported two-year minimum for keeping an employee file after employment ends, and the rule for who may hold an employee's medical results. Both are UNVERIFIED and neither is built. |
| C-6 | Is the homogeneity residual of the status counts (a pooled or per-employer row of 5 or more people all with the same status) acceptable under the PDPL? The counts are exact once a row is shown |

### 16.4 Leader questions on the chart

| # | Question |
| --- | --- |
| L-3 | Does the chart need a narrower visibility rule between subcontractors of different main contractors than PARTIES.md gives? This design adds none |

**Decided (leader, 2026-12-22).** The roster is private to the organisation that holds the record (`named-people-privacy.md`). The same document settles how the named status rows refuse a consultant or client grantee (§3), how counts are stored without names (§4) and small counts (§5). The counts today have no trade dimension, and the roster slice adds it.

### 16.5 Deviations from the brief and from the specs

| # | Deviation | Reason |
| --- | --- | --- |
| DV-1 | Document numbers are unique **per employing organisation**, not per tenant (spec 06 R-1) | ADR-0005 Amendment 2 §7: a PRV unique index must include the owner organisation so a unique violation reveals nothing |
| DV-2 | The status has four category flags and **no medical category**. The research lists five (right to work, insurance, induction, role competency, medical). Medical fitness is part of the residence process and folds into `right_to_work` | A separate "medical" reason would tell a reader something about a worker's health file. Counsel is asked in C-2 |
| DV-3 | An immigration or insurance document nearing expiry does **not** set `conditional` | Leader decision 3: no date. A near-expiry `conditional` leaks timing |
| DV-4 | The watchtower has three sibling item tables and no single table | R7 and R9: one class per table, and CON-derived data is CON |
| DV-5 | PRO work is a module task (E-03), not an engine instance | Question T-2 |
| DV-6 | `person_record` exists as a separate entity | SD-2. Not in spec 06 |
| DV-7 | `project_person` is an R1 roster | Spec 06's `deployment` is R2. Question T-4 |
| DV-9 | The matrix is editable by the tenant administrator only, and an edit re-evaluates the people it touches (section 4.6). The earlier text only said the tenant may add rows | U-71 needs ACs for who edits, seeding and re-evaluation. A matrix edit that waited for the next document write would leave other parties reading a wrong status |
| DV-8 | The permission families are `person_document`, `person_certificate` and `company_document`, replacing spec 06's `worker_document` and `worker_certificate` | One engine for every person |

### 16.6 Unverified facts carried forward

These are carried from the research with their labels. None is built as a rule.

- The Emirates ID renewal window and late fine: **SN** (secondary sources). The u.ae page was unreachable, so both are UNVERIFIED. The ILOE fines are **[V]** on the dubai.ae page only.
- Residence visa validity and renewal timing: UNVERIFIED (the u.ae pages returned 404). Grace period and fine for overstay: **SN**, sources disagree.
- The current work-permit late fine (AED 200 a month or AED 100 a day): **SN**, UNVERIFIED which is current. Work permit validity of two years and the renewal fee range: **[V]**.
- Dubai Law No. 7 of 2025 (contractor register and professional competency certificates), DM engineer accreditation grades, individual electrician rules, scaffolder card scheme, fire technician certification, and welder qualification: **SN** or UNVERIFIED. They are seeded as `basis = unverified` with `severity = advisory`.
- Verified in the research and used as seed with their labels: the Dubai OHS practitioner scheme DM-HSD-S3 (two-year certificate, **[V]**), DDA Circular 614 of 2025 for crane operators, supervisors, riggers and signalmen (**[V]**), mandatory health insurance for all private-sector employers from 1 January 2025 (**[V]**), the Dubai project insurance resolution (Executive Council Resolution No. 28 of 2022, **[V]**), the federal health and safety officer rule for 100 or more workers (Ministerial Resolution No. 44 of 2022, **[V]** via u.ae), and the five-year record retention for establishments of 50 or more workers (**[V]**).
- PDPL article text, executive regulations, sensitive-data scope, lawful basis and retention: UNVERIFIED (research §4.5 and §8).
- Whether any government system exposes an API to check a document's validity: none found. Manual entry only in R1. UNVERIFIED.
- Arabic names of types, roles and statuses are drafts for an Arabic reviewer.
