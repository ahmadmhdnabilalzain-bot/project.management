# Design: emergency contact tree and chart (HSE and platform, R1)

- **Status:** Draft, written by a worker session for the leader (branch `claude/p1-gap-matrix-emergency`). Implementers follow it slice by slice (section 12).
- **Upgrade:** U-86 (emergency contact tree and emergency organisation chart). It closes the `NO_SPEC` and `NO_AC` gaps of the U-86 row in `docs/product/r1-coverage.md`. The `NO_DEMO` gap stays open until the seed worker adds the records of section 14.
- **Home:** HSE, with a platform read. The module is `emergency` in `apps/api/src/modules/hse/emergency/`. It reads the organisation chart and writes nothing into it.
- **Ledger:** L-046 (the organisation chart, who is who), L-032 and L-033 (labourers have no login, the kiosk is the worker's device), L-053 (site devices and kiosks in R1), L-052 (the demo must be perfect).
- **Builds on:** the organisation chart (`docs/design/staff-and-company-documents.md` §2.8 and §7), HSE core (`docs/design/04-hse-core.md`), HSE incidents (`docs/design/04-hse-incidents.md` §2 on authority notice), site attendance and the kiosk (`docs/design/06-site-attendance.md` §8, ADR-0010), ADR-0017 (document jobs), ADR-0015 (notifications), `docs/design/RULINGS.md`.
- **Not covered:** incident reporting and the authority notice clock (HSE incidents owns them), the muster list (attendance owns it), alarm hardware, a call-out or paging system, and UI layouts.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 1. Scope

A site needs one page that answers "who do I call, in what order, for this emergency". The owner's list row says "Everyone knows who does what in an emergency". This design gives each project a tree: for each kind of emergency, an ordered list of calls to make, built on the project organisation chart (U-61) and a short list of external services.

### 1.1 In scope for R1

| Item | Notes |
| --- | --- |
| Five emergency kinds: `fire`, `injury`, `collapse`, `utility_strike`, `security` | Section 2.2. The list is fixed in `packages/contracts` and is not free text |
| For each kind, an ordered call list of **internal positions** (HSE manager, site manager, first aiders, fire wardens) and **external contacts** (UAE emergency numbers, the nearest hospital, Civil Defence) | Section 2.3 |
| Phone numbers stored as data, with a source and a verification state | Sections 2.4 and 3 |
| A project emergency page, visible to every project participant, and to workers on the site kiosk | Sections 5 and 7 |
| A printable bilingual site poster through an ADR-0017 document job | Section 6 |
| Edits by the HSE manager only, each one audited, with a 90-day reconfirmation task | Sections 4 and 9 |

### 1.2 Deferred and out

| Item | Why and when |
| --- | --- |
| A call-out system that rings people for the site | Out. The platform shows who to call. It never dials, sends an SMS to a crowd or runs a muster. Attendance owns the muster |
| Emergency numbers for each emirate's utilities, coast guard and search and rescue | Entered per project as data, marked UNVERIFIED until a person confirms (section 3) |
| Drill logs and emergency-plan approval by an authority | R2, with HSE core |
| Hospital capability and travel time | Out. The nearest hospital is a name, a number and an address that the HSE manager enters |

### 1.3 Money

The tree holds no money (R7). Every project table is class WSH, and the reference table is class TEN. The money guard runs on every free-text field.

## 2. Data model

### 2.1 Conventions

Plain plural `snake_case` tables, the common envelope of spec 01 §4.1 (`id`, `tenant_id`, `project_id`, `owner_org_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version`, `deleted_at`), `text` with `CHECK` for enums. Every unique index and foreign key starts with `tenant_id` and `project_id`. `ENABLE` and `FORCE ROW LEVEL SECURITY`. Migration `NNNN_hse_emergency_tree.sql`, forward-only, numbered in merge order (RULINGS §7). JSON uses camelCase.

### 2.2 `emergency_plans` (class WSH)

One row per project. It carries the review state, not the contacts.

| Column | Type | Notes |
| --- | --- | --- |
| `status` | text | `draft` until the HSE manager first confirms, then `confirmed` |
| `confirmed_at`, `confirmed_by` | | The last confirmation |
| `next_review_on` | date | `confirmed_at` plus 90 days (product default, configurable per tenant) |
| `changed_since_confirmation` | boolean | Set by any edit after a confirmation. Cleared by the next confirmation |
| `site_address_en`, `site_address_ar` | text NULL | The address a caller reads out. S0, money guard applies |
| `site_gate_note` | text NULL | Where the ambulance meets a guide. S0, at most 200 characters |

Unique `(tenant_id, project_id)`.

### 2.3 `emergency_entries` (class WSH)

One row is one line of one call list.

| Column | Type | Notes |
| --- | --- | --- |
| `emergency_kind` | text | CHECK in `fire`, `injury`, `collapse`, `utility_strike`, `security` |
| `call_order` | integer | 1 is called first. Unique with the kind among active rows |
| `entry_kind` | text | CHECK in `position`, `named_contact`, `external` |
| `role_label_en`, `role_label_ar` | text | What the caller sees, for example "Fire warden, podium". At least one non-blank. S0 |
| `position_id` | uuid NULL | Required when `entry_kind = 'position'`. A seat on the chart (`project_position`) |
| `participant_id` | uuid NULL | Required when `entry_kind = 'named_contact'`: the employer of the person. Composite foreign key |
| `contact_name` | text NULL | Required when `entry_kind = 'named_contact'`. A first aider or a fire warden who holds no seat on the chart |
| `external_id` | uuid NULL | Required when `entry_kind = 'external'`. Points to a row of `emergency_external_contacts` |
| `phone` | text NULL | The dialable number for a `position` or `named_contact` entry. Required for those kinds, NULL for `external` (the external row holds it). CHECK `phone ~ '^\+?[0-9]{3,15}$'` |
| `phone_basis` | text NULL | `site_issued` or `work`. A personal number is refused (section 3.3) |
| `instruction_en`, `instruction_ar` | text NULL | One short line: "Do not move the casualty". At most 160 characters, S0, money guard applies |
| `show_name_on_kiosk` | boolean | Default false. When false the kiosk shows the role label and phone, never the name (section 7) |
| `status` | text | `active` or `retired` |

CHECK that exactly the fields of the entry kind are set. Unique `(tenant_id, project_id, emergency_kind, call_order) WHERE status = 'active'`.

A `position` entry does **not** copy the holder's name. The name is read from `position_holder` at read time, so the tree follows a change of holder on the chart. It does **not** use the holder's work phone from the chart, because that phone follows `contact_visibility` and can be hidden. The emergency phone is its own field, entered by the HSE manager, so the tree never depends on the chart's privacy setting. The chart's rule "no personal phone column exists" is kept: this design adds no phone column to the chart.

### 2.4 `emergency_external_contacts` (class WSH) and `emergency_public_numbers` (class TEN)

**`emergency_public_numbers`** is reference data, owned by the platform, seeded by a migration and changed only by a migration (like `staff_role`). One row per public service.

| Column | Notes |
| --- | --- |
| `code` | `uae_police`, `uae_ambulance`, `uae_civil_defence` |
| `label_en`, `label_ar` | The service name |
| `phone` | `999`, `998`, `997` |
| `source_url`, `source_checked_on` | The official page and the day a person checked it |
| `verification` | `verified` or `unverified`. A number is `verified` only when an official UAE government page states it and a person read that page |
| `scope_note` | For example "from anywhere in the UAE" |

**`emergency_external_contacts`** holds the project's own external lines: the nearest hospital, a clinic, the Civil Defence station, a utility emergency line, the site security control room.

| Column | Notes |
| --- | --- |
| `service_kind` | CHECK in `police`, `ambulance`, `civil_defence`, `hospital`, `clinic`, `utility`, `security`, `other` |
| `label_en`, `label_ar` | Name of the service. S0 |
| `public_number_code` | NULL, or a `code` of `emergency_public_numbers`. When set, `phone` is NULL and the national number is used. This is how the project points at 999, 998 and 997 without retyping them |
| `phone` | NULL when `public_number_code` is set, otherwise required. Same CHECK as section 2.3 |
| `address_en`, `address_ar` | NULL for a service that has no site address. S0 |
| `source_url`, `source_checked_on` | Optional. For a number the HSE manager took from an official page |
| `verification` | `verified`, `unverified` or `tenant_entered`. The default is `unverified`. A project number can only be `verified` when `source_url` and `source_checked_on` are set (CHECK) |
| `status` | `active` or `retired` |

Indexes: `(tenant_id, project_id, service_kind, status)`. No money column anywhere (fitness test).

### 2.5 Table registry

| Table | Class | Notes |
| --- | --- | --- |
| `emergency_public_numbers` | TEN | Reference data, read by every tenant, written only by migration |
| `emergency_plans` | WSH | Section 2.2 |
| `emergency_entries` | WSH | Section 2.3 |
| `emergency_external_contacts` | WSH | Section 2.4 |

The chart is never joined to a document or status table (AC-SD-26), and neither is this design: a fitness test asserts that no query of the `emergency` module joins `person_document`, `person_site_status` or any PRV table.

## 3. Phone numbers as data

### 3.1 The UAE public numbers

| Code | Number | Service | Source | State |
| --- | --- | --- | --- | --- |
| `uae_police` | 999 | Police | [u.ae, Handling emergencies](https://u.ae/en/information-and-services/justice-safety-and-the-law/Safety/handling-emergencies). The page, "Updated on: 30 Nov 2026", reads "999 for Police" | Verified. Read 2026-12-07 |
| `uae_ambulance` | 998 | Ambulance | The same page: "998 for Ambulance", and "Call for the ambulance on 998 (from anywhere in the UAE)" | Verified. Read 2026-12-07 |
| `uae_civil_defence` | 997 | Civil Defence, fire department | The same page: "997 for Fire Department (Civil Defence)", and "Call civil defence on 997 (from anywhere in the UAE)" | Verified. Read 2026-12-07 |

The Ministry of Interior emergency page (`moi.gov.ae/en/about.moi/content/emergency.contact.aspx`) answered HTTP 503 twice on 2026-12-07 and was **not read**. It is not cited. HSE incidents (`04-hse-incidents.md` N-2) already uses 999 and 997 from the Dubai Municipality safety guide. That source agrees, and it is a Dubai text, so it is not the national source.

### 3.2 Numbers that are not seeded

The same u.ae page lists other lines, with emirate-specific variants. They are **not** shipped as national data. Each is entered per project by the HSE manager as `tenant_entered`, or left out.

| Line | What the page says | State |
| --- | --- | --- |
| Coast guard 996 | "996 for Coastguard". The marine section differs by emirate (Abu Dhabi: National Guard on 996, Dubai: a Dubai Coast Guard number, other emirates: police on 999) | **UNVERIFIED** as a national site number. Not seeded |
| Search and rescue 995 | "995 for Find and Rescue" | **UNVERIFIED** for a construction site. Not seeded |
| Electricity failure 991 | "991 for electricity failure". The power and water section differs by emirate (Abu Dhabi 8002332, Dubai and Sharjah 991, other emirates 8003392) | **UNVERIFIED** as a national number. Not seeded. A utility strike entry uses the project's own utility line, entered by the HSE manager |
| Dubai Municipality 800900 and DDA 800-4-DDA (332) | In `04-hse-incidents.md` N-2 and N-3 | Authority notice, not a call-first number. HSE incidents owns them. Not part of this tree |
| Any hospital or clinic number | No official source for a site's nearest hospital | **UNVERIFIED** by design. The HSE manager enters it, and the poster marks every `unverified` number |

### 3.3 Rules

| Id | Rule |
| --- | --- |
| R-EM-1 | A phone is stored as digits with an optional leading `+`. Display formatting is done on read. A number is never stored inside free text |
| R-EM-2 | A `position` or `named_contact` phone must be `site_issued` or `work`. The edit screen says so, and the HSE manager confirms the person agreed to the number being shown to every project participant. A personal mobile number needs the person's own written consent, which the platform does not store. **UNVERIFIED:** whether PDPL treats a work number shown to all participants as personal data needing a basis is a counsel question (question Q-EM3) |
| R-EM-3 | A number is `verified` only with a `source_url` and a day a person read it. Every other number is shown with an UNVERIFIED mark on the page and the poster |
| R-EM-4 | A number marked `verified` is shown as such until the source is older than 12 months (product default), then the reconfirmation task lists it for a re-check |
| R-EM-5 | The platform never dials, texts or notifies a crowd because of this tree. It displays and prints |

## 4. Who owns it and who may edit

The HSE manager owns the tree. The permission is `emergency_plan:edit`, with the ABAC rule written out as for `blocker:edit`: the caller's participant has party type `main_contractor` or `enabling_contractor` and the caller holds the string. Default holders: HSE manager (Contractor). The Project manager (Contractor) holds it as the stand-in, so the tree is not locked while the HSE seat is vacant. Every other role holds `emergency_plan:view`, which goes to every login party type.

| Caller | May |
| --- | --- |
| HSE manager (main contractor) | Create, change, reorder and retire entries and external contacts, edit the plan header, confirm the plan |
| Project manager (main contractor), as stand-in | The same |
| Every other login participant | Read. A write returns `403 FORBIDDEN` |
| A worker at a kiosk | Reads the kiosk projection only (section 7) |

A subcontractor's HSE officer cannot edit the tree. They tell the HSE manager, and the HSE manager edits it. The tree is one document for the whole site.

A **suggested** set of entries is offered when the plan is created, from the chart: for each kind, the HSE manager seat, the construction manager seat and the project manager seat, and the national number for the kind (fire: 997 first, injury: 998 first, collapse: 997 and 998, utility strike: 997 and the utility line, security: 999). The suggested rows are marked `suggested` and are not active until the HSE manager confirms them, as for chart seats (`staff-and-company-documents.md` §7.2). The order above is a product suggestion. **UNVERIFIED:** no official text read says in which order a UAE site must call. The HSE manager sets the order.

## 5. Reading it

### 5.1 Who sees what

| Reader | Sees |
| --- | --- |
| Every project participant with a login | The whole tree: the five lists, each line with the role label, the holder's name (from the chart, or the named contact), the phone, the verification state, the instruction, the address and the gate note |
| A record-only party | Nothing. It never logs in |
| A worker at a site kiosk | The kiosk projection (section 7) |
| The assistant (L-048) | The same `GET` routes as the asking user. No other path |

The tree shows site status, which is visible up and down the chain (L-039). It shows no document, no status of a person and no money. A holder who left the chart disappears from the read on the next read, and the entry shows "seat vacant, call the next".

### 5.2 Vacant and stale lines

A `position` entry whose seat has no active holder is flagged `vacant` on the read and is skipped by the poster's numbering with a printed "seat vacant". A phone `verified` more than 12 months ago is flagged `recheck`. An unconfirmed plan, or one past `next_review_on`, shows a banner to every reader: "last confirmed on", with the date.

## 6. The site poster

The poster is an ADR-0017 document job.

| Aspect | Value |
| --- | --- |
| Template | `hse.emergency_poster`, version 1, in `packages/doc-templates` |
| `commercialScope` | `none` (no money, no CON rows) |
| `audience` | The requester |
| Page | A3 portrait (and A4 on request), English and Arabic side by side, large type, no colour-only meaning, the national numbers in the first band |
| Content | The project name, the site address and gate note, then for each of the five kinds the ordered list: number, role label, a person's name only where `show_name_on_kiosk` is true (a switch on the line, off by default; the role label always prints), phone, instruction. For an outside service its name and address print in both languages. Every number that is not `verified`, `tenant_entered` included, carries a printed mark. One A3 sheet in two columns holds the plan; on any further page the title, the DRAFT band, the address and the confirmation date repeat. A footer with the plan's last confirmation date and "printed on" date. **Why names are off by default:** the poster is a wall display and the kiosk is shared and unattended, so a name shown there is read by whoever walks past. A company that has left the project takes its lines off the tree and the poster, and the plan asks to be confirmed again; the confirmation retires them. A list holds at most 50 lines |
| Permission | `emergency_plan:view` and `report:export` |
| Route | `POST /v1/projects/{projectId}/document-templates/hse.emergency_poster/jobs`, result at `/v1/projects/{projectId}/document-jobs/{jobId}` (ADR-0017, R5) |

**As built (M08-5a).** The poster is a print page of the browser, not a document job. The print button reads `GET /emergency-plan/poster` first (`emergency_plan:view`): it answers `422 EMERGENCY_PLAN_EMPTY` while no list has an active line, and records `emergency.poster_printed`. It does not ask for `report:export`, which the HSE manager who keeps the plan does not hold, and the sheet carries nothing the page does not show. Printing from the browser menu records nothing.

A draft plan prints with a "DRAFT, not confirmed" band across the page, so a poster is never mistaken for the confirmed one. A plan with no active entry in any kind is `422 EMERGENCY_PLAN_EMPTY` and no job is created. The poster carries the numbers as they were at job time, and the job's snapshot follows ADR-0017 D7.

## 7. The site kiosk

Workers hold no login (L-032, L-033), so the kiosk is where they see the tree. The kiosk is an installable web route in kiosk mode with a device key (`06-site-attendance.md` §8, ADR-0010).

- The kiosk route `/kiosk/emergency` is reached from the kiosk home screen with one large button, on every kiosk state, including when the device is offline and when the attendance list is stale.
- The data comes from `GET /v1/kiosk/emergency`, authenticated by the device's signature like the other kiosk reads, and returns the **kiosk projection**: the five lists with role label, phone, instruction, verification mark and, only where `show_name_on_kiosk` is true, the name. It never returns a chart name by default, an address of a person or any status.
- The kiosk caches the latest projection in the same encrypted store as its authorisation list, and refreshes it at heartbeat. An emergency page must work with no network, so the cache is never refused for staleness. The page shows "last updated" with the date and a banner when the cache is older than 7 days (product default). The cache is wiped when a device is reported lost, as the list is.
- A revoked device is refused with the reason `DEVICE_REVOKED`, as ADR-0010 says for every endpoint except the quarantine route. This route has no exception. The kiosk wipes its cached page when it learns the state, as it wipes its authorisation list. A revoked kiosk therefore shows no emergency page, and the people at the gate use the poster.
- The kiosk never takes an emergency report or a hazard report (R-57 of spec 06, L-032). It only shows the page.

## 8. API

Base path `/v1/projects/{projectId}` (R5). JSON is camelCase. Errors are `application/problem+json` with `code` and `requestId`. Every `POST` takes `Idempotency-Key` (R6). Every `PATCH` needs `If-Match` and answers with `ETag` and `rowVersion`, and a stale one is `409 STALE_VERSION` (R2). A missing or hidden path id is `404 NOT_FOUND`. A body id that is missing or hidden is `422 REFERENCE_INVALID` (R4). Lists are keyset-paged, `limit` at most 100.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /emergency-plan` | `emergency_plan:view` | The plan header, with `status`, `confirmedAt`, `nextReviewOn`, `changedSinceConfirmation`, and the five lists in call order, each line resolved: holder name, `vacant`, `recheck`, the verification state. One query, no per-line queries (query-count test) |
| `PATCH /emergency-plan` | `emergency_plan:edit` | `If-Match`. Address and gate note. Sets `changedSinceConfirmation` |
| `POST /emergency-plan:confirm` | `emergency_plan:edit` | Activates suggested rows, sets `confirmedAt` and `nextReviewOn`, clears the changed flag. `422 EMERGENCY_PLAN_EMPTY` when no kind has an active entry |
| `GET`, `POST /emergency-entries` | `emergency_plan:view`, `emergency_plan:edit` | Filter `emergencyKind`, `status`. `422 EMERGENCY_ORDER_TAKEN`, `422 EMERGENCY_ENTRY_INVALID` (fields do not fit the entry kind), `422 EMERGENCY_PHONE_INVALID`, `422 EMERGENCY_PHONE_BASIS_REQUIRED`, `422 MONEY_IN_TEXT` |
| `PATCH /emergency-entries/{entryId}` | `emergency_plan:edit` | `If-Match` |
| `POST /emergency-entries:reorder` | `emergency_plan:edit` | Body: kind and the ordered ids. One transaction, so the unique order never breaks. `422 EMERGENCY_REORDER_INCOMPLETE` if the ids are not exactly the active ones of that kind |
| `POST /emergency-entries/{entryId}:retire` | `emergency_plan:edit` | Body `reason` |
| `GET`, `POST /emergency-external-contacts` | `emergency_plan:view`, `emergency_plan:edit` | `422 EMERGENCY_VERIFICATION_SOURCE_REQUIRED` for `verified` without a source and a check day |
| `PATCH /emergency-external-contacts/{contactId}` | `emergency_plan:edit` | `If-Match` |
| `POST /emergency-external-contacts/{contactId}:retire` | `emergency_plan:edit` | Body `reason` |
| `GET /emergency-public-numbers` | `emergency_plan:view` | The TEN reference list (platform data, read-only) |
| `POST /document-templates/hse.emergency_poster/jobs` | `emergency_plan:view`, `report:export` | Section 6 |
| `GET /v1/kiosk/emergency` | Device signature (ADR-0010) | Not project-prefixed, as the other kiosk routes. The kiosk projection of section 7 |

Proposed problem codes: `EMERGENCY_PLAN_EMPTY`, `EMERGENCY_ORDER_TAKEN`, `EMERGENCY_ENTRY_INVALID`, `EMERGENCY_PHONE_INVALID`, `EMERGENCY_PHONE_BASIS_REQUIRED`, `EMERGENCY_REORDER_INCOMPLETE`, `EMERGENCY_VERIFICATION_SOURCE_REQUIRED`. They go into the code catalogue in `packages/contracts`.

## 9. Events, notifications, audit, observability

**Events** are thin (ADR-0013 D6): `emergency_plan.changed.v1` with the project id, the status and the kind of change, no phone and no name. It has one consumer, the kiosk cache invalidation (a heartbeat flag).

**Notifications** go only through the ADR-0015 planner. The reconfirmation task (`hse.emergency_plan_review`, class `deadline`) goes to the HSE manager and the stand-in 14 days before `next_review_on`, again on the day, and escalates to the main contractor PM once if nobody confirms within 7 days after it. A vacant seat on a call list (no active holder) notifies the HSE manager once (class `activity`). A notification carries the project name and the date only, never a phone number.

**Audit** (ids, versions and hashes only): `emergency.entry_created`, `emergency.entry_changed`, `emergency.entry_retired`, `emergency.reordered`, `emergency.external_changed`, `emergency.plan_changed`, `emergency.plan_confirmed`, `emergency.poster_printed`. A phone change records the old and new phone as hashes with the entry id, never the number. The audit log holds no phone number and no name.

**Observability.** Logs carry `requestId`, `tenantId`, `projectId` and entry ids, never a phone or a name. Metrics: `emergency_entries_active{kind}`, `emergency_plan_age_days`, `emergency_unverified_numbers`, `emergency_kiosk_reads_total{result}` and `emergency_vacant_lines`. Troubleshooting: when a poster job fails with `EMERGENCY_PLAN_EMPTY` the problem body names the kinds that have no entry. When a kiosk shows a stale banner, the heartbeat response carries the plan version it holds, so support compares it with the server.

## 10. Security and threats (Standards §7)

| Threat | Control |
| --- | --- |
| A subcontractor edits the tree | `emergency_plan:edit` is limited to the main contractor (section 4). AC-EM-7 |
| A wrong number is planted to misdirect a call | Edits are audited with the actor. The plan flags `changedSinceConfirmation`, every reader sees "last confirmed on", and an unverified number is marked. Confirmation is by the HSE manager only |
| A personal phone number leaks to every participant | R-EM-2: only site-issued or work numbers. The audit log holds hashes. The chart's privacy rule is not weakened, because the tree has its own field |
| A worker's name is shown to the whole kiosk crowd | `show_name_on_kiosk` defaults to false. AC-EM-10 |
| The kiosk is used to read more than the tree | `GET /v1/kiosk/emergency` returns the projection only, and the device signature is checked as for every kiosk read. AC-EM-11 |
| The tree is read through the attachment or search routes | It has no attachments and is not indexed. The assistant reads through the same `GET` routes as the user |
| A price is written in an instruction | Structural rule (no money column) and the money guard. AC-EM-9 |
| The tree joins a person's documents | A fitness test fails the build on such a join (section 2.5) |

## 11. Acceptance criteria

| Id | Criterion |
| --- | --- |
| AC-EM-1 | The HSE manager of the main contractor builds the fire list with the national fire number first, a fire warden (named contact) second, the HSE manager seat third. The read returns the list in that order, with the holder's name from the chart for the seat |
| AC-EM-2 | The five kinds each hold an independent ordered list. A second active entry with the same kind and order is refused with `422 EMERGENCY_ORDER_TAKEN` under 20 parallel requests, leaving one row. Reorder is atomic |
| AC-EM-3 | A `position` entry follows the chart. When the holder of the seat changes, the next read shows the new name, and when the seat has no holder the line is flagged `vacant` |
| AC-EM-4 | The national numbers 999, 998 and 997 come from `emergency_public_numbers` with their source and check day. A project entry that points at one of them stores no phone of its own |
| AC-EM-5 | A project phone marked `verified` without a source and a check day is refused with `422 EMERGENCY_VERIFICATION_SOURCE_REQUIRED`. Every number that is not `verified` is returned, rendered and printed with an UNVERIFIED mark |
| AC-EM-6 | Every project participant with a login reads the whole tree. A user of a project the caller does not belong to gets `404 NOT_FOUND`. A record-only party has no read |
| AC-EM-7 | A user of a subcontractor, a consultant or the developer gets `403 FORBIDDEN` on every write route. The HSE manager and the main contractor PM succeed |
| AC-EM-8 | Every create, change, reorder, retire and confirm writes one audit entry with the actor. A phone change stores hashes and no number. The audit log of the test holds no phone string |
| AC-EM-9 | An instruction or an address with an amount is refused with `MONEY_IN_TEXT` and changes no row. No table has a money column (fitness test) |
| AC-EM-10 | The kiosk projection returns the role label and phone for every entry, and a name only where `show_name_on_kiosk` is true. A chart holder's name never appears when the flag is false |
| AC-EM-11 | `GET /v1/kiosk/emergency` answers only to a valid device signature. An unsigned call, a call with a bad signature and a call for another project's device are refused. It returns no data other than the projection |
| AC-EM-12 | The kiosk shows the emergency page with no network, from its cache, and shows a banner when the cache is older than 7 days. The page is reachable from every kiosk state |
| AC-EM-13 | The poster job produces a bilingual A3 PDF with the five lists, the verification marks and the confirmation date. A draft plan prints the "DRAFT" band. An empty plan is `422 EMERGENCY_PLAN_EMPTY`. The job's `commercialScope` is `none` |
| AC-EM-14 | A confirmed plan with an edit shows `changedSinceConfirmation`. The reconfirmation task reaches the HSE manager 14 days before `next_review_on`, and escalates once to the main contractor PM when unconfirmed 7 days after |
| AC-EM-15 | No query of the module joins a PRV table, a person document or a person's site status (fitness test on the repository code) |
| AC-EM-16 | The assistant answers "who do I call for a fire" from `GET /emergency-plan` as the asking user, with the same numbers and marks the user sees |

## 12. Slice plan

Each slice is one PR under 400 changed lines of non-generated code, with the migration and tests listed.

| Slice | Scope | Tests |
| --- | --- | --- |
| EM1 Tables and reads | The four tables, `emergency_public_numbers` seeded with 999, 998 and 997, the read route, RLS | RLS fitness (classes, FORCE, composite keys, no money column, no PRV join), AC-EM-4, AC-EM-6, AC-EM-15, query-count |
| EM2 Edits and confirmation | Entries and external contacts routes, reorder, confirm, the suggested set, audit, the edit permission | AC-EM-1 to AC-EM-3, AC-EM-5, AC-EM-7 to AC-EM-9, AC-EM-2 under parallel load |
| EM3 Poster | The `hse.emergency_poster` template and the job | AC-EM-13, a snapshot test of the layout in both languages |
| EM4 Kiosk and reminders | The kiosk projection and route, the cache, the reconfirmation task | AC-EM-10 to AC-EM-12, AC-EM-14 |
| EM5 Web | The tree screen, the edit screens, the vacant and recheck flags, English and Arabic | axe, keyboard and RTL checks, Playwright: the HSE manager edits, a subcontractor reads |

Mutation checks for the reviewer: return the chart name to the kiosk when the flag is false, let a non-main-contractor edit, let `verified` pass with no source, store a phone in the audit entry, refuse the kiosk cache for staleness, join a PRV table. Each must fail a test.

## 13. Requests, dependencies and questions

### 13.1 Catalogue and design requests

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

| Id | Request |
| --- | --- |
| ER-1 | Spec 01 §3.3: add the resource `emergency_plan` with the standard actions `view` and `edit`. Owner spec 04, release R1, project scoped. `view` goes to every login party type. `edit` goes to HSE manager and Project manager (Contractor), with the written-out rule of section 4. The HSE manager role in spec 01 §3.4 gets `emergency_plan:view` and `emergency_plan:edit` |
| ER-2 | `docs/design/06-site-attendance.md` §8: add the route `/kiosk/emergency`, the cached projection and the heartbeat flag. Leader's pass, together with slice EM4 |
| ER-3 | ADR-0017 template list: register `hse.emergency_poster` (`commercialScope: none`) |
| ER-4 | `docs/design/04-hse-core.md` §1: list the emergency tree as an HSE feature that reads the chart, and point at this design |

### 13.2 Dependencies

| Id | Dependency |
| --- | --- |
| ED-1 | The organisation chart tables `project_position` and `position_holder` (`staff-and-company-documents.md` §2.8) |
| ED-2 | ADR-0017 document jobs, ADR-0015 planner, ADR-0013 outbox |
| ED-3 | The kiosk and device signature of ADR-0010 and `06-site-attendance.md` |

### 13.3 Open questions

| Id | For | Question | Recommendation |
| --- | --- | --- | --- |
| Q-EM1 | Leader | Does the demo need an HSE manager persona who can sign in? The seed's HSE manager (`pos-gc-hse`) has no persona | Yes for the demo story. Add the persona to `02-parties.yaml`, or let Faris Delacroix (main contractor PM, stand-in) edit. This design allows both |
| Q-EM2 | Leader | Should a revoked kiosk keep showing the emergency page from its cache? | **Decided (leader review of #137):** no. A revoked device gets `DEVICE_REVOKED` like every other non-quarantine endpoint, with no exception (ADR-0010). The printed poster is the fallback |
| Q-EM3 | Counsel | Is a site-issued work number, shown to every project participant, personal data under PDPL, and what basis covers it? | **UNVERIFIED.** Keep R-EM-2 until counsel answers |
| Q-EM4 | Owner | Which emirates and free zones must the first release cover for the hospital and utility lines? | Business question. The tree is data, so any emirate works. Only the seed's hospital line depends on it |

## 14. Seed records for the seed worker

The seed worker adds these to `docs/design/demo-seed/` and the checker. This design does not edit the seed. The seed README says "there are no phone numbers (the schema has no phone field)". That rule must change in the same PR, for this file only. Propose `13-provisional-emergency.yaml`, with the top-level key `provisional_emergency`, as the README requires for provisional files (slot `12` is proposed for the responsibility matrix, `docs/design/responsibility-matrix.md` §12).

**Phone rule for the seed (demo safety).** The three UAE public numbers are real and public, and are stored as written. Every other number in the seed is **fictional and cannot ring anyone**: the form `+971 00 000 NNNN`, where `00` is not a valid UAE network code. The checker refuses any other phone in the file, refuses a phone with a valid UAE mobile prefix, and refuses a number that does not match this form or one of the three public numbers.

| Record | Fields |
| --- | --- |
| Plan | `status: confirmed`, `confirmed_day: -20`, `next_review_day: 70`, `site_address_en: 'Larkspur Heights Tower, fictional plot 000'`, `site_gate_note: 'Gate 2, main entrance, ambulance meets a guide at the barrier.'` |
| Public numbers | `uae_police` 999, `uae_ambulance` 998, `uae_civil_defence` 997, each with the u.ae source and `checked_on: 2026-12-07`, `verification: verified` |
| External `ext-hospital` | `service_kind: hospital`, label "Harbour General Hospital (fictional)", `phone: '+971 00 000 0101'`, `verification: unverified`, address "Fictional road 1" |
| External `ext-civil-defence-station` | `service_kind: civil_defence`, `public_number_code: uae_civil_defence` |
| External `ext-ambulance` | `service_kind: ambulance`, `public_number_code: uae_ambulance` |
| External `ext-police` | `service_kind: police`, `public_number_code: uae_police` |
| External `ext-utility` | `service_kind: utility`, label "Utility emergency line (fictional)", `phone: '+971 00 000 0102'`, `verification: tenant_entered` |
| External `ext-control-room` | `service_kind: security`, label "Site security control room", `phone: '+971 00 000 0103'`, `verification: tenant_entered` |
| Fire list | 1 external `ext-civil-defence-station` (instruction "Raise the alarm, then call 997"), 2 named contact "Fire warden, podium" (employer `gc-ironbark`, a fictional name, `phone: '+971 00 000 0111'`), 3 position `pos-gc-hse`, 4 position `pos-gc-cm`, 5 position `pos-gc-pm` |
| Injury list | 1 external `ext-ambulance` (instruction "Do not move the casualty"), 2 named contact "First aider, tower" (`gc-ironbark`, `phone: '+971 00 000 0112'`), 3 external `ext-hospital`, 4 position `pos-gc-hse`, 5 position `pos-gc-pm` |
| Collapse list | 1 external `ext-civil-defence-station`, 2 external `ext-ambulance`, 3 position `pos-gc-hse`, 4 position `pos-gc-pm` |
| Utility strike list | 1 external `ext-utility`, 2 external `ext-civil-defence-station`, 3 position `pos-gc-hse`, 4 position `pos-gc-cm` |
| Security list | 1 external `ext-control-room`, 2 external `ext-police`, 3 position `pos-gc-cm`, 4 position `pos-gc-pm` |
| Entry phones for positions | `pos-gc-hse` `'+971 00 000 0121'`, `pos-gc-cm` `'+971 00 000 0122'`, `pos-gc-pm` `'+971 00 000 0123'`, each `phone_basis: site_issued` |
| Kiosk flag | `show_name_on_kiosk: false` on every entry except the fire warden, which is `true` |

If the demo needs a vacant-seat story, the seed worker leaves one named seat in a second list with no holder. Check before adding: every `position` id exists in `06-provisional-organisation.yaml` and belongs to `gc-ironbark`; the checker enforces that every entry's kind-specific fields are set, that `call_order` is unique per kind, that `verified` rows have a source and a check day, and that every phone matches the fictional form or a public number.

**Arabic, for a native reader to check.** The seed file `13-provisional-emergency.yaml` carries an Arabic text beside every English label, instruction and address (`*_ar`). They are drafts: the site address and gate note, the six contact labels, the hospital address, the five role labels and the two instructions.

Demo story: Faris Delacroix (`u-faris`, main contractor PM, the stand-in editor) opens the emergency page, sees the five lists, reorders the injury list and prints the poster. Tomas Haddad (`u-tomas`, site engineer, no edit rights) reads the same page and gets `403` if he tries to edit. At the service-gate kiosk a worker taps the emergency button with the network cut and still sees the fire list. The UNVERIFIED mark shows on the fictional hospital line, which tells the sales audience how the platform treats numbers it cannot prove.
