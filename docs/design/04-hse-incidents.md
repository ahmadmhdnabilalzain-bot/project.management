# Design 04: HSE incidents, R1

- **Status:** Draft, revised after the leader's review of PR #91 (FIX round 1)
- **Implements:** site incident handling, owner instruction L-047 ("Even incidents on site need to have the ability to be handled."). Spec 04 §5.6 (incident and statutory notification), §6.5 (R-36 to R-39), §3.5 (field sensitivity), §7 (UAE-5, UAE-6, UAE-7) and BP-7.3.3, BP-7.3.4
- **Reads with:** spec 01 §3.2 (ABAC A1 to A9), §3.3 (catalogue), R-38, R-46, R-54; `docs/security/data-classification.md`; `docs/security/threat-model.md`; `docs/product/INTEGRATION_MAP.md` (E-03, E-19, E-33, ports P-04, P-06); ADR-0005 with Amendments 2 and 4 (PR #62); ADR-0006 (rule packs); ADR-0007; ADR-0013; ADR-0014 (PR #43); ADR-0015 (PR #59); ADR-0017 (PR #60); `docs/api/conventions.md`; `docs/design/04-quality.md` (PR #82, the format and the shared pieces); `docs/design/blocker-register.md` (the `Blockers` port)
- **Binding inputs:** ledger L-016, L-023, L-026, L-032, L-039, L-040, L-046, L-047, and the leader rulings R1 to R9
- **Sibling design, referenced and not duplicated:** staff documents, branch `claude/p4-design-staff-documents`. That branch was not on the remote when this was written, so the link is one nullable column and one read port (section 3.4)

This is a technical design, not a spec. It decides how spec 04's R1 incident scope is built. It does not edit the spec, the catalogue, the integration map or any ADR. Everything it needs from them is a request in section 12. No permission string is invented: every `resource:action` in backticks exists in spec 01 §3.3, and requests are written as a resource and an action separately.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| H-1 | One module `hse` in `apps/api/src/modules/hse/`, split by feature: `incidents`, `notices`, `investigations`, `actions`, `statistics`. One public entry point (`index.ts`). No module imports its internals (Std §2). Observations and permits to work are not in it. | Std §2, L-032 |
| H-2 | An incident is the **event** (`incidents`, class WSH). Each injured person is an anonymous **case** (`incident_cases`, WSH). The person's identity, the medical details, the witness statements and the notice forms are in four **PRV** tables that only the employer reads by default, plus explicit access rows that the employer widens by user or by role. Statistics count cases. | Spec 04 §3.5: identity and health data private to the employer and named HSE roles. LTIFR and TRIR count injuries, not events |
| H-3 | Nothing decides that a deadline was missed. A statutory notice row holds the computed deadline and a recorded sent time. The API returns a **display state** computed at read time, worded as data ("the computed deadline has passed and no sent time is recorded"). There is no `Overdue` state. | Task rule; deviation from spec 04 §5.6 (D-1) |
| H-4 | Deadlines are rule-pack data per jurisdiction (ADR-0006). Only the two entries the leader's review confirmed (MoHRE 48 hours and DDA Circular 636) are seeded, with their source. Everything else, the Dubai Municipality entries included, ships empty and UNVERIFIED and is completed by a named person, with a source, before it counts. | ADR-0006, spec 04 §7 seeding policy |
| H-5 | Money is a CON sibling (`incident_costs`), guarded by the `contract_party` policy. WSH rows carry the bare flag `has_cost` and no amount, and events and notifications carry none (R7, R9). | L-039 |
| H-6 | A work stoppage after an incident is a blocker, raised through the `Blockers` port with reason `safety_hold`. The incident stores only a link (`incident_stoppages`). | R8, L-041 |
| H-7 | Statistics are computed on read from `incident_cases` and `man_hours`. No KPI is stored or edited. Every figure carries its normaliser, its definition version and a `provisional` flag. | Spec 04 R-38, R-39 |
| H-8 | Decisions go through the ADR-0014 engine (`04.incident` and `04.incident_action`). Notifications go through the ADR-0015 planner. Generated forms and reports go through ADR-0017 jobs. Numbers come from `NumberingService.allocateNumber`. No local copy of any of them. | R8 |
| H-9 | The foreman reports for a labourer or a crew. Labourers have no login and there is no kiosk or QR incident report. | L-032, spec 04 §3 |
| H-10 | Errors follow R3 and R4: `409` only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`, every other rule is `422` with its own code, a hidden path id is `404 NOT_FOUND`, a hidden body id is `422 REFERENCE_INVALID`. | `docs/api/conventions.md` |
| H-11 | The free-text fields of the WSH tables are not search-indexed, and a guard rail rejects a text that looks like an Emirates ID or an amount. The structural split (H-2, H-5) is the control. | Threat T-02 family, R7 |
| H-12 | R1 ships the class list that L-047 names, including dangerous occurrence, property damage and environmental. Spec 04 R-36 and upgrade U-87 put the last three in R2. The cost is one enumeration value each. See B-4. | L-047 |

## 1. Scope

### 1.1 In scope for R1

| Capability | Spec 04 / BP id | Section |
| --- | --- | --- |
| Report by any signed-in project user, a foreman reporting for a crew, with immediate actions | §5.6 Report, L-032 | 4, 7 |
| Classification: near miss, first aid, medical treatment, restricted work, lost time, fatality, dangerous occurrence, property damage, environmental | R-36, L-047 | 3.2, 4 |
| Statutory notification rows with computed deadlines, per jurisdiction, from rule packs | R-37, UAE-5, UAE-6 | 2, 3.6 |
| Investigation, root cause, contributing factors, witness statements | §5.6 Investigate | 3.7 |
| Corrective, preventive and immediate actions, verification, effectiveness check | L-047 | 3.8 |
| Work stoppage as a blocker, link to permits to work | R8, §5.5 | 5.2, 5.3 |
| Injured-person identity and medical details, private to the employer and named roles | §3.5 | 3.3, 3.4 |
| Cost and claim entries (CON) | L-039, G-18 | 3.9 |
| Man-hours, LTIFR, TRIR, hours and days since the last lost-time incident, owner dashboard feed | R-38, R-39, BP-7.3.4 | 6, 8.5 |
| Authority forms and the incident register as document jobs | ADR-0017 | 8.4 |
| Demo seed: one near miss, one lost-time incident closed with corrective and preventive actions | L-041 | 10 |

### 1.2 Deferred or owned elsewhere

| Item | Where it goes |
| --- | --- |
| Safety observations and hazard reports | HSE observation design (L-032: foreman raises them). An observation can be escalated to an incident through a `record_link`. Not designed here |
| Permits to work (issue, renewal, suspension) | The PTW design. This design links to a permit and never suspends one by itself (section 5.3) |
| Heat log, midday break | Spec 04 R-29 to R-31. A heat-illness case is an incident of class first aid or above and flows through this design |
| Staff documents and the injured person's employer file | The staff-documents design (branch `claude/p4-design-staff-documents`), by reference (section 3.4) |
| Insurance claim register | Spec 05 `InsuranceClaim` (G-18). This design stores cost entries and a claim reference only (section 3.9) |
| Occupational disease cases, workers' compensation amounts | Not stored. Compensation is a payment to a person and is wage-derived (S4). Out of R1 |
| Safety alerts broadcast to every party | R2. A thin read of class and location is possible after B-5 is answered |
| Offline reporting | R2 with native apps. The API is idempotent and `If-Match` protected so a queue can replay |
| Sensor, CCTV or AI hints on incidents | None. Injury detail is S3 and the data-classification page says no AI (ADR-0008 boundary) |

### 1.3 Non-goals

- No anonymous report. A QR on a location leads to sign-in (R-55, L-033). No kiosk reporting (L-032).
- The system does not file with any authority. It computes a deadline, produces the form, and records what a person says they sent (section 2.3).
- No automatic classification from text.

## 2. UAE reporting obligations

### 2.1 What was found, with sources

Fetched on 2026-12-07 from the official pages named. "Verified" means the text was read. Anything else is marked UNVERIFIED and is **not** seeded as a default (spec 04 §7 seeding policy).

| Id | Jurisdiction | Obligation | Source | Status |
| --- | --- | --- | --- | --- |
| N-1 | Federal (MoHRE) | All establishments report work injuries and occupational diseases to MoHRE. In case of an injury or death at the workplace the employer informs MoHRE **within 48 hours from the incident**. Channels: the MoHRE website, MoHRE-approved business service centres, the MoHRE app, other channels MoHRE specifies. Establishments with 50 or more workers keep a system for monitoring injuries and diseases, and exposure and injury records for at least five years after the worker's service ends | [u.ae, health and safety at the workplace](https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace) (page "updated 24 Sep 2026") | Verified (confirmed in the leader's review). **Also (second pass, `docs/research/rule-pack-sources.md` section 10, R2-01):** Cabinet Resolution No. 33 of 2022 asks for a report of a work injury to the medical authority, the police and the Ministry, and of an accident immediately. That instrument is named as an official source and is not yet confirmed by a professional. Which injury classes count (does a first-aid-only case?) is **UNVERIFIED**: Ministerial Resolution No. 657 of 2022 on handling work injuries is listed on that page and was not read |
| N-2 | Dubai Municipality (DM) | The contractor informs the Concerned Authority, the engineer and the Specialised Department immediately. Police on 999 for a serious accident or a lost-time injury that needs hospital transfer. Civil Defence on 997 and Police on 999 for a **fire, explosion, collapse of a structure or scaffold, or breakdown of a crane or other machinery** that may endanger employees. DM on 800900. Contractor and subcontractors then submit a written accident report **within 72 hours of its occurrence** on the DM-approved form (clause 2-4-5). The contractor keeps a site accident record for **five years** from the accident. A full investigation report goes to the Specialised Department on the approved forms (clause 2-4-6), with **no time limit stated** | DM, Safety Guide for Construction Works PDF, [dmpmedia.dm.gov.ae](https://dmpmedia.dm.gov.ae/uploads/2026/07/Safety-Guide-for-Construction-Works.pdf), clauses 2-4-5 and 2-4-6. The PDF text read on 2026-12-07 is headed "Code of Construction Safety Practice". Which document it is, and its date, is not confirmed. Decree No. (19) of 2025 on [dlp.dubai.gov.ae](https://dlp.dubai.gov.ae/Legislation%20Reference/2025/Decree%20No.%20(19)%20of%202025%20Concerning%20Safety%20in%20Construction%20Work.html) is the governing law | **Pending confirmation. Not seeded.** The text was read, but the document identity and currency are UNVERIFIED, so every Dubai Municipality entry ships empty until a person confirms the document. Whether a first-aid-only case or a near miss needs the written report is also UNVERIFIED |
| N-3 | Dubai Development Authority (DDA) zones | For a work-related **fatality, major injury or dangerous occurrence**: notify DDA immediately on 800-4-DDA (332), submit the Site Accident Report **within 1 working day**, and the Site Accident Investigation Report with documents **within 5 working days**. Failure leads to enforcement against the consultant and contractor | [DDA Circular 636, 17 October 2025](https://dda.gov.ae/-/media/A2371911433A46DF8D796EE42E1585F8.pdf) and the [Site Accident Investigation Report form](https://dda.gov.ae/-/media/1FC4C14F7D084AFBAC1B0F68D91B80CC.pdf) | Verified (confirmed in the leader's review). DDA does not define "major injury" in the circular, so the mapping of "major injury" to a class is **UNVERIFIED**. The weekend and holiday calendar that defines a DDA "working day" is **UNVERIFIED** |
| N-4 | Abu Dhabi (OSHAD-SF, Abu Dhabi Public Health Centre) | Incident notification and reporting timelines under the OSHAD-SF mechanism for incident reporting | ADOSH-SF Mechanism 11.0, version 4.0 (the current name of OSHAD-SF): a fatality within 24 hours, another serious incident within 3 working days at most, the investigation report within 30 calendar days, to the sector regulator (`docs/research/rule-pack-sources.md` section 10, R2-02) | Official source named, not yet confirmed by a professional. **Not seeded.** The project administrator enters recipient, deadline and source (section 2.2) |
| N-5 | Civil Defence, other emirates | Fire and explosion notification | Only the DM text above (997). No emirate-specific Civil Defence text was read | **UNVERIFIED** outside Dubai. The 997 call is shown as an immediate action where N-2 applies |
| N-6 | Sharjah and the northern emirates | Incident reporting rules | Sharjah: code of practice OSHJ-CoP-17 (Issue 3, May 2026), now published by Sharjah Police, which took over the functions of the dissolved SPSA (`docs/research/rule-pack-sources.md` section 10, R2-03). To Sharjah Police: a fatality within 24 hours, a reportable injury or dangerous occurrence within 72 hours, an occupational disease within 30 days. Ajman, Ras Al Khaimah, Umm Al Quwain, Fujairah: nothing found | Sharjah: official source named, not yet confirmed by a professional. Northern emirates: **UNVERIFIED**. No entry is seeded |
| N-7 | Insurers | Notice period of an insurance policy after an incident | Policy terms | Not a statute. Tenant data (U-87), **UNVERIFIED**, no default |

**By emirate and kind.** There is no single accident deadline. Every row also owes the federal report.

| Where | Kind | Deadline | To | Mark |
| --- | --- | --- | --- | --- |
| Federal, every emirate | Work injury or death | Accidents immediately, the Ministry within 48 hours | MoHRE, the police, the medical authority | The 48 hours to MoHRE: verified (N-1). Police, medical authority, immediate: official source named (R2-01) |
| Dubai Municipality | Accident | Call at once, written report within 72 hours | Police, Civil Defence, DM | Official source named (N-2) |
| Dubai, DDA zones | Fatality, major injury, dangerous occurrence | Call at once, report 1 working day, investigation 5 working days | DDA | Verified (N-3) |
| Dubai, DMCC and Trakhees zones | Serious incident | 24 hours. Trakhees also 72 hours for a minor one, in rules written for industrial operations | The zone authority | Official source named (R2-04) |
| Abu Dhabi | Fatality | 24 hours | Sector regulator (DMT for construction) | Official source named (R2-02) |
| Abu Dhabi | Other serious incident | 3 working days | As above | Official source named (R2-02) |
| Sharjah | Fatality | 24 hours from the pronounced death | Sharjah Police | Official source named (R2-03) |
| Sharjah | Reportable injury, dangerous occurrence | 72 hours | Sharjah Police | Official source named (R2-03) |
| Sharjah | Occupational disease | 30 days | Sharjah Police | Official source named (R2-03) |
| Ajman, Ras Al Khaimah, Umm Al Quwain, Fujairah | Any | No local rule found. The federal report applies | | Open |

The table records what the sources say. It does not change what is seeded: that stays a reviewed rule-pack change.

Consequence for the product: R1 seeds **only** the federal MoHRE entry and the two DDA entries. The Dubai Municipality entries, Abu Dhabi and everything else ship **empty and tenant-completed**, exactly as spec 04 §7 UAE-6 requires. When a person confirms the DM document, the entries are seeded by a reviewed rule-pack change with the source, and nothing else in this design moves. An empty entry shows "No verified deadline is configured for this authority. Enter one with its source" and creates no countdown.

### 2.2 The rule-pack entries

Rule keys live in the `rules` module (ADR-0006), effective-dated, with source, verification date and verifier. One entry per authority notice:

| Key | Jurisdiction | Applies to (cases and event classes) | Trigger | Duration | Recipient and channel |
| --- | --- | --- | --- | --- | --- |
| `hse.incident.notify.mohre` | Federal | Cases of class medical treatment, restricted work, lost time, fatality. **This class mapping is provisional and UNVERIFIED** (N-1: Ministerial Resolution No. 657 of 2022 was not read), the 48-hour duration is verified. First aid: configurable, default off, **UNVERIFIED** | `occurred_at` | 48 hours (elapsed, calendar) | MoHRE: website, service centre or app |
| `hse.incident.notify.dm.immediate` (**empty, UNVERIFIED, not seeded**) | Dubai | Fatality, lost time needing hospital transfer, and the occurrence types fire, explosion, structural collapse, scaffold collapse, crane or machinery breakdown | `occurred_at` | Immediate. No hours | Police 999, Civil Defence 997 where N-2 applies, DM 800900. Shown as a call to make, with a recorded time |
| `hse.incident.notify.dm.written` (**empty, UNVERIFIED, not seeded**) | Dubai | Accidents (cases of any injury class above first aid, dangerous occurrence, property damage). First aid and near miss: **UNVERIFIED**, default off | `occurred_at` | 72 hours (elapsed, calendar) | DM Specialised Department, the DM-approved form |
| `hse.incident.notify.dda.report` | DDA zones | Fatality, dangerous occurrence. "Major injury" mapped to lost time: **UNVERIFIED** | `occurred_at` | 1 working day | DDA Compliance, form or e-mail |
| `hse.incident.notify.dda.investigation` | DDA zones | Same as above | `occurred_at` | 5 working days | DDA Compliance, the investigation form |
| `hse.incident.notify.abu_dhabi` | Abu Dhabi | **Not seeded.** Section 2.1 gives 24 hours and 3 working days, unconfirmed | | **Empty** | |
| `hse.incident.retention.site_record` (**empty, UNVERIFIED, not seeded**) | Dubai | The site accident record | `occurred_at` | 5 years | Not a notice. Sets `retain_until` (section 8.6) |

Each entry has a structured value: `{ recipient, appliesTo: { caseClasses[], eventClasses[], occurrenceTypes[] }, trigger, duration: { unit: hours or working_days or immediate, amount }, calendarKey?, channels[], formRef? }`. The use case that classifies an incident calls `Rules.resolve(keys, { jurisdictions, at })` and snapshots, on each notice row, the `rule_key`, `rule_pack_version`, `source_url` and the resolved parameters. A later pack change never rewrites a stored notice. A project administrator may add a project-level entry for an UNVERIFIED authority with `source_url` and `verified_by`, which the rules module records. Statutory rules are not tenant-overridable; the project entry is data entry for a rule the pack does not yet hold (ADR-0006).

`working_days` needs a calendar. The calendar key is a rule-pack value (`uae.working_week`) and its content for a DDA working day is **UNVERIFIED** (N-3). Until a person confirms it, a `working_days` notice computes with Monday to Friday and the UAE public-holiday rule pack and is labelled "calendar not verified".

### 2.3 What the system does and does not do

| It does | It does not |
| --- | --- |
| Resolve the applicable rules at classification and create one notice row each, with `due_at` | Decide that a notice was late, or that an incident is notifiable |
| Show a countdown and the display state `upcoming`, `due_soon`, `computed_deadline_passed` or `no_verified_deadline` | Block work, or change a status because a time passed |
| Produce the authority form from the unmasked data for the HSE manager (ADR-0017 job) | Submit anything to an authority |
| Record `sent_at`, method, reference number and the attached form, entered by a person | Infer `sent_at` |
| Let the HSE manager record `not_required` with a reason when a person judges a rule does not apply | Hide the notice. A `not_required` notice stays visible with its reason and decider |
| Block **closing** while a required notice has neither a sent time nor a `not_required` decision (R-37) | Block the report, the classification or the investigation |
| Send reminders at 50%, 80% and 100% of the interval (timers, mandatory notification class) | Say "overdue" or "breach" anywhere in the product |

### 2.4 As built (M08-3a), where it differs from the text above

- **The limits are the `authority.clock.*` entries** of the authority rule packs, not a second set of `hse.incident.*` keys. Each notice copies the rule key, the pack version, the source and the mark.
- **Which class raises which clock event** is a table in `packages/rules/src/authority/incident-clocks.ts`. No professional has confirmed it, and it errs towards naming a deadline.
- **Production computes no deadline.** No professional has confirmed the packs, and ADR-0006 refuses an unconfirmed pack in production. Other profiles show each limit with its mark. Confirming the packs turns the deadlines on, with no code change.
- **The place of the site** (emirate and authority area) is stated at classification, because a project does not yet record it.
- **Classification is a route**, `PUT .../incidents/{incidentId}/classification` with `If-Match`, used for the first class and for a later one (which needs a reason). The engine steps of section 5.1 come with the investigation.
- **Notices:** `GET .../notices`, `PUT .../notices/{noticeId}/sent` and `.../not-required`. Method, reference and reason are shown only to the notifiers of the company that handles the incident. Reminders and the close check come with the investigation.
- **A second classification needs a reason** for a change of class, occurrence, place or lost days. The reason and the facts are kept in `incident_class_history`: the audit log holds no text.
- **After new facts, a notice judged not required is asked again.** The superseded row keeps its reason.
- **A death:** whoever reported an incident that was ever classified as a fatality cannot change its class or place, or waive a notice of it.
- **Investigation:** the person who starts it is the investigator. The investigation and its causes are read by the companies that handle the incident only.
- **Review by the consultant is not built.** A holder of `incident:close` in a handling company accepts or returns. For a serious class, whoever started the investigation, wrote a cause or submitted it neither accepts nor closes. A class lowered later keeps the incident serious.
- **A class raised to serious** opens a basic investigation again, in full and due in 7 days: its acceptance may have been the investigator's own.
- **Actions** go to a contractor with a login: nobody else could mark one done. A company that owns one reads the incident's shared view. Others read `sharedDescription`, never the description or the notes.
- **Work started again** is recorded by the main contractor (`incident:resume_work`). The blocker register is not linked yet.
- **Reopen and void are not built,** nor the engine steps, reminders and work items.
- **The private record** stops at classification (section 3.4): starting the investigation ends the time to record it.
- **Who handles an incident:** a holder of the right in the reporting company or in the main contractor.

## 3. Data model

### 3.1 Conventions

Everything in section 2.1 of `docs/design/04-quality.md` applies unchanged: `tenant_id` on every table with `ENABLE` plus `FORCE` row-level security and the canonical `tenant_isolation` policy (**except the five private tables below, which never get it**: its `FOR ALL` shape would give `pm_app` write rows and would make the `hse_definer_*` policies redundant, see section 3.4), WSH tables add the project equality of Amendment 2, composite foreign keys `(tenant_id, project_id, parent_id)`, the common envelope (spec 01 §4.1), `row_version` as the only concurrency counter (R2), `snake_case` columns and `camelCase` JSON (R1), enumerations as `text` with `CHECK`, money as `*_minor bigint` plus `currency char(3)`, soft delete only for a never-reported draft (a report is created reported, so `deleted_at` is not used and a trigger blocks `DELETE` for every role). Audit holds identifiers and hashes only.

Two additions for this module:

- **PRV tables** follow Amendment 2's private class as the handover states it: readable only by named participants, with a grant table written only through a registered `SECURITY DEFINER` function. This design adds **one** such function to the fitness registry (T-1, properties in section 3.4). The policy has no `OR`: access is decided by one `EXISTS` on the grant table, and the employer's own grant row is inserted at creation (R9).
- **Class tags** are in the registry the schema code and the fitness test read.

### 3.2 Table classes

| Table | Class | Holds |
| --- | --- | --- |
| `incidents`, `incident_cases`, `incident_class_history`, `incident_authority_notices`, `incident_investigations`, `incident_causes`, `incident_actions`, `incident_stoppages`, `man_hours` | WSH | Site status, anonymous case facts, notices, investigation and actions. No name, no medical value, no amount |
| `incident_persons`, `incident_medical`, `incident_statements`, `incident_notice_forms` | PRV | Identity and medical details of an injured person (S3, health flag), witness statements and drafts (S3), and the submitted or generated authority forms (identity and medical content) |
| `incident_private_access` | GRT | Who may read which private row (section 3.4) |
| `incident_costs` | CON (`contract_id NOT NULL`) | Cost and claim entries |

A fitness test fails the build if: a WSH table has a `*_minor` or `currency` column; a WSH or GRT table has a column that names a person (`name`, `emirates_id`, `passport`, `phone`, `photo`); a WSH table references a PRV or CON table; a PRV table has an `OR` in its policy; a PRV table is referenced by a WSH table; or a `SECURITY DEFINER` function exists that is not in the registry or lacks any of the four properties of section 3.4.

### 3.3 `incidents` (WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id` | uuid | |
| `ref`, `seq` | text, integer | `INC-<project>-<seq>` from `NumberingService.allocateNumber` inside the insert transaction. Unique `(tenant_id, project_id, ref)` |
| `status` | text NOT NULL | `reported`, `classified`, `investigating`, `actions_open`, `closed`, `void`. Cached by the state handler, the only writer |
| `class` | text NULL | NULL until classified. `near_miss`, `first_aid`, `medical_treatment`, `restricted_work`, `lost_time`, `fatality`, `dangerous_occurrence`, `property_damage`, `environmental`. For an event with cases it is the highest case class (a trigger and the domain guard both enforce it) |
| `reported_kind` | text NOT NULL | The reporter's own view, before classification: `injury`, `near_miss`, `property_damage`, `fire_or_explosion`, `environmental`, `other` |
| `occurrence_type` | text NULL | For `dangerous_occurrence` and `property_damage`: `fire`, `explosion`, `structural_collapse`, `scaffold_collapse`, `crane_or_machinery_failure`, `electrical`, `gas_release`, `falling_object`, `vehicle`, `other`. Drives the Civil Defence rows of section 2 |
| `potential_severity` | text NULL | `minor`, `major`, `critical`: what could reasonably have happened. Gives a near miss its weight. Project configuration, not a statutory scale |
| `occurred_at`, `discovered_at` | timestamptz | `occurred_at` is the trigger of the deadlines. The reporter enters it; a later change is an audited edit by `incident:edit` and recomputes the notices (section 3.6) |
| `reported_at`, `reported_by`, `reported_org_id` | | The author is always the logged-in user, never the crew (R-35 pattern) |
| `reported_on_behalf_of` | text NULL | Crew or work-group label only ("Ceiling crew 2"). **Not a person's name.** A named person goes in `incident_persons` |
| `location_node_id` | uuid NOT NULL | An `lbs_node` (glossary C-30) |
| `wbs_node_id` | uuid NULL | Package or activity |
| `weather_observation_id` | uuid NULL | The E-19 observation nearest `occurred_at`, a reference only |
| `summary`, `summary_language` | text, char(2) | What happened, written without names (the form says so). Not search-indexed. Guarded (section 8.7). Max 2,000 characters |
| `work_stopped` | boolean NOT NULL DEFAULT false | Whether work in the area stopped. Detail is in `incident_stoppages` |
| `persons_injured` | smallint NOT NULL DEFAULT 0 | Equals the count of `incident_cases` (a deferred constraint trigger) |
| `lost_days_total` | integer NOT NULL DEFAULT 0 | Sum of the cases' `lost_days`. Frozen at close (section 4.3) |
| `has_cost` | boolean NOT NULL DEFAULT false | True when an `incident_costs` row exists. A bare flag, never an amount or an id of a CON row (R7) |
| `owner_org_id` | uuid NOT NULL | The reporter's organisation |
| `retain_until` | date NULL | Set at close from the rule `hse.incident.retention.site_record`. Legal hold blocks purge (spec 01 R-16) |
| `workflow_instance_id` | uuid NULL | Plain id. Never a foreign key into engine tables |
| `closed_at`, `closed_by`, `void_reason` | | |

Indexes: `(tenant_id, project_id, status)`, `(tenant_id, project_id, class, occurred_at)`, `(tenant_id, project_id, location_node_id)`, `(tenant_id, project_id, owner_org_id, status)`, one on every foreign key. `CHECK (status <> 'closed' OR class IS NOT NULL)`, `CHECK (status <> 'void' OR length(btrim(void_reason)) > 0)`.

### 3.4 Cases and persons

`incident_cases` (WSH) is one anonymous row per injured person:

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `incident_id` | uuid | Composite FK to the incident |
| `case_no` | smallint NOT NULL | 1, 2, ... Display `Worker A-<n>` or the masked reference `INC-...-P<n>`. Unique per incident |
| `injury_class` | text NULL | `first_aid`, `medical_treatment`, `restricted_work`, `lost_time`, `fatality`. NULL until classified. Each change appends to `incident_class_history` |
| `employer_participant_id` | uuid NOT NULL | The participant row of the employer on this project (an organisation can hold several participant rows). The reporting use case sets it under `pm_app` from a participant row it can read, and validates that the row's organisation equals `employer_org_id` on this project (`422 REFERENCE_INVALID` otherwise). **The definer never trusts it**: it re-reads the case and the participant row under `pm_hse` and checks the match itself (section 3.4) |
| `employer_org_id` | uuid NOT NULL | The injured person's employing organisation. Shown to all who see the incident, as spec 04 §3.5 allows ("trade and employing organisation") |
| `trade_id` | uuid NULL | Reference list (glossary C-15) |
| `lost_days` | smallint NOT NULL DEFAULT 0 | Full days away after the day of injury (R-36). The employer's medical or HR officer enters the number; the medical basis stays in the PRV table. Frozen at close |
| `restricted_days` | smallint NOT NULL DEFAULT 0 | |
| `returned_to_work_on` | date NULL | |
| `staff_person_id` | uuid NULL | Reference to the person in the staff-documents design when that exists (R2/R3). **No foreign key** until that design lands. Never a name |

`incident_persons` (PRV, one row per case) holds `incident_id` and `case_id` (unique, both composite foreign keys to the WSH parent; the access policy reads them), `full_name`, `nationality`, `contact`, `identity_document_ref` and `photo_attachment_link_id`, each field-encrypted (S3, per-tenant data key, blind index for lookup only on `identity_document_ref`). `incident_medical` (PRV, one row per case) holds `injury_nature`, `body_part`, `treatment_level` (`none`, `first_aid`, `clinic`, `hospital`), `treatment_notes`, `medical_basis_for_lost_days`, `fit_to_return_on`. All S3 and marked `health_flag boolean NOT NULL DEFAULT true CHECK (health_flag)`. The flag has the meaning proposed by the staff-documents research: the value is health data, visible only to the employing organisation and the named roles, never exported unless the tenant enables it, never offline, never indexed, never given to AI, never opened by support without approval (data-classification, handling for S3 at `SENSITIVE`).

`incident_statements` (PRV) and `incident_notice_forms` (PRV) are described in sections 3.7 and 3.6. All four PRV tables are decided by one grant table.

`incident_private_access` (GRT) is the **only** thing the PRV policies read:

| Column | Notes |
| --- | --- |
| `incident_id`, `case_id` | `case_id` is set for `identity` and `medical`, NULL for `statement` and `notice_form` |
| `scope` | `identity`, `medical`, `statement`, `notice_form` |
| `principal_key` | `participant:<uuid>`, `user:<uuid>` or `role:<uuid>`: who the row grants to. A user grant names one person, a role grant every holder of that project role, a participant grant everyone in the participant |
| `granted_by`, `granted_at` | Who recorded the private row |

Unique on `(incident_id, case_id, scope, principal_key)` where not revoked. The session carries `app.principal_keys`, a comma-separated list of the caller's participant key, user key and the keys of the project roles the caller holds, set by the session setup from the policy service (request T-8).

```sql
-- incident_persons: one predicate, no OR. incident_medical, incident_statements and
-- incident_notice_forms are identical apart from the scope (and, for the last two, no case_id).
-- Restrictive policies narrow a permissive one. They are written TO pm_app, so pm_hse is bound by none.
CREATE POLICY prv_access ON incident_persons
  AS RESTRICTIVE FOR SELECT TO pm_app
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM incident_private_access a
           WHERE a.tenant_id    = incident_persons.tenant_id
             AND a.incident_id  = incident_persons.incident_id
             AND a.case_id      = incident_persons.case_id
             AND a.scope        = 'identity'
             AND a.revoked_at IS NULL
             AND coalesce(a.expires_on, 'infinity'::date) >= current_date
             AND a.principal_key = ANY (
                   string_to_array(coalesce(current_setting('app.principal_keys', true), ''), ',')))
  );
-- A SELECT policy takes USING only. pm_app has no INSERT, UPDATE or DELETE policy on these tables.
```

**The permissive base policy.** PostgreSQL grants a row only when at least one `PERMISSIVE` policy passes, and restrictive policies are AND-ed on top. A table with only restrictive policies lets `pm_app` read and write nothing. So each of the five tables (`incident_persons`, `incident_medical`, `incident_statements`, `incident_notice_forms`, `incident_private_access`) carries a permissive `tenant_project_scope` policy `TO pm_app`, the ADR-0005 pattern used by the CON class, with the restrictive `prv_access` (or `own_keys` for the access table) on top:

```sql
CREATE POLICY tenant_project_scope ON incident_persons
  AS PERMISSIVE FOR SELECT TO pm_app
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid);
```

The effective rule for `pm_app` is then: tenant and project (permissive) AND the caller's grant (restrictive). Writes by `pm_app` into the PRV tables are impossible twice over: `pm_app` has **no `INSERT`, `UPDATE` or `DELETE` policy** on the five tables (so the row-level check refuses them even if a grant were added by mistake), and it holds no `INSERT`, `UPDATE` or `DELETE` grant on them (only `SELECT`): the writes go through the function.

**The record stays with the company that holds it.** That is the employer, or the main contractor for an employer without a login. The registered function writes one access row for the holder's participant: `identity` and `medical` for each case. Inside the holder, the permission on top of the row decides who reads which part.

**No grants to another company** (leader ruling on M08-3a). The four private tables are class `PRV`, owned by the holder (RULINGS §2), so a policy refuses every other company even if a row named it, and the values are sealed under a key only the holder can open. The first version of this design let the employer's HSE manager grant a user or a role of another company; that is removed, with its routes, its expiry and revocation, and the catalogue request C-7. Whoever needs something from the record, an authority notice for example, gets it from the employer outside the record.

Every grant, every unmasked read and every refusal is audited with the reader, purpose and time (spec 04 §3.5). The permission is checked on top of the row: reading identity needs `incident:view_person`, reading medical needs the medical action of request C-1, reading a statement needs `incident:investigate`, and A7 (S3 clearance) applies. The database policy is the enforcement, the permission is the application check.

#### The registered function `hse_record_incident_person`

The reporter may belong to another organisation than the employer, and a grant is written by the employer's HSE manager for another participant's principal, so neither can insert PRV rows under its own session. One `SECURITY DEFINER` function does it. It has the four properties the fitness registry requires, each tested:

| Property | How |
| --- | --- |
| Pinned search path | `SET search_path = pg_catalog, pg_temp` on the function, and every object schema-qualified in the body. Test: a hostile schema with a same-named table or function earlier in a session `search_path` changes nothing |
| `EXECUTE` revoked from `PUBLIC` | `REVOKE ALL ON FUNCTION ... FROM PUBLIC`, then `GRANT EXECUTE` to the application role `pm_app` only. Test: another role gets a permission error |
| No tenant argument | The function takes `incident_id`, a mode (`record_person`, `grant`, `revoke`, `list`) and the payload. Tenant and project come only from `current_setting('app.tenant_id')` and `current_setting('app.project_id')` inside the body, so a caller cannot name another tenant. Test: a call with a forged tenant in the payload is refused and writes nothing |
| Fitness-registry entry | The registry lists the function, its owner role, its callers and its tests. The fitness test fails the build on any `SECURITY DEFINER` function not in the registry, and on a registered one that loses a property |

**Owner role and policies under FORCE RLS (leader ruling R10).** `FORCE ROW LEVEL SECURITY` stays on every table, and this design adds **no** exception to it. The function is owned by a dedicated `NOLOGIN` role `pm_hse` and is not owned by the table owner or a superuser. Each table the function reads or writes carries an extra policy for `pm_hse` only, which holds the tenant and project predicates from the transaction settings and nothing else:

PostgreSQL's `FOR` takes exactly one command, a `SELECT` policy takes `USING` only and an `INSERT` policy takes `WITH CHECK` only. So the function's access is one **named, permissive policy per command**, each `TO pm_hse`, each carrying only the tenant and project predicate from transaction settings (written once as `P`):

```sql
-- P = tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
--     AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
-- incident_persons, incident_medical, incident_statements, incident_notice_forms:
CREATE POLICY hse_definer_select ON incident_persons AS PERMISSIVE FOR SELECT TO pm_hse USING (P);
CREATE POLICY hse_definer_insert ON incident_persons AS PERMISSIVE FOR INSERT TO pm_hse WITH CHECK (P);
-- incident_private_access (the revoke path needs SELECT as well as UPDATE):
CREATE POLICY hse_definer_select ON incident_private_access AS PERMISSIVE FOR SELECT TO pm_hse USING (P);
CREATE POLICY hse_definer_insert ON incident_private_access AS PERMISSIVE FOR INSERT TO pm_hse WITH CHECK (P);
CREATE POLICY hse_definer_update ON incident_private_access AS PERMISSIVE FOR UPDATE TO pm_hse
  USING (P) WITH CHECK (P);                       -- the UPDATE grant is on revoked_at only
-- incidents (the caller check): SELECT only.
CREATE POLICY hse_definer_select ON incidents AS PERMISSIVE FOR SELECT TO pm_hse USING (P);
```

Fourteen policies in all: `hse_definer_select` and `hse_definer_insert` on each of the four PRV tables (eight), `hse_definer_select`, `hse_definer_insert` and `hse_definer_update` on the access table (three), and `hse_definer_select` on each of `incidents`, `incident_cases` and the participant table (three). The `incident_cases` and participant policies are the same `FOR SELECT TO pm_hse USING (P)` shape. **The participant policy sits on a table of the API core slice, which carries it** and registers it. Each policy's command equals a grant of `pm_hse`, so no policy outruns a grant.

`pm_hse` holds only the grants it needs: `SELECT` and `INSERT` on the four PRV tables, `SELECT`, `INSERT` and `UPDATE (revoked_at)` on the access table, `SELECT` on `incidents`, `incident_cases` and the participant table for the checks below, and `USAGE` on the schema. `app.participant_id` is the **reporter's** participant, not the employer's, and one organisation can hold several participant rows on a project, so the employer's key has a trusted source only through the case row and the participant row, both re-read by the function (the leader's B1 ruling). It has no `BYPASSRLS`, is not a member of any other role, and owns no table. `pm_app` gets `EXECUTE` on the function and **no** grant on the PRV tables' write paths beyond what its own policies allow. The function body reads the tenant and project from the transaction settings, so `pm_hse` can never touch another tenant's rows even through a defect. The `hse_definer` policies, the `pm_hse` grants and the owner role are entries in the fitness registry, each **by name and command** (the fourteen `hse_definer_*` policies above, the five `tenant_project_scope` policies `FOR SELECT TO pm_app`, and the `prv_access` and `own_keys` policies `FOR SELECT TO pm_app`), which fails the build if a policy `TO pm_hse` exists that is not registered, if `pm_hse` holds a grant beyond the registered list, or if a `pm_hse` policy lacks the tenant or project predicate. ADR-0016 condition h is the pattern.

**The policy set of the five tables is exact.** On `incident_persons`, `incident_medical`, `incident_statements`, `incident_notice_forms` and `incident_private_access` the permissive policies are exactly `tenant_project_scope` (`pm_app`, `SELECT`) and the `hse_definer_*` set (`pm_hse`). There is **no `tenant_isolation`** and no other policy. A registry test lists each table's policies by name, command and role and fails on any difference, so mutation (b) cannot pass vacuously.

**Policy of `incident_private_access` for `pm_app`, and why it cannot recurse.** The PRV policies read the access table in a subquery, so the access table's own policy must not read a PRV table, or the evaluation would loop. It does not:

```sql
CREATE POLICY own_keys ON incident_private_access
  AS RESTRICTIVE FOR SELECT TO pm_app
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND principal_key = ANY (
          string_to_array(coalesce(current_setting('app.principal_keys', true), ''), ',')));
-- No INSERT, UPDATE or DELETE policy for pm_app: only pm_hse writes (the function).
```

The caller reads only the access rows that name one of its own keys. The predicate uses transaction settings and the row's own columns only. It never references `incident_persons`, `incident_medical`, `incident_statements`, `incident_notice_forms` or any other PRV table, so the PRV policies' `EXISTS` subquery terminates at the access table. A fitness test parses the policy text and fails the build if the `incident_private_access` policy mentions any table name. The PRV policies' subquery runs under `pm_app` and therefore sees exactly the caller's own rows, which is the set the PRV decision needs. `app.principal_keys` is set once per transaction by the API core request context, next to `app.tenant_id` and `app.party_org_id` (leader ruling, answers T-8).

**Caller check, inside the function** (every read below runs under `pm_hse` through its `hse_definer_select` policies, filtered by the tenant and project settings):

- **Mode `record_person`.** The function re-reads the case in `incident_cases` and the incident in `incidents`, and checks: the incident is `reported` or `classified`, was reported by `app.user_id`, and `app.participant_id` is set (the request context only sets it for an active participant of the project). It then re-reads the **participant row** named by the case's `employer_participant_id` and checks that its organisation equals the case's `employer_org_id`. Only then does it write the person, medical, statement and form rows and the `participant:<employer>` access rows. A mismatch raises a fixed error, and nothing is written.

The function raises a fixed error code that the use case maps to `403 FORBIDDEN`, `404 NOT_FOUND` or `422 REFERENCE_INVALID`. It returns **ids and status only**: no personal field, no medical value, no key.

**Who writes the audit rows and the outbox event.** The definer writes no audit row and no outbox event. The use case writes both **as `pm_app`, in the same transaction**, after the definer returns its ids and status. The audit entry carries identifiers and hashes only (section 8.6), and the outbox event is the thin E-33 or work-item event of section 8.1. A failed audit or outbox write aborts the whole transaction, so the definer's rows roll back with it.

**Mutation tests** (the slice is not accepted without them): remove the search-path pin, the `REVOKE ... FROM PUBLIC`, the reporter check, the `app.participant_id` check or the employer-row check in grant mode, or add a tenant argument, and in each case a named test fails. In addition: **(a)** a reporter from another organisation than the employer calls the report route and the person row is created, then reads it back through `GET .../person` and gets `404`, and reads zero rows from `incident_persons` at the database level, because no access row names the reporter. **(b)** Dropping the policy `hse_definer_insert` on `incident_persons` makes the report route fail with the function's error, and dropping `hse_definer_select` on `incident_private_access` makes the revoke path fail (two named integration tests), which proves the function works through the policy and not through an exception. **(c)** Adding a `BYPASSRLS` attribute, a table ownership or an unregistered grant to `pm_hse` fails the fitness test. **(d)** A policy on `incident_private_access` that references a PRV table fails the no-recursion test. **(e)** `pm_hse` is bound by no `RESTRICTIVE` policy: a fitness test lists every policy on the five tables, and fails if a restrictive one has no `TO pm_app` or applies to `pm_hse` or `PUBLIC`. **`pm_app` has no `INSERT`, `UPDATE` or `DELETE` policy on the five tables**: the same test fails the build if any policy `TO pm_app` on them has a command other than `SELECT`. **(f)** Dropping the `hse_definer_select` policy on `incident_cases` makes the report route fail. Setting `employer_participant_id` to a participant of **another organisation** makes the definer refuse and write nothing, and the use case itself refuses it earlier with `422 REFERENCE_INVALID`. Dropping the participant-table policy makes the definer fail. **(g)** Creating `tenant_isolation` on any of the five tables fails the exact-policy-list test. A second test removes `tenant_project_scope` from one table and shows `pm_app` then reads nothing, and removes `TO pm_app` from `prv_access` and shows the cross-organisation reporter's insert fails, so each policy's role target is pinned.

**Staff documents, by reference.** When the injured person has a staff record in the staff-documents design, `staff_person_id` on the case points at it, and the investigation screen asks the design's read port for the person's **readiness categories only** (induction, role competency, right to work, shown as `valid` or `expired`, never a document or number). That answers "was the injured person inducted and competent for this task?" without copying the file. The port is `StaffReadiness.statusFor(tx, staffPersonId, asOf)`. It is **assumed, not read** (T-2), and the screen works without it.

### 3.5 `incident_class_history` (WSH, append-only)

`incident_id`, `case_id` (NULL for the event class), `class_before`, `class_after`, `reason` (required except for the first classification), `at`, `by_user_id`. A trigger blocks `UPDATE` and `DELETE` for every role. A reclassification after notices were created marks those notices superseded and creates the rows the new class needs. Nothing is deleted.

### 3.6 `incident_authority_notices` (WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `incident_id` | uuid | |
| `rule_key`, `rule_pack_version`, `rule_source_url` | text | Snapshot (section 2.2). Never changed |
| `authority` | text NOT NULL | `mohre`, `dubai_municipality`, `police`, `civil_defence`, `dda`, `abu_dhabi`, `other` |
| `kind` | text NOT NULL | `immediate_call`, `written_report`, `investigation_report` |
| `trigger_at` | timestamptz NOT NULL | The incident's `occurred_at` when computed |
| `duration_unit`, `duration_amount` | text, integer NULL | NULL for `immediate_call` and for an empty UNVERIFIED rule |
| `due_at` | timestamptz NULL | Computed in application code with the rule's calendar. NULL when there is no verified deadline |
| `calendar_verified` | boolean NOT NULL | False for the working-day case in N-3 |
| `status` | text NOT NULL | `pending`, `sent`, `not_required`, `superseded` |
| `sent_at`, `sent_by`, `method`, `reference_no` | | `reference_no` is class I: shown in full to `incident:notify_authority` holders, the project manager and the consultant HSE adviser, others see status and `due_at` only (spec 04 §3.5). The form itself is PRV |
| `not_required_reason`, `decided_by`, `decided_at` | | Required for `not_required`. `CHECK ((status = 'not_required') = (not_required_reason IS NOT NULL))` |
| `has_form` | boolean NOT NULL DEFAULT false | True when a form exists in the PRV table `incident_notice_forms`. A bare flag, never an id of a PRV row |
| `superseded_by` | uuid NULL | Set when a reclassification or a corrected `occurred_at` recomputes |

`CHECK (status <> 'sent' OR sent_at IS NOT NULL)`. A partial unique index `(tenant_id, project_id, incident_id, rule_key) WHERE status IN ('pending','sent','not_required')` allows one live row per rule.

`incident_notice_forms` (PRV, one row per notice and version): `notice_id`, `incident_id`, `version`, `source` (`generated`, `uploaded`), `attachment_link_id` (the file, role `authority_form`), `generated_by`, `generated_at`, `sent_copy` boolean. A generated form is a document job output (section 8.4) stored here, never on the WSH notice. Readable only through `incident_private_access` scope `notice_form`. The WSH notice shows `has_form` and nothing else.

**Display state**, computed by the read model and never stored: `no_verified_deadline` (`due_at` NULL), `sent` (with `sentAfterComputedDeadline` true or false, as data), `not_required`, `upcoming`, `due_soon` (inside the last 20% of the interval, configurable), `computed_deadline_passed`. The API field is `displayState`. No text says "late", "overdue" or "breach".

### 3.7 Investigation

`incident_investigations` (WSH, one per incident): `incident_id` unique, `investigator_user_id`, `investigator_org_id`, `level` (`basic` or `full`, default from the class: `full` for lost time, fatality and dangerous occurrence), `due_on` (default 7 days after classification for lost time and above, 30 days for others, spec 04 §5.6, configurable), `method` (`five_whys`, `fishbone`, `barrier`, `other`), `status` (`not_started`, `in_progress`, `submitted`, `accepted`), `submitted_at`, `accepted_at`, `accepted_by`.

`incident_causes` (WSH): `investigation_id`, `kind` (`immediate`, `contributing`, `root`), `category` (`task_or_method`, `people_or_competence`, `equipment_or_material`, `site_conditions`, `supervision_or_planning`, `management_system`, `design`, `third_party`, `other`), `statement` (guarded text), `position`. The category list is project configuration and is **not** a statutory classification. R-16-style rule: at least one `root` cause and one `contributing` cause are needed to submit a `full` investigation; a `basic` one needs one `root`. A near miss needs one cause to close, the rest is optional.

`incident_statements` (**PRV**, S3, field-encrypted): `incident_id`, `investigation_id`, `witness_kind` (`person`, `anonymous`), `witness_name` (NULL for anonymous), `witness_org_id`, `statement`, `language`, `taken_by`, `taken_at`. There is **no confidentiality flag and no flip at close**: a statement is private for its whole life and readable only through `incident_private_access` scope `statement`. The employer holds the default row and widens it to the investigator, the HSE manager or the consultant HSE adviser by user or role (section 3.4). The investigation's non-private facts (status, method, causes) stay WSH.

### 3.8 `incident_actions` (WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `incident_id`, `ref`, `seq` | | `ref` is `INC-<project>-<seq>-A<n>` (NumberingService type `IACT`, request section 12.4) |
| `type` | text NOT NULL | `immediate`, `corrective`, `preventive` |
| `description`, `language` | text, char(2) | Guarded text (no amount, no identifier) |
| `owner_org_id`, `owner_user_id` | uuid | Who must act (A2, A6) |
| `due_on` | date NOT NULL | `immediate` actions are recorded at report time with `done_at` set and need no due date beyond the report date |
| `status` | text NOT NULL | `open`, `done`, `verified`, `rejected` |
| `done_at`, `done_by`, `done_note` | | |
| `verified_at`, `verified_by` | | `CHECK (verified_by IS NULL OR verified_by <> done_by)` (same-row segregation, section 4.4) |
| `effectiveness_check_on` | date NULL | Required for `preventive` actions of a `full` investigation. The check is a second verification after the interval |
| `effectiveness_result` | text NULL | `effective`, `not_effective`. `not_effective` opens a new action |

Partial index `(tenant_id, project_id, status, due_on) WHERE status IN ('open','done')` serves the close check and the overdue lists. Closing an incident needs every action `verified` (corrective and preventive), see section 4.2.

### 3.9 `incident_costs` (CON) and the flags

`incident_costs` is a sibling table, not a column set on `incidents` (R9). It carries `contract_id NOT NULL`, resolved through `Contracts.forParticipant` for the organisation that bears the cost, exactly as `ncr_costs` does in `docs/design/04-quality.md` section 2.2, with the restrictive `contract_isolation` policy in `USING` and `WITH CHECK`:

| Column | Notes |
| --- | --- |
| `incident_id` | Composite FK to the WSH incident (a CON row may reference a WSH parent, the reverse is forbidden) |
| `contract_id`, `bearing_org_id` | |
| `cost_kind` | `medical_treatment_cost`, `property_damage_repair`, `third_party_claim`, `delay_and_standby`, `authority_fine`, `insurance_recovery`. Worker compensation is **not** a kind: it is wage-derived and a payment to a person (S4), out of R1 |
| `amount_minor`, `currency` | Money per C-33 |
| `incurred_on`, `note`, `language` | The note is CON text and never copied to a WSH field |
| `claim_status`, `claim_reference` | `none`, `notified`, `submitted`, `settled`, `rejected`, and the insurer's reference. Superseded by spec 05 `InsuranceClaim` when G-18 lands, which then links by `record_link` |

As built (M08-4a). An entry is added with `POST /incidents/{id}/cost-entries` and corrected or withdrawn with `PUT .../cost-entries/{entryId}`; it is never deleted. A database trigger counts the entries that are not withdrawn (`incidents.live_costs`) and `has_cost` follows it, so the mark goes when the last one is withdrawn. The cost routes need `incident_cost:view` or `edit` and a money side on a contract of the project, not `incident:view`: a project manager or a quantity surveyor holds the costs and not the incident. A company that is on no contract as employer or contractor gets `404`, and so does one that shares no contract, as a money party, with the company that reported the incident: another contractor finds nothing. The note of a `medical_treatment_cost` is read and written only by the reporting company; the other party reads amount and category, and may withdraw the entry. The form says not to name the person.

Consequences, tested in AC-H12: a consultant reads zero `incident_costs` rows and gets `404` on the cost route even with a forged permission (database-level test). A developer who is `employer` on the contract it holds sees the rows of that contract and no others. A subcontractor sees the rows of its own subcontract. The main contractor does not see a subcontractor's row unless it is a party to that contract. WSH `has_cost` is set by the same transaction that inserts the first row and cleared when the last row is withdrawn. The event E-33 and notifications never carry it as an amount. The **time effect** of an incident (a stopped area, idle crews) is WSH and lives in the blocker (section 5.2), so it flows to the consultant and the client without a price (L-039).

### 3.10 `incident_stoppages` and `man_hours` (WSH)

`incident_stoppages`: `incident_id`, `blocker_id` (plain id into the blocker register, no foreign key into its tables), `stopped_at`, `resumed_at` NULL, `resumed_by` NULL, `resume_basis` (`hse_cleared`, `authority_released`, `other`), `resume_note`. One active row per incident at most (partial unique index `WHERE resumed_at IS NULL`).

`man_hours` (owned here; the catalogue already lists the resource):

| Column | Notes |
| --- | --- |
| `id`, `tenant_id`, `project_id`, `organisation_id` | The organisation whose hours these are |
| `period_start` | First day of the month. `UNIQUE (tenant_id, project_id, organisation_id, period_start)` |
| `hours_worked` | `numeric(12,1) CHECK (hours_worked >= 0)` |
| `headcount_avg` | `numeric(8,1) NULL`, information only |
| `source` | `manual` in R1, `timekeeping` from R3 (spec 06) |
| `source_note` | `NOT NULL`, mandatory in R1 (R-39) |
| `status` | `provisional` (entered, not confirmed by the PM or HSE manager) or `confirmed` |
| `entered_by`, `confirmed_by` | `CHECK (confirmed_by IS NULL OR confirmed_by <> entered_by)` |

A correction is an audited edit through `If-Match` and recomputes the figures that read it, so no KPI row exists to go stale (H-7).

### 3.11 Man-hours and figures as built (M08-4a)

- `man_hours` holds one entry for each company and month: `GET` and `POST /man-hours`, `PUT /man-hours/{entryId}` and `PUT .../confirmation`. A company enters and reads its own entries, and a main contractor also those of companies without a login that work for it: with one main contractor all of them, with several the ones it employs on a subcontract. The HSE manager or project manager confirms (`man_hours:approve`). Nobody confirms what they entered or last corrected. The database refuses that too (`man_hours_second_person`).
- `GET /safety-statistics` computes counts and rates on each read and stores none. A month of the period without an entry leaves `hoursWorked` and both rates empty. The project's are also empty, and `provisional`, while a company has no confirmed hours in a month: every active contractor, subcontractor and manpower agency, and any company with a case or near miss (a near miss of the client or a consultant excepted, whose hours nobody can enter). The developer and consultants read each company; another company reads itself and those whose hours it enters.
- Not built: timekeeping as a source, the alert for a missing month, stored snapshots, and the blocker for a stoppage (section 5.2), which waits for `Blockers.resolve`.

## 4. The flow

### 4.1 State machine

The states are those of spec 04 §5.6 except the notification states, which become parallel rows (D-1).

```mermaid
stateDiagram-v2
    [*] --> reported: report (any signed-in user, a foreman for a crew)
    reported --> classified: HSE officer classifies (engine step classify)
    classified --> investigating: investigator assigned
    investigating --> actions_open: investigation accepted
    actions_open --> closed: all actions verified, notices resolved (engine step close)
    reported --> void: report withdrawn with reason
    classified --> void: recorded in error with reason
    closed --> classified: reopened with reason (incident:close)
    closed --> [*]
    void --> [*]
```

Parallel to the states: authority notice rows (section 3.6), the work stoppage (section 5.2) and the action list (section 3.8).

### 4.2 Transitions

| Transition | Who | Guards | Writes and effects |
| --- | --- | --- | --- |
| **Report** | `incident:create`. Any signed-in project user, including a subcontractor foreman for a crew (request C-2) | Location required. `occurred_at` not in the future. Persons only through cases. Text guard (section 8.7) | Allocates `ref`. Creates the incident `reported`, the cases and their private rows (through the registered function), the immediate actions, and the engine instance `04.incident` with facts. Starts the work items. Raises a work stoppage when asked (section 5.2). Outbox E-33 is **not** emitted yet (the map says "logged and classified") |
| **Classify** | Engine step `classify`, `incident:investigate`, the HSE officer. SLA 2 hours | Class chosen. Each case gets an injury class. `occurrence_type` for dangerous occurrences and property damage. The event class equals the highest case class | Sets `class`, appends history, resolves the rules and creates the notice rows (section 2.2), creates the investigation row, E-33, the planner notification: fatality and serious classes push to the HSE manager, the PM, the developer and the consultant immediately (spec 04 §5.6) |
| **Reclassify** | `incident:investigate` | Reason required. Not after `closed` | History, supersede and recompute notices, recompute `lost_days_total`. E-33 is re-emitted (a new version of the same event) |
| **Assign investigator** | `incident:investigate` (HSE manager assigns, the investigator accepts) | A participant of the project holding `incident:investigate` | `investigating`. Work item. Statements become writable |
| **Record notice sent** | `incident:notify_authority` (the HSE manager) | Notice `pending`. `sent_at` not before the incident's `occurred_at`. Method and, for written reports, a reference number or an attachment | `sent`. Audit. Display state turns `sent`. Never changes the incident status |
| **Mark notice not required** | `incident:notify_authority` | Reason | `not_required`, decider and reason recorded |
| **Submit investigation** | Engine step `submit_investigation` of `04.incident`, `incident:investigate` | Cause rules of section 3.7. Every `corrective` and `preventive` action proposed has an owner and a due date | For a serious class (lost time, fatality, dangerous occurrence) the step `review` opens for the consultant HSE adviser (outcomes `approved`, `revise_and_resubmit`). **Product policy, not a statutory rule** (B-3). For other classes the `review` step is skipped by the template rule (section 5.1) and the HSE manager accepts at `close` |
| **Accept investigation** | Engine decision `approved` at `review`, or at `submit_investigation` when `review` is skipped | The `actor_not` constraint (section 4.4) | `actions_open`. Statements stay restricted |
| **Complete an action** | The action's owner (`incident_action` complete, request C-3) | A6 (assigned), A2 | `done`. Work item to the verifier |
| **Verify an action** | Engine step `verify` of `04.incident_action` (`incident:investigate` or `incident:close`) | Verifier is not the person who completed it (section 4.4) | `verified`, or `revise_and_resubmit` returns it to `open` |
| **Close** | Engine step `close`, `incident:close` (the HSE manager). | See the close check below | Freezes `lost_days_total` and the cases' `lost_days`, sets `retain_until`, clears any active stoppage record only if it is already resumed, E-33 close marker (section 8.1), feeds the KPIs |
| **Reopen** | `incident:close` | Reason. Project not closed | Back to `classified`. Lost days unfrozen. Audited. KPIs recompute |
| **Void** | `incident:edit` (own report) or `incident:close` | Reason. Not after any notice is `sent`. A foreman may void their own report within the first hour only if it is still `reported` | `void`. Numbers are never reused |

**The close check** (the engine `close` step handler, in this order, each with its own code, section 7.3):

1. Every required notice is `sent` or `not_required` (R-37). A required notice is one a verified rule created. An empty UNVERIFIED rule creates none, so it blocks nothing.
2. If the incident has an active work stoppage, it has been resumed.
3. Root cause rules of section 3.7 are met.
4. Every corrective and preventive action is `verified`, and every preventive action of a `full` investigation has an effectiveness result.
5. Every case has an injury class, and an injury class above first aid has a `lost_days` value entered (zero is a value).

A closed incident is immutable apart from a reopen. The notices keep their snapshots.

### 4.3 Frozen figures

`lost_days_total` and each case's `lost_days` are editable until close and frozen after (R-36 and spec 04 §5.6 "lost days frozen"). A late discovery (for example a worker is later declared unfit) goes through reopen, which is audited and visible, never a silent edit.

### 4.4 Segregation of duties

| Rule | Where it is enforced |
| --- | --- |
| The person who verifies an action is not the person who completed it | Same-row `CHECK`, the engine `actor_not` on `04.incident_action`, and the domain guard. Refusal is `403 FORBIDDEN` (R3, spec 01 R-54) |
| For a serious class, the person who closes is not the investigator, and the consultant reviewer is not from the investigator's organisation | Engine template rule `actor_not` on `close` naming the step `submit_investigation` of the same instance (section 5.1), and a domain guard on `review`. Both steps are in one instance, so no cross-instance reference is needed |
| `man_hours` confirmation by a different user from the entry | Same-row `CHECK` |
| A person cannot decide a notice `not_required` for their own report when the class is fatality | Guard (the project manager decides) |

## 5. Workflow, stoppage and permits

### 5.1 Registrations (ADR-0014)

| Template key | One instance is | Steps | Cycle means |
| --- | --- | --- | --- |
| `04.incident` | one incident | `classify`: `incident:investigate`, assignee rule the HSE officer for the location (A4), SLA 2 working hours, outcome `classified`. `submit_investigation`: `incident:investigate`, outcome `submitted`. `review`: `incident:investigate` with party class consultant, outcomes `approved`, `revise_and_resubmit`, SLA 3 working days, **declared with the template rule `when: facts.serious = true`**. `close`: `incident:close`, outcome `approved`, **template rule `actor_not: ["step:submit_investigation.actor"]` when `facts.serious = true`**. Deemed outcomes are not used (section 5.4) | Submission n (a `revise_and_resubmit` at `review` returns to `submit_investigation`) |
| `04.incident_action` | one action | `verify`: `incident:investigate` or `incident:close`, rule `actor_not: ["instance.submitter"]`, outcomes `approved`, `revise_and_resubmit`. Timers: reminder at 80% and escalation to the HSE manager at due date | Round n |

The two rules in bold are **requests to ADR-0014** (ER-H1 and ER-H2, section 12.2): a step that exists only when a fact holds, and a constraint that names a step of the same instance. They replace the earlier cross-instance reference. If the ADR cannot express them, the module's domain guard enforces both and the mutation test covers the guard.

Facts passed to the engine are identifiers and small enumerations only: project id, location id, class, `serious` boolean, `party_class` of the owner organisation. No personal data and no free text (ADR-0014 D1). The module's `RecordStateHandler` runs inside the engine's transaction and writes the tables of section 3, so an incident and its workflow cannot disagree. Handlers are idempotent on replay with the same `Idempotency-Key`.

### 5.2 Work stoppage and the blocker register (R8)

When a person reports or classifies with `workStopped` true, or the HSE manager raises a stoppage later, the use case calls `Blockers.raise(tx, input)`:

| Blocker field | Value |
| --- | --- |
| `reasonCategory` | `safety_hold` |
| `blockedOrgId` | The organisation whose work stops (the employer of the crew in the area, or the main contractor when several are affected, one blocker per organisation is allowed) |
| `blockingOrgId` | The main contractor (the party that holds the HSE control of the site) |
| `proxyOrgId` | When a record-only authority issued the stop (a stop-work notice recorded by a person): the main contractor acts for it (L-040) |
| `locationId`, `wbsNodeId`, `neededBy`, `impactLevel`, `crewIdleCount`, `estimatedDelayDays` | From the stoppage form, time only. `hasCost` set when a CON entry will follow |
| `source` | `{ kind: 'incident', refType: 'incident', refId }`. **Request T-3:** the register's `source_kind` list has `daily_log`, `meeting`, `inspection`, `document_hold`, `dashboard`, `manual` and not `incident`. Until `incident` is added the incident uses `manual` with the same `refType` and `refId` |

The raise is convergent on the source index, so two reports of the same stop return one blocker. The **resume** is the incident-side act: the HSE manager (or the project manager) records `resumed_at`, basis and note through `incident:edit`, and the use case calls `Blockers.resolve(tx, { source })` with basis `source_cleared`. The register then asks the blocked side to confirm, as it does for any blocker. The incident never closes a blocker. The blocker's text obeys the no-price guard of the register (section 2.4 of that design). The blocker is site status and visible up the chain (L-039), which is how the consultant and the client learn a stoppage happened, with its time impact and no amount.

### 5.3 Permits to work

A permit and an incident are connected by a platform `record_link` in both directions (L-016 pattern), created by `incident:edit` from the incident screen or by the permit side. When an incident of class lost time, fatality or dangerous occurrence is classified and a linked permit is `Active`, the planner gives the issuer, the HSE officer and the consultant HSE adviser a work item "Review the linked permit". **The incident never suspends a permit.** Suspension is the PTW design's act by the persons who hold `ptw:suspend`. The permit design reads the incident's class through the HSE read port (section 8.5), which is a class, a date and a location.

### 5.4 No deemed outcome

No step is auto-approved on a timeout. An unclassified incident past its 2-hour SLA escalates to the HSE manager, the PM and, for an injury report, the consultant HSE adviser. It stays `reported` until a person classifies it.

## 6. Statistics

### 6.1 Formulas

All inputs come from `incident_cases` and `man_hours` and are never edited directly (spec 04 R-38). Period is a calendar month range in Asia/Dubai. A case belongs to the period of its `occurred_on` date (the date of `occurred_at` in Asia/Dubai).

| Measure | Definition | Normaliser N | Source and status |
| --- | --- | --- | --- |
| Hours worked `H` | Sum of `man_hours.hours_worked` for the months in the period and the organisations in scope | | R-39. Entered monthly in R1 |
| LTI cases `L` | Cases with `injury_class = lost_time` whose incident is not `void`. A case is an LTI when it has one or more full days away after the day of injury (R-36 default, `hse.lti.min_days_away` = 1, configurable). **Fatality cases are not counted in `L` in the default definition** (spec 04 R-38 counts them only in recordable cases). See B-2 | | Spec 04 R-36. The UAE authority definition is **UNVERIFIED** |
| Recordable cases `R` | Cases of class fatality, lost time, restricted work and medical treatment. First aid and near misses are excluded | | Spec 04 R-38 |
| LTIFR | `L × N_lt / H` | 1,000,000 | Common convention. **UNVERIFIED for the UAE** (spec 04 UAE-7). The normaliser is a rule-pack parameter, shown on every figure |
| TRIR | `R × N_tr / H` | 200,000 | The OSHA convention (100 full-time workers for a year at 2,000 hours). [OSHA recordkeeping](https://www.osha.gov/recordkeeping) was not reachable from this environment, so the 200,000 figure is stated from convention and the page is **not verified**. Whether a DM, OSHAD or developer contract mandates another N is **UNVERIFIED** |
| Hours since the last lost-time case | `H` from the last lost-time or fatality case's `occurred_on` to the as-of date. The month of the case is prorated by calendar days | | Spec 04 R-38 ("man-hours without LTI"). Marked `approximate` while the last month is prorated |
| Days since the last lost-time incident | Calendar days (Asia/Dubai dates) between `occurred_on` of the latest incident with a lost-time or fatality case and the as-of date. With none, the days since project start are shown and labelled "no lost-time incident recorded" | | Owner dashboard value |
| Near-miss ratio | Near misses per recordable case, information only | | Leading indicator, no standard claimed |

`N_lt` and `N_tr` are the rule-pack parameters `hse.kpi.ltifr.normaliser` and `hse.kpi.trir.normaliser`, defaults above, overridden only by a rule with a cited source.

A rate is not shown when `H` is zero or the hours are missing for any month of the period (for the project, section 3.11 says which). The counts of a figure that is shown always are. A figure is `provisional` when any month of the period has no `man_hours` row, any row is `provisional`, or any incident of the period is not yet `closed` (lost days are not frozen). Every response and every generated report carries `definitionVersion`, `normaliser`, `ltiMinDaysAway`, `calendarMonths`, `rulePackVersion` and `provisional`, so a historical report is reproducible.

### 6.2 Scope and visibility

- **Project figures** are visible to the holders of `hsekpi:view` of the developer and consultant classes. To a contractor only where they give no other company away: in every month of the period the hours of at least three companies are in it, and neither among those, nor among them and the incident reporters together, is exactly one a company it cannot read. They contain counts and rates, no names, no medical values, no amounts.
- **Per-organisation figures** (the hours and cases of one organisation) are visible to the project's HSE roles of the developer class and the consultant class, to the organisation itself (A2), and to the main contractor that enters its hours. A contractor never reads another contractor's figures.
- A rate over a very small `H` is unstable. The UI shows the counts next to it and a note when `H` is under 100,000 hours (display rule, not a statutory one).

### 6.3 Read paths

KPIs are computed on read by one query over `incident_cases` joined to `incidents` on `(tenant_id, project_id)` and one over `man_hours`, both on indexes of section 3.3. The shape is bounded (12 months by default, 36 at most). A monthly cache is **not** built in R1. If the query exceeds its budget in the slice test, the answer is a materialised read model refreshed by the outbox consumer, in a later slice, never a stored KPI row that can be edited.

## 7. API

### 7.1 Conventions

As in `docs/design/04-quality.md` section 5.1: base path `/v1/projects/{projectId}/...` for every route including engine decisions (R5), `camelCase` JSON, RFC 9457 Problem Details with `code` and `requestId`, contracts in `packages/contracts` with `defineRoute`, keyset pagination (`cursor`, `limit` up to 100), the platform idempotency store (`Idempotency-Key` required on every state-changing `POST`, R6), `If-Match` and `ETag` on `PATCH`, `PUT`, `DELETE` of versioned records, `428 PRECONDITION_REQUIRED` when missing, `409 STALE_VERSION` when stale, `rowVersion` in responses and never in request bodies (R2). **Every state-changing `POST` on an existing record also requires `If-Match`**: classify and every engine decision (the incident's `ETag`), reclassify, void, reopen, add a case, cause, statement, action, cost entry or link, record a notice sent or not required, submit, mark done, effectiveness, stoppage, resume, grant and revoke access, and request a form. A child-creating `POST` carries the parent incident's `ETag`, a sub-action carries the `ETag` of the record it changes. A missing header is `428 PRECONDITION_REQUIRED`, a stale one is `409 STALE_VERSION`. Only `POST /incidents` and `POST /man-hours` (new records) are exempt, and they use the `Idempotency-Key` alone. Every route declares its `resource:action`, and a route without one fails startup. A path or scoping-query id that is missing or hidden is `404 NOT_FOUND` with an identical body, a body id that is missing or hidden is `422 REFERENCE_INVALID` (R4), a forbidden action on a visible object is `403 FORBIDDEN`, a schema failure is `400 VALIDATION_FAILED`.

Logging: structured JSON with `requestId`, `tenantId`, `userId`, `projectId`, incident id and rule key. **Never a person, summary or statement text** (Std §5). Metrics: RED per route, a counter per rejected rule code, a gauge `hse_notices_computed_deadline_passed` (count only, labelled by authority, no identifiers), and a histogram of time from `occurred_at` to classification.

### 7.2 Routes

Paths omit the prefix.

| Method and path | Permission | Success | Problem codes |
| --- | --- | --- | --- |
| `GET /incidents` | `incident:view` | 200 page. Masked, no person, no cost | `VALIDATION_FAILED` |
| `POST /incidents` | `incident:create` | 201 `reported`, with cases and immediate actions in the body | `REFERENCE_INVALID`, `VALIDATION_FAILED`, `PERSONAL_IDENTIFIER_IN_TEXT`, `MONEY_IN_TEXT`, `INCIDENT_OCCURRED_IN_FUTURE` |
| `GET /incidents/{id}` | `incident:view` | 200, with `openStepId`, notice display states, action counts | `NOT_FOUND` |
| `PATCH /incidents/{id}` | `incident:edit` | 200 | `STALE_VERSION`, `PRECONDITION_REQUIRED`, `INCIDENT_CLOSED`, `INCIDENT_VOIDED` |
| `POST /incidents/{id}/void` | `incident:edit` or `incident:close` | 200 | `INCIDENT_CLOSED`, `INCIDENT_NOTICE_ALREADY_SENT` |
| `POST /incidents/{id}/reopen` | `incident:close` | 200 | `INCIDENT_NOT_CLOSED`, `FORBIDDEN` |
| `POST /incidents/{id}/cases`, `PATCH /incidents/{id}/cases/{caseId}` | `incident:create`, `incident:edit` | 201, 200 | `REFERENCE_INVALID`, `INCIDENT_CLOSED`, `STALE_VERSION` |
| `PUT` and `GET /incidents/{id}/cases/{caseId}/person` | `incident:create` (write), `incident:view_person` (read) | 200 | `NOT_FOUND` for a caller with no access row (never `403`) |
| `PUT` and `GET /incidents/{id}/cases/{caseId}/medical` | the medical action of request C-1 | 200 | `NOT_FOUND` |
| `POST /workflow/steps/{stepId}/decisions` (engine, full path under `/v1/projects/{projectId}`) | the step's permission | 200 | `FORBIDDEN` (SoD), `STEP_NOT_OPEN`, `INCIDENT_NOT_CLASSIFIABLE`, `INCIDENT_NOTICE_PENDING`, `INCIDENT_STOPPAGE_ACTIVE`, `INCIDENT_ROOT_CAUSE_REQUIRED`, `INCIDENT_ACTIONS_OPEN`, `INCIDENT_CASE_CLASS_REQUIRED` |
| `POST /incidents/{id}/reclassify` | `incident:investigate` | 200 | `INCIDENT_CLOSED`, `INCIDENT_RECLASSIFY_REASON_REQUIRED` |
| `GET /incidents/{id}/notices` | `incident:view` (status, deadline) and `incident:notify_authority` (reference, form) | 200 | `NOT_FOUND` |
| `POST /incidents/{id}/notices/{noticeId}/sent` | `incident:notify_authority` | 200 | `INCIDENT_NOTICE_NOT_PENDING`, `INCIDENT_NOTICE_SENT_TIME_INVALID`, `STALE_VERSION` |
| `POST /incidents/{id}/notices/{noticeId}/not-required` | `incident:notify_authority` | 200 | `INCIDENT_NOTICE_NOT_PENDING`, `INCIDENT_NOT_REQUIRED_REASON_MISSING`, `FORBIDDEN` (fatality, own report) |
| `PUT /incidents/{id}/project-rule` | `incident:notify_authority` and the rule-pack admin permission of spec 01 | 200 | `VALIDATION_FAILED` (a rule without a source) |
| `GET` and `PUT /incidents/{id}/investigation` | `incident:view`, `incident:investigate` | 200 | `STALE_VERSION` |
| `POST /incidents/{id}/investigation/submit` | `incident:investigate` | 200 | `INCIDENT_ROOT_CAUSE_REQUIRED`, `INCIDENT_NOT_CLASSIFIED` |
| `POST /incidents/{id}/investigation/causes` | `incident:investigate` | 201 | `REFERENCE_INVALID`, `PERSONAL_IDENTIFIER_IN_TEXT` |
| `GET` and `POST /incidents/{id}/statements` | `incident:investigate` | 200, 201 | `NOT_FOUND` for a caller with no `statement` access row (never `403`) |
| `GET` and `POST /incidents/{id}/actions` | `incident:view`, `incident:investigate` | 200, 201 | `REFERENCE_INVALID`, `MONEY_IN_TEXT`, `INCIDENT_NOT_CLASSIFIED` |
| `POST /incidents/{id}/actions/{actionId}/done` | the complete action of request C-3 | 200 | `FORBIDDEN`, `STALE_VERSION` |
| `POST /incidents/{id}/actions/{actionId}/effectiveness` | `incident:investigate` | 200 | `INCIDENT_ACTION_NOT_VERIFIED` |
| `POST /incidents/{id}/stoppage`, `POST /incidents/{id}/stoppage/resume` | `incident:edit`, then the resume action of request C-4 | 201, 200 | `REFERENCE_INVALID`, `INCIDENT_STOPPAGE_NOT_ACTIVE`, `INCIDENT_STOPPAGE_ALREADY_ACTIVE` |
| `GET` and `PUT /incidents/{id}/cost-entries` | the cost actions of request C-5 | 200 | `NOT_FOUND` for a caller outside the contract chain (never `403`: the existence of an amount is hidden) |
| `POST /incidents/{id}/links` | `incident:edit` | 201 | `REFERENCE_INVALID`. Creates a `record_link` to a permit, observation, NCR or blocker |
| `POST /incidents/{id}/forms`, `GET /incidents/{id}/notices/{noticeId}/forms` | `incident:export` plus `incident:view_person`, and a `notice_form` access row | 202 with a job id (ADR-0017), 200 | `FORBIDDEN`, `INCIDENT_NOT_CLASSIFIED` |
| `GET`, `POST`, `PATCH /man-hours` | `man_hours:view`, `man_hours:create` | 200, 201 | `STALE_VERSION`, `MAN_HOURS_PERIOD_DUPLICATE`, `MAN_HOURS_SOURCE_NOTE_REQUIRED`, `FORBIDDEN` (confirm own entry) |
| `GET /hse/kpis` | `hsekpi:view` | 200 | `VALIDATION_FAILED` |
| `GET /hse/days-since-lost-time` | `hsekpi:view` | 200 | none |
| `POST /hse/reports` | `hsekpi:export` | 202 (document job, `commercialScope: none`) | `FORBIDDEN` |

**All `POST` rows above except `POST /incidents` and `POST /man-hours` also return `428 PRECONDITION_REQUIRED` (no `If-Match`) and `409 STALE_VERSION` (stale `If-Match`)**, per section 7.1. They are not repeated in each row. The generated route test checks that every such route declares both codes.

An incident carries no `DELETE` route. The engine decision endpoint is the one way to classify and to close, and the client reads `openStepId` from the record.

### 7.3 Problem codes added to `packages/contracts`

All `422` with the code as the top-level `code`, specific per rule (R3). Extension members are `camelCase`.

| Code | Meaning |
| --- | --- |
| `INCIDENT_NOT_CLASSIFIED` | The action needs a classified incident |
| `INCIDENT_NOT_CLASSIFIABLE` | A classification step with a case lacking an injury class, or an event class below the highest case class |
| `INCIDENT_CASE_CLASS_REQUIRED` | Close with a case without an injury class, or above first aid without `lostDays` |
| `INCIDENT_CLOSED` | A write to a closed incident |
| `INCIDENT_NOT_CLOSED` | Reopen of an incident that is not closed |
| `INCIDENT_VOIDED` | A write to a void incident |
| `INCIDENT_OCCURRED_IN_FUTURE` | `occurredAt` after the server time |
| `INCIDENT_RECLASSIFY_REASON_REQUIRED` | |
| `INCIDENT_NOTICE_PENDING` | Close while a required notice is neither sent nor decided. Extension `noticeIds` (R-37) |
| `INCIDENT_NOTICE_NOT_PENDING` | A notice already sent, decided or superseded |
| `INCIDENT_NOTICE_SENT_TIME_INVALID` | `sentAt` before the incident or in the future |
| `INCIDENT_NOT_REQUIRED_REASON_MISSING` | |
| `INCIDENT_NOTICE_ALREADY_SENT` | Void after a notice was sent |
| `INCIDENT_STOPPAGE_ACTIVE` | Close while a stoppage is not resumed |
| `INCIDENT_STOPPAGE_NOT_ACTIVE`, `INCIDENT_STOPPAGE_ALREADY_ACTIVE` | |
| `INCIDENT_ROOT_CAUSE_REQUIRED` | Section 3.7 |
| `INCIDENT_ACTIONS_OPEN` | Close with an action not `verified`. Extension `actionIds` |
| `INCIDENT_ACTION_NOT_VERIFIED` | An effectiveness check before verification |
| `MAN_HOURS_PERIOD_DUPLICATE` | A second row for the same organisation and month |
| `MAN_HOURS_SOURCE_NOTE_REQUIRED` | R-39 |
| `PERSONAL_IDENTIFIER_IN_TEXT` | A free text contains an Emirates ID pattern or a passport-like token. The field is named in `errors[]` |
| `MONEY_IN_TEXT` | Reused from the register's guard. The amount belongs on a CON entry |

Existing codes reused: `NOT_FOUND`, `REFERENCE_INVALID`, `FORBIDDEN`, `VALIDATION_FAILED`, `PRECONDITION_REQUIRED`, `STALE_VERSION`, `STEP_NOT_OPEN`, `IDEMPOTENCY_IN_PROGRESS`, `IDEMPOTENCY_KEY_REUSED`. There is no `CONFLICT`, `ALREADY_EXISTS`, `INVALID_STATE_TRANSITION`, `BUSINESS_RULE_VIOLATION` or `POLICY_DENIED`. Each code needs an English and an Arabic title and a test (conventions §6.2).

## 8. Events, ports and cross-cutting

### 8.1 Events

Payloads are thin: identifiers, status and small enumerations. No name, no medical value, no amount, no free text (R7, data-classification). Events are written to the outbox in the state-change transaction (ADR-0013).

| E-id | Event | Emitted when | Payload | R1 |
| --- | --- | --- | --- | --- |
| E-33 | `incident.reported.v1` | The incident is classified (and again, as a new version, when reclassified) | As the integration map: `incident_id`, `class`, `severity`, `lost_days`, `location`, `date`. No person data | Yes |
| E-03 | `work_item.upserted.v1`, `work_item.closed.v1` | Classify, investigate, notice due, action, verify, resume, review of a linked permit | Per the map | Yes |
| (request EV-1) | `incident.closed.v1` | An incident closes or reopens | `incident_id`, `class`, `occurred_on`, `closed_at`. Lets the dashboard and spec 05 (G-18, an insurance claim consumer) react without polling | Requested |

Consumed: E-19 (`weather.observed.v1`) for the weather snapshot at report time, E-04 (`document.ready.v1`) so attachments are usable only after scanning, E-07 and E-08 (a suspended participant starts no new actions, a closed project is read-only), E-02 (`workflow.sla_breached.v1`) to mark a record overdue on lists. Consumers dedupe on `event_id` and are idempotent (Std §11).

### 8.2 Ports

| Port | Role | Detail |
| --- | --- | --- |
| `Blockers.raise`, `Blockers.resolve`, `Blockers.canView` | Consumer (platform, PR #79) | Section 5.2 |
| `NumberingService.allocateNumber` | Consumer (platform) | `INC` per project, `IACT` per project (request) |
| `Rules.resolve` | Consumer (ADR-0006) | Section 2.2 |
| `Contracts.forParticipant` | Consumer (spec 05 / contract header) | Resolves `contract_id` for `incident_costs` |
| `StaffReadiness.statusFor` | Consumer (staff-documents design), **assumed** | Section 3.4 |
| `HseReadPort.summary` | Provider (to the dashboards design and spec 03) | Section 8.5 |
| P-06 `AgendaSourceProvider` | Provider | Open incidents and actions due this week, filtered to the viewer, for meeting agendas (spec 03 §7.6) |
| P-04 `ConstraintProvider` | Not used | Stoppages reach look-ahead through the register's own provider |

### 8.3 Notifications and My Work

Engine-sourced steps appear in My Work at once (ADR-0014 D7). Module tasks go out through E-03. Notifications are planned by the ADR-0015 planner from the outbox events, which applies `canView` per recipient. Quality-style: this module has no send call.

| Record | Work items and notices |
| --- | --- |
| Incident | Classify (HSE officer, 2 hours). Assign investigator (HSE manager). Notice due: one item per pending notice for the HSE manager, with the countdown and the display state. Close (HSE manager). Review linked permit |
| Investigation | Submit (investigator), review (consultant HSE adviser, serious classes) |
| Action | Complete (owner), verify (verifier), effectiveness check on its date |
| Stoppage | Resume (HSE manager). The blocker side has its own confirm task |

**Immediate push:** a fatality, a lost-time case or a dangerous occurrence at classification pushes to the HSE manager, the PM, the developer representative and the consultant, in app and by e-mail. The text is the reference, the class, the location and the time. It never contains a name, an injury, an organisation of the injured, a cost or a narrative. The notice reminders at 50%, 80% and 100% are mandatory-class notifications that cannot be turned off (ADR-0015 `MANDATORY_CLASS_LOCKED`) and use the neutral wording of section 2.3.

### 8.4 Attachments and documents

Attachments follow ADR-0007 and L-016. Roles used: `incident_photo`, `scene_evidence`, `medical_certificate`, `authority_form`, `capa_proof`, `statement_scan`, `investigation_report`. Attachments **inherit the parent's visibility** (spec 01 R-17), which creates a leak if a medical certificate is attached to the incident. Therefore:

- `medical_certificate` and the person's `photo` attach to the **PRV person or medical row**, `statement_scan` to the PRV statement row, and `authority_form` to the PRV `incident_notice_forms` row, never to the incident or to the WSH notice. They are readable only by those with the matching access row.
- `incident_photo`, `scene_evidence` and `capa_proof` attach to the WSH incident or action. The upload form warns not to photograph faces (S3 "photos of faces").
- Original files are never modified. EXIF and server receipt time are kept (ADR-0007).

Document jobs (ADR-0017): the **authority form** for a notice is produced from the unmasked data by the HSE manager, with `dataClass: health`, `commercialScope: none`, stored in `incident_notice_forms` and with a short-lived download link. The **incident register**, **monthly HSE report** and **KPI sheet** are `commercialScope: none` and contain only WSH data (masked references, no names, no medical values). A cost report would declare `commercialScope: contract` and is itself CON.

### 8.5 The owner dashboard and the progress report

`HseReadPort.summary(viewer, { projectId, asOf })` is a read interface. It returns, filtered to the viewer:

- open incidents by class (class, count) and the list of references with class, date, location and status;
- **days since the last lost-time incident** and the date of it, **hours since**, with `approximate` and `provisional` flags;
- LTIFR and TRIR with `N`, definition version and `provisional`, project-wide, and per organisation where the viewer may see it;
- actions open and past their due date (counts, by owner organisation);
- notices upcoming and, as data, those whose computed deadline has passed without a recorded sent time (counts per authority, **no incident reference unless the viewer holds `incident:notify_authority`**);
- active stoppages, from `Blockers.summary`.

It never returns a name, a medical value, a statement, an amount or a CON id. The owner (developer) sees all of the above, which the owner asked to see (L-041 oversight, L-047). The dashboard design consumes the port, and the progress report profile reads the same read model for its HSE section.

### 8.6 Retention, erasure and audit

- **Retention.** The accident record is kept at least five years from the accident (N-2). Exposure and injury records are kept at least five years after the worker's service ends for establishments with 50 or more workers (N-1). `retain_until` takes the later of the two when the employer's offboarding date is known through `staff_person_id`, and the first alone otherwise. A legal hold blocks purge. The tenant's longer default applies (data-classification: 10 years after project closure, legal basis UNVERIFIED).
- **PDPL erasure** pseudonymises the PRV rows (name, contact, document reference, notes) and keeps the anonymous case, the lost days and the notice facts. It never edits the audit log (spec 01 R-37). The retention periods and the erasure answer are with counsel (threat model D-14).
- **Audit actions** (identifiers and hashes only, in addition to the engine's `workflow.*`): `incident.reported`, `incident.classified`, `incident.reclassified`, `incident.person_recorded`, `incident.person_viewed`, `incident.medical_viewed`, `incident.access_granted`, `incident.notice_sent`, `incident.notice_not_required`, `incident.investigation_submitted`, `incident.action_done`, `incident.action_verified`, `incident.stoppage_raised`, `incident.stoppage_resumed`, `incident.cost_viewed`, `incident.cost_changed`, `incident.closed`, `incident.reopened`, `incident.voided`, `man_hours.changed`, `hse.denied`, `hse.sod_refused`. Each carries `request_id`, tenant, project, record id, state before and after, actor, `row_version`. A view of a P or H field writes its purpose. A failed audit write aborts the transaction.

### 8.7 Guards on free text

Summary, action text, cause statements and stoppage notes pass two shared guards: `containsMonetaryAmount` (platform, the register's function) and `containsPersonalIdentifier` (new, a guard rail for an Emirates ID pattern `784-YYYY-NNNNNNN-N` in Western or Arabic-Indic digits and a passport-like token next to the word passport). A match is `422` with the code of section 7.3 naming the field. They catch the common mistake. They are not the control: the structural split into PRV and CON tables is.

### 8.8 Search, threats and observability

- **Search (U-02).** Indexed from the WSH rows: reference, class, status, occurrence type, location path, trade, employer organisation, dates, action references and status. **`summary` is not indexed** (it may contain a name despite the guard), and no PRV, statement or CON content is indexed. Results are filtered per record by the same policy, so a hidden incident is not counted (ADR-0016). A cost search, if built, uses a separate CON index (Amendment 4c).
- **Threats.** A threat-model note is required before implementation (Std §7), covering: leakage of a person through an attachment's inherited visibility (section 8.4), through a notification body, a search snippet, a log line, an export or a blocker text; a forged participant id against the PRV policy; the one new `SECURITY DEFINER` function; and weak-guard bypass. It extends T-02, T-15 and T-29.
- **Observability.** Every rule rejection is counted. The classification-latency histogram and the notice display-state gauge are the operating signals. A spike in `INCIDENT_NOTICE_PENDING` shows closure attempts against open notices.

## 9. Visibility

The shared predicate `visibleIncidents(caller)` is used by every list, detail, search and export path and is covered by a generated test per route. A caller outside it gets `404`, never `403` (T-02).

| Who | Sees | Why |
| --- | --- | --- |
| HSE roles and the PM of the **main contractor**, the **consultant class** (RE, HSE adviser, PMC) and the **developer class** | Every incident of the project: class, status, date, location, employer organisation and trade of each case, lost days, notices (status and deadline), investigation status, actions, stoppage. No identity, no medical, no statement, no cost | Site status is visible up the chain (L-039). Spec 04 §3.2 gives all three `V` |
| A subcontractor's roles | The incidents **involving** it: its organisation is the reporter's, the employer of a case, the owner of an action, or a party to the incident's stoppage blocker (leader ruling). Every blocker it is party to. The project figures of section 6.2 | A2. A subcontractor never sees an incident that does not involve it (matches spec 04 §3.2, "own") |
| The injured person's employer (the default access row) | Identity, medical details, statements and forms of its own cases, with `incident:view_person`, the medical action and `incident:investigate` | Section 3.4 |
| Anyone else (the main contractor when another company is the employer, the client side, the consultants) | Nothing private, ever | Section 3.4, leader ruling |
| Authorities, laboratories, record-only parties | Nothing. They never log in (L-040) | |
| The party that bears a cost under a contract | Its own `incident_costs` rows | Section 3.9 |

## 10. Acceptance criteria and demo seed

### 10.1 Acceptance criteria

| Id | Criterion |
| --- | --- |
| AC-H1 | A subcontractor foreman reports a near miss for the ceiling crew from a phone: the incident is `reported`, `reportedBy` is the foreman, `reportedOnBehalfOf` is the crew label, and no labourer account exists. A request carrying a name in the summary field in the Emirates ID format is refused with `PERSONAL_IDENTIFIER_IN_TEXT` and creates nothing |
| AC-H2 | Classification as lost time with one case creates the notices of the jurisdictions that have seeded rules (the MoHRE 48-hour row, and the two DDA rows when the project's jurisdiction is a DDA zone), each with `dueAt` computed from `occurredAt`, a snapshot of the rule key and pack version, and the work items for the HSE manager. For a Dubai Municipality, Abu Dhabi or other project the incident carries a `no_verified_deadline` notice row for each empty rule and a banner, and no countdown for it |
| AC-H3 | A notice whose `dueAt` has passed and which has no `sentAt` shows `displayState: computed_deadline_passed`. No status of the incident changes, nothing is blocked, and no response or notification text contains "overdue", "late" or "breach" |
| AC-H4 | Closing with a pending notice returns `INCIDENT_NOTICE_PENDING` listing the notice ids. After the HSE manager records `sent` (or decides `not_required` with a reason) the close succeeds. A project rule with an empty UNVERIFIED entry never blocks close |
| AC-H5 | Reclassifying a case from medical treatment to lost time appends history with the reason, supersedes the old notices, creates the new ones, and re-emits E-33. Nothing is deleted |
| AC-H6 | The injured person's identity and medical rows are readable only through an `incident_private_access` row. A forged `participant_id`, a user of another project, and a user whose participant, user and roles have no grant row all read zero rows from the four PRV tables at the database level, and `GET .../person`, `.../statements` and `.../forms` return `404`. A revoked or expired grant stops reading on the next request |
| AC-H7 | Only the company that holds the record can read identity, medical, statements and forms. No request, and no access row, gives them to another company |
| AC-H8 | Every list, detail, search result, notification, event payload, export and log line for the incident carries no name, no medical value and no amount. A test greps the outputs of a seeded incident for the seeded person's name and amount |
| AC-H9 | A report with `workStopped` raises one blocker with reason `safety_hold`, source the incident, and the same blocker is returned by a second report of the same stop (convergent under 20 parallel requests). The consultant and the client see the blocker with its time impact and no amount. Resume calls `Blockers.resolve`, the blocked side confirms, and the incident closes only after the resume |
| AC-H10 | A linked active permit gets a "review the linked permit" work item at classification of a lost-time, fatality or dangerous occurrence incident. The permit's status is unchanged |
| AC-H11 | An action cannot be verified by the user who completed it (`403 FORBIDDEN`, through the `CHECK`, the engine constraint and the guard, and a mutation check that removing any one of the three fails a test). Close with an unverified corrective or preventive action returns `INCIDENT_ACTIONS_OPEN` |
| AC-H12 | Cost isolation by actor: the consultant reads zero `incident_costs` rows and gets `404` on the cost route even with a forged permission. A subcontractor sees only its own subcontract's rows. The WSH incident exposes only `hasCost` |
| AC-H13 | For a lost-time incident the step `review` opens for the consultant HSE adviser, and the closer is not the user who submitted the investigation (template rule and guard, each mutation-tested). For a near miss `review` is skipped and the HSE manager accepts it alone |
| AC-H14 | LTIFR and TRIR match golden vectors for a fixture (cases, hours, normalisers), show the normaliser and the definition version, are `provisional` when a month has no hours or an incident is open, and are not shown as a rate when `H` is zero. A fatality case counts in TRIR and not in LTIFR in the default definition |
| AC-H15 | Days since the last lost-time incident is computed from Asia/Dubai dates, resets on a lost-time or fatality case, and shows the days since project start with a label when there is none. The owner dashboard port returns it with no personal data |
| AC-H16 | A subcontractor's HSE representative sees its own incidents and the project figures, and gets `404` for another subcontractor's incident from every path |
| AC-H17 | The authority form job output is stored in `incident_notice_forms`, the WSH notice shows only `hasForm`, the form is not reachable by a user without a `notice_form` grant, and the incident register job contains no PRV or CON data |
| AC-H18 | A state-changing `POST` on an existing record without `If-Match` returns `428 PRECONDITION_REQUIRED`, and a deliberately stale one returns `409 STALE_VERSION`. A repeated report with the same `Idempotency-Key` returns the same incident |
| AC-H19 | Reopen after close restores editable lost days, audits the reason, and the KPI figures change on the next read with no stored value to correct |

### 10.2 Demo seed

The demo project is Larkspur Heights Tower (`docs/design/demo-seed/`, owned by the demo-persona design). This design adds two incidents to `04-operations.yaml` and asks for two personas in `02-parties.yaml`. It edits neither file. All names are fictional, there are no phone numbers, dates are whole-day offsets from the clone day, and the seeded injured person exists only as the anonymous case `Worker A-1` plus its private rows, whose values are fictional placeholders that never appear in any output (AC-H8).

Personas requested (the existing seed has no HSE role): an HSE manager of `gc-ironbark` (`u-hse-manager`, role `hse_manager`) and an HSE adviser of `sup-keystone` (`u-hse-adviser`, role `consultant_hse_adviser`).

```yaml
incidents:
  - id: 'inc-001'
    title: 'Hand tool dropped from a ceiling platform, no one hurt'
    class: 'near_miss'
    reported_kind: 'near_miss'
    potential_severity: 'major'
    occurred_day: -20
    reported_day: -20
    reported_by: 'u-dina'
    reported_company: 'dom-meadowlark-ceilings'
    reported_on_behalf_of: 'Ceiling crew 2'
    location_ref: 'L12 east corridor'
    status: 'closed'
    closed_day: -14
    cases: []
    causes:
      - { kind: 'root', category: 'task_or_method', statement: 'Loose tools were not tethered at height.' }
    actions:
      - { type: 'immediate', text: 'Area below barricaded and the tool recovered.', done_day: -20 }
      - { type: 'corrective', text: 'Tool lanyards issued to the ceiling crew.', owner: 'dom-meadowlark-ceilings', due_day: -16, done_day: -17, verified_day: -15 }
  - id: 'inc-002'
    title: 'Hand injury while drilling, three days away'
    class: 'lost_time'
    reported_kind: 'injury'
    potential_severity: 'major'
    occurred_day: -35
    reported_day: -35
    reported_by: 'u-tomas'
    reported_company: 'nsc-sentinel-vision'
    reported_on_behalf_of: 'Security cabling crew'
    location_ref: 'L10 riser room'
    work_stopped: true
    stoppage: { raised_day: -35, resumed_day: -33, basis: 'hse_cleared' }
    cases:
      - { case_no: 1, injury_class: 'lost_time', employer: 'nsc-sentinel-vision', trade: 'electrical', lost_days: 3, person_label: 'Worker A-1' }
    notices:
      - { rule_key: 'hse.incident.notify.mohre', authority: 'mohre', sent_day: -34, method: 'portal', reference_no: 'DEMO-0001' }
    causes:
      - { kind: 'root', category: 'supervision_or_planning', statement: 'No task briefing for the drilling position in a confined riser.' }
      - { kind: 'contributing', category: 'equipment_or_material', statement: 'The drill guard was removed to fit the bit.' }
    actions:
      - { type: 'immediate', text: 'First aid given and the worker taken to a clinic.', done_day: -35 }
      - { type: 'corrective', text: 'Guard refitted and every drill checked on the project.', owner: 'nsc-sentinel-vision', due_day: -30, done_day: -31, verified_day: -29 }
      - { type: 'preventive', text: 'Task briefing sheet for work in risers added to the permit checklist.', owner: 'gc-ironbark', due_day: -21, done_day: -23, verified_day: -20, effectiveness_day: -5, effectiveness_result: 'effective' }
    closed_day: -12
man_hours:
  - { company: 'gc-ironbark', month_offset: -2, hours: 41200, source_note: 'Demo timesheet total' }
  - { company: 'nsc-sentinel-vision', month_offset: -2, hours: 6800, source_note: 'Demo timesheet total' }
  - { company: 'dom-meadowlark-ceilings', month_offset: -2, hours: 9400, source_note: 'Demo timesheet total' }
```

What the demo shows: the owner dashboard reads "35 days since the last lost-time incident", LTIFR and TRIR with their normalisers, marked provisional for the latest month; one closed near miss and one lost-time incident closed with a verified corrective and preventive action; the project timeline shows a two-day stoppage that the consultant and the client saw with no amount; the HSE manager persona shows the MoHRE notice recorded as sent; a persona outside the employer sees only `Worker A-1`. The demo project is in a jurisdiction with the federal MoHRE rule only, so no empty authority row appears. The schema addition for these collections goes through the demo-seed owner (`seed.schema.json` and `scripts/check_demo_seed.py`).

## 11. Slice plan

Each slice is one PR of about 400 changed non-generated lines where possible, merged on green after an independent review with mutation checks. Migrations are forward-only, indexed and constrained, each with a rollback note, and are tested on a copy with realistic volume. Test discipline: injected clock and ids, deterministic data, no sleeps, 80% or more coverage on the domain and application layers. Integration tests run in CI only.

Dependencies from other slices: tenancy core, audit log, project structure, the policy service, the outbox, the engine (ADR-0014), the planner (ADR-0015), document jobs (ADR-0017), the `rules` module, the `Blockers` port, `NumberingService`, the contract header and `contract_party` (S5), and the documents pipeline. A missing one is built against its port with a fake and flagged.

| Slice | Content | Tests |
| --- | --- | --- |
| S1 Foundation | Module skeleton, registry entries and class tags for every table, `visibleIncidents`, problem codes in `packages/contracts`, the two guards, a fake `NumberingService` | Unit: visibility predicate against the party matrix, guard tables in English and Arabic. Integration: two-tenant isolation, generated route policy test, fitness tests of section 3.2 |
| S2 Report and cases | `incidents`, `incident_cases`, `incident_class_history`, report route, immediate actions, work items, E-03 | Unit: report rules. Integration: foreman path, idempotent replay, idempotency under 20 parallel requests |
| S3 Private data | `incident_persons`, `incident_medical`, `incident_statements`, `incident_notice_forms`, `incident_private_access`, the registered function with its four properties, field encryption, the PRV policies, person, medical, statement, form and grant routes, audit of every read | Database-level tests: forged participant, other project, no row. Mutation: remove the `EXISTS`, the scope test, the search-path pin, the `REVOKE ... FROM PUBLIC`, the reporter check or the employer-row check, or add a tenant argument, and a named test fails. Registry fitness: exactly one new definer function, with all four properties, and an exact policy list for each of the five private tables |
| S4 Rules and notices | Rule-pack entries (seeds for MoHRE and DDA only, empty UNVERIFIED entries for the rest, the DM ones included), `incident_authority_notices`, working-day calendar, display state, record sent and not required, reminders and timers, project-rule entry | Golden vectors per rule version and calendar. Property test: no state ever reads "overdue". A reclassification supersedes and recomputes |
| S5 Workflow, investigation, actions | Registrations `04.incident` (with the conditional `review` step) and `04.incident_action`, state handlers, investigation, causes, statements (PRV), actions, verification, effectiveness, close check, reopen, void | Property tests for segregation with delegation. Mutation: remove the `actor_not`, the domain guard or the `CHECK` and each fails. Outbox in the same transaction (kill after commit, replay) |
| S6 Stoppage and links | `incident_stoppages`, `Blockers` calls, resume, `record_link` to permits and observations, permit-review work item | Convergent raise, consultant sees the blocker and no amount, resume closes the loop |
| S7 Costs | `incident_costs` (CON), `contract_isolation`, cost routes, `has_cost` consistency | Cost isolation by actor, `has_cost` cannot drift, no `*_minor` on a WSH table, policy in both `USING` and `WITH CHECK` |
| S8 Statistics | `man_hours`, KPI read model, days since, `HseReadPort`, P-06 provider, document jobs (register, monthly report, authority form) | Golden vectors, provisional logic, query-count and `EXPLAIN` evidence, a seeded-incident output grep for name and amount (AC-H8) |
| W1 to W3 Web | Report form (phone-first, camera, bilingual), classification and notices screen, investigation and actions, HSE dashboard tiles | Component tests, axe, keyboard pass, RTL and locale parity, one end-to-end journey (report, classify, notify, investigate, verify, close) |

## 12. Open questions, catalogue requests and deviations

### 12.1 Questions for the owner (business)

| # | Question |
| --- | --- |
| B-1 | Settled by the leader's review: default access to identity is the employer only, widened by the employer's HSE manager by user or role. Owner to confirm only that a main contractor who must notify authorities for a subcontractor's worker is comfortable asking that employer for the grant |
| B-2 | LTIFR in the default definition counts lost-time cases and not fatalities, following spec 04 R-38. Many companies include fatalities in LTI. Which should the default be? It is one configuration value |
| B-3 | For a serious incident (lost time, fatality, dangerous occurrence) the design makes the consultant's HSE adviser review the investigation before the contractor closes it. This is product policy, not a statutory rule. Keep, or leave the investigation to the contractor alone? |
| B-4 | Spec 04 and upgrade U-87 put dangerous occurrence, property damage and environmental incidents in R2. L-047 asks for incidents to be handled, so R1 here includes them as three more class values. Confirm, or hold them for R2? |
| B-5 | Should the HSE manager be able to publish a short safety alert to every party after an incident (class, place, lesson, no names)? Deferred to R2 unless you say otherwise |

### 12.2 Questions for the leader (technical)

| # | Question |
| --- | --- |
| T-1 | One new `SECURITY DEFINER` function, `hse_record_incident_person`, with the four properties and the caller check of section 3.4 and mutation tests. Confirm that the registry accepts it |
| T-2 | The PRV class and its grant semantics are read from the handover and PR #62, which is not merged. The staff-documents branch and its `StaffReadiness.statusFor` port were not available. Section 3 follows both as assumed |
| T-3 | The `Blockers` source list needs `incident`. Interim: `manual` with `refType` and `refId` |
| T-4 | The project needs a `jurisdictions[]` attribute (federal, an emirate, a free zone such as DDA) for `Rules.resolve`. Which spec or slice owns it? Until it exists the HSE module takes it from a project setting |
| T-5 | The working-day calendar key `uae.working_week` is not in any rule pack. Who owns it and verifies it (DDA "working day")? |
| T-6 | ER-H1, a request to ADR-0014: a template rule that makes a step exist only when a fact holds (`when: facts.serious = true`), and a handler refusal that rolls the decision back with a problem code (as in `docs/design/04-quality.md` section 4.3) |
| T-7 | ER-H2, a request to ADR-0014: a template constraint `actor_not` that names a step of the same instance (`step:submit_investigation.actor`). The design no longer needs a cross-instance reference |
| T-8 | Answered by the leader: `app.principal_keys` (participant, user and held-role keys) is set once per transaction by the API core request context, next to `app.tenant_id` and `app.party_org_id`. The session variable is used as written in section 3.4 |

### 12.3 Catalogue requests (resource and action, written separately; nothing here is used as a permission until added)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

| # | Resource and action | Why | Interim use |
| --- | --- | --- | --- |
| C-1 | resource `incident`, action `view_medical` | Medical details (health, class H) are for the employer's HSE manager and its medical or HR officer only. `view_person` is wider (it includes the consultant HSE adviser). One action cannot do both | `view_person` plus the PRV row scope. The medical routes are not built until the action exists |
| C-2 | Add `incident:create` to the foreman and site-staff templates of every party class, and check each ceiling | Spec 04 §5.6 lets any signed-in user report, and L-032 lets the foreman report for a crew. Today the foreman template holds `hse_observation:create` and not `incident:create` | The subcontractor HSE representative only. The foreman report cannot be built until it lands |
| C-3 | resource `incident_action`, action `complete` | The owner of a corrective action, who may be a subcontractor foreman or site engineer, marks it done without holding `incident:edit` | `incident:edit` for the HSE roles only |
| C-4 | resource `incident`, action `resume_work` | Resuming work after a stoppage needs the main contractor HSE manager or PM, and should not ride on `incident:edit` | `incident:edit` |
| C-5 | resource `incident_cost`, actions `view` and `edit` | Cost and claim entries are CON. The developer and contractor classes hold them, scoped by contract. The consultant class must not | None. The cost routes are not built until it lands |
| C-6 | Ceiling check | The subcontractor class needs `incident:create` and `incident:view` for the incidents involving it under A2, and must not receive `incident:view_person` for another organisation's cases | None |

New identifiers: template keys `04.incident` (exists in the integration map) and `04.incident_action`, `IACT` for the numbering type, and the rule keys of section 2.2. The `containsPersonalIdentifier` guard is a platform function next to `containsMonetaryAmount`.

### 12.4 Event and port requests

| # | Request |
| --- | --- |
| EV-1 | New thin event `incident.closed.v1` (section 8.1) |
| EV-2 | E-33 payload: add `occurrence_type` and `has_cost` (bare flag). No other field |
| EV-3 | `HseReadPort` (section 8.5) as the one read interface for the dashboards design, the progress report and the permit design |
| EV-4 | Spec 05 consumes E-33 to offer an `InsuranceClaim` (G-18) and links by `record_link`. This design stores cost entries and a claim reference only |

### 12.5 Unverified facts and deviations

- **D-1 Deviation from spec 04 §5.6.** The states `NotificationPending`, `Notified` and `Overdue` are replaced by parallel notice rows and a computed display state. The system must never decide that a deadline was missed (task rule), and a state `Overdue` would be that decision. R-37 (close blocked until a required notice has `sent_at`) is kept, widened to accept a recorded `not_required` decision.
- **D-2 Deviation from spec 04 R-36 and U-87.** Dangerous occurrence, property damage and environmental are in R1 (B-4).
- **D-3 Addition.** A case-level model (`incident_cases`) and a PRV split. Spec 04 §4 lists one `incident` entity with masked persons. The split is needed so a database policy can enforce the privacy (H-2).
- **D-5 Deviation from spec 04 §3.5.** Spec 04 lists the consultant HSE adviser and the investigator as default readers of identity and witness statements. The leader's review makes the employer the only default reader and every wider access an explicit, audited grant.
- **D-7 Definer under FORCE RLS.** Ruling R10 applies: dedicated owner role `pm_hse`, one named policy per command `TO pm_hse` (`hse_definer_select`, `hse_definer_insert`, `hse_definer_update`), registered grants, a permissive `tenant_project_scope` policy `FOR SELECT TO pm_app` under every restrictive `FOR SELECT` one, no `INSERT`, `UPDATE` or `DELETE` policy for `pm_app` on the five tables, no restrictive policy that binds `pm_hse`, no new RLS exception, no `tenant_isolation` on the five private tables, an exact policy list per table, and the employer participant re-read by the definer from the case and participant rows (section 3.4).
- **D-6 Rule seeds.** Only MoHRE and DDA entries are seeded. The Dubai Municipality entries, and the five-year site-record rule, wait for a person to confirm the document.
- **D-4 Addition.** `reported_kind`, `potential_severity` and `occurrence_type` columns, the cause categories, and the consultant review of serious investigations are product design, not statute.
- **U-1** DM clauses 2-4-5 and 2-4-6 were read from a PDF headed "Code of Construction Safety Practice" at the URL named in N-2. Its document identity and date are not confirmed, so no DM entry is seeded.
- **U-2** The MoHRE 48-hour rule and the five-year records rule are verified on the u.ae page. Which classes count, and Ministerial Resolution No. 657 of 2022, are not read.
- **U-3** DDA Circular 636 is read in full. "Major injury" and the DDA working-day calendar are not defined in it.
- **U-4** The first pass read no OSHAD, Sharjah or police rule. Official sources are now named for all three (`docs/research/rule-pack-sources.md` section 10, R2-01 to R2-03) and none is confirmed by a professional. No northern-emirate or Civil Defence rule outside DM's text is known. No default is seeded for any of them (N-4 to N-6).
- **U-5** LTIFR 1,000,000 and TRIR 200,000 are conventions. [OSHA recordkeeping](https://www.osha.gov/recordkeeping) returned HTTP 403 from this environment. The UAE-specific normaliser is UNVERIFIED (spec 04 UAE-7).
- **U-6** ADR-0005 Amendments 2 and 4, ADR-0014, ADR-0015, ADR-0017, the `Blockers` port, `docs/api/conventions.md` (read from this branch) and `docs/design/04-quality.md` (PR #82) are read as drafted or merged at the time of writing. The contract header, `contract_party`, `NumberingService`, `Rules.resolve` and `StaffReadiness.statusFor` are assumed, not read.
